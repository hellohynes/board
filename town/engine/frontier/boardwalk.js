// Coordinates are world meters. One run is a contiguous group of occupied
// lots on a level pad. Keep alleys and empty lots in separate runs.
export function planWalkRun(caps, lots, {side='N', streetZ=0, clear=12, grade=0, minDepth=1.8, maxGap=3}={}){
 if(!['N','S'].includes(side)||![streetZ,clear,grade,minDepth,maxGap].every(Number.isFinite)||clear<=0||minDepth<=0||maxGap<0)throw Error('Invalid boardwalk dimensions');
 const sign=side==='N'?1:-1,rot=sign===1?0:Math.PI;
 const curb=streetZ-sign*clear/2;
 const placements=[],fills=[],joints=[];
 const meta=id=>caps.assemblies?.[id]??caps.assets[id];
 function fill(x0,x1,depth,kind,offset=0){
  if(x1-x0<.0001||depth<.0001)return;
  fills.push({kind,x:(x0+x1)/2,z:curb-sign*(offset+depth/2),y:grade,width:x1-x0,depth,rot});
 }
 for(const lot of lots){
  const info=meta(lot.model);
  if(!info||!Number.isFinite(lot.x))throw Error('Expected model and x in meters');
  const board=info.boardwalk?.placementSource?meta(info.boardwalk.placementSource).boardwalk:info.boardwalk;
  const p=board?.type==='external'?{
   street:board.runX.map(x=>[x,board.topMeters,board.pavingLipZ]),
   height:board.topMeters,depth:board.depth??(board.pavingLipZ-board.pavingBackZ)
  }:board?.type==='porch'?board.sections[0]:null;
  if(!p)throw Error(lot.model+' needs its own frontage treatment or a run break');
  const [left,right]=p.street.map(point=>lot.x+sign*point[0]).sort((a,b)=>a-b);
  // Accept the inherited 1.78 m clear depth where a 1.80 m target would add a sliver.
  const depth=board.type==='external'?p.depth:minDepth<=1.8 && p.depth>=1.78 ? p.depth : Math.max(minDepth,p.depth);
  const gap=depth-p.depth;
  const z=curb-sign*(p.street[0][2]+gap);
  const entry=board.entrance;
  placements.push({...lot,z,rot,y:grade,left,right,depth,lotWidth:lot.size?.[0]??info.sizeMeters[0],curb,
   threshold:[lot.x+sign*entry[0],grade+entry[1],z+sign*entry[2]],deckTop:grade+p.height});
  fill(left,right,gap,'apron');
 }
 placements.sort((a,b)=>a.left-b.left);
 for(let i=1;i<placements.length;i++){
  const a=placements[i-1],b=placements[i],lotGap=b.x-a.x-(a.lotWidth+b.lotWidth)/2;
  if(lotGap>maxGap+.0001||b.breakBefore||a.breakAfter)continue;
  const gap=b.left-a.right;
  if(gap<-.001)throw Error('Porch overlap between '+a.model+' and '+b.model);
  // Trim the transverse filler to the shallower front. It ends at the curb.
  const depth=Math.min(a.depth,b.depth);
  fill(a.right,b.left,depth,'join');
  joints.push({from:a.right,to:b.left,depth});
 }
 return {curb,side,placements,fills,joints};
}

// Use existing materials from an imported walk-straight GLB. Each interval
// is fitted by cutting boards to length. No glTF instance is resized.
export function makeWalkFill(THREE,template,fills){
 const mats=new Map();
 template.traverse(o=>{if(o.material)mats.set(o.material.name,o.material);});
 for(const m of ['boards','cedar-plank','walnut'])if(!mats.has(m))throw Error('Use the 2.0.4 walk-straight as the template');
 const root=new THREE.Group();root.name='Boardwalk infill';
 const batches=new Map();
 function box(name,x,y,z,w,h,d){
  const g=new THREE.BoxGeometry(w,h,d).toNonIndexed();g.translate(x,y,z);
  if(!batches.has(name))batches.set(name,{position:[],normal:[],uv:[]});
  const data=batches.get(name),pos=g.attributes.position,norm=g.attributes.normal;
  for(let i=0;i<pos.count;i++){
   const X=pos.getX(i),Y=pos.getY(i),Z=pos.getZ(i);
   data.position.push(X,Y,Z);data.normal.push(norm.getX(i),norm.getY(i),norm.getZ(i));
   data.uv.push((Math.abs(norm.getX(i))>.65?Z:X)/2.15,(Math.abs(norm.getY(i))>.67?Z:-Y)/2.15);
  }
  g.dispose();
 }
 for(const f of fills){
  const n=Math.max(1,Math.round(f.width/.214)),pitch=f.width/n;
  for(let j=0;j<n;j++){
   box(j%4?'boards':'cedar-plank',f.x-f.width/2+pitch*(j+.5),f.y+.268,f.z,pitch-Math.min(.006,.075*pitch),.064,f.depth);
  }
  box('walnut',f.x,f.y+.224,f.z,f.width,.024,f.depth);
  const supports=Math.max(1,Math.ceil(f.width/1.05));
  for(let i=0;i<supports;i++)box('walnut',f.x+f.width*((i+.5)/supports-.5),f.y+.106,f.z,Math.min(.10,f.width),.212,f.depth*.96);
  const fascia=Math.min(.046,f.depth);
  box('boards',f.x,f.y+.172,f.z+(f.rot===0?1:-1)*(f.depth-fascia)/2,f.width,.08,fascia);
 }
 for(const [name,data] of batches){
  const g=new THREE.BufferGeometry();
  for(const key of ['position','normal','uv'])g.setAttribute(key,new THREE.Float32BufferAttribute(data[key],key==='uv'?2:3));
  const mesh=new THREE.Mesh(g,mats.get(name));mesh.castShadow=mesh.receiveShadow=true;root.add(mesh);
 }
 return root;
}

// Brick fills use the same UV scale as the integrated decks. The nearest
// curb anchors the bond on both sides of Main Street.
export function makeBrickFill(THREE,template,fills){
 const mats=new Map();
 template.traverse(n=>{if(n.material)mats.set(n.material.name,n.material)});
 const root=new THREE.Group();root.name='Brick fills';
 for(const [material,height,thickness] of [['granite',.1085,.217],['brick',.2585,.083]]){
  if(!mats.has(material))throw Error('Use walk-brick-1-5 as the fill template');
  const pos=[],normal=[],uv=[];
  for(const f of fills){
   if(f.width<=0||f.depth<=0)continue;
   const geo=new THREE.BoxGeometry(f.width,thickness,f.depth).toNonIndexed();
   const P=geo.attributes.position,N=geo.attributes.normal;
   const side=f.side==='S'||Math.cos(f.rot||0)<0?-1:1;
   for(let i=0;i<P.count;i++){
    const x=P.getX(i)+f.x,y=P.getY(i)+height,z=P.getZ(i)+f.z;
    pos.push(x,y+(f.y??0),z);
    normal.push(N.getX(i),N.getY(i),N.getZ(i));
    uv.push((Math.abs(N.getX(i))>.7?z:x)/3,(Math.abs(N.getY(i))>.67?side*P.getZ(i)-f.depth/2:-y)/3);
   }
   geo.dispose();
  }
  if(!pos.length)continue;
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('normal',new THREE.Float32BufferAttribute(normal,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  const mesh=new THREE.Mesh(g,mats.get(material));mesh.castShadow=mesh.receiveShadow=true;root.add(mesh);
 }
 return root;
}
