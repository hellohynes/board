// Meters, +X along the street, +Z toward the curb for a north-side lot.
export function brickFrontage(id,x,curbZ,side='N',grade=0){
 if(!/^brick-block-3-(mid|end)-nodeck(-2m)?$/.test(id))throw Error('Expected a deck-free brick block');
 if(!['N','S'].includes(side)||![x,curbZ,grade].every(Number.isFinite))throw Error('Expected N or S and finite meter coordinates');
 const sign=side==='N'?1:-1,rot=side==='N'?0:Math.PI;
 const deep=id.endsWith('-2m'),depth=deep?2:1.8,model=deep?'walk-brick-1-5-2m':'walk-brick-1-5';
 const building={model:id,x,y:grade,z:curbZ-sign*7.5,rot};
 const modules=Array.from({length:10},(_,i)=>({model,x:x+(i-4.5)*1.5,y:grade,z:curbZ-sign*depth/2,rot}));
 return {building,modules,depth,entrance:[x,grade+.30,curbZ-sign*(depth-.18)],curbZ};
}
export function brickEnd(edgeX,curbZ,side,end,depth=1.8,grade=0){
 if(!['N','S'].includes(side)||!['left','right'].includes(end)||![1.8,2].includes(depth))throw Error('Invalid end placement');
 const dir=end==='left'?-1:1;
 return {model:depth===2?'walk-brick-step-2m':'walk-brick-step',x:edgeX+dir*.75,z:curbZ+(side==='N'?-1:1)*depth/2,y:grade,rot:dir*Math.PI/2};
}
export function brickGap(instance){
 const street=instance.getObjectByName('StreetHalf'),porch=instance.getObjectByName('PorchHalf');
 if(!street||!porch)throw Error('Expected a full brick walk');
 const high=instance.getObjectByName('Deck_N'),low=instance.getObjectByName('Deck_S');
 if(!high||!low||low.position.y<.29)throw Error('Use a level panel');
 street.position.z=.75-low.position.z;porch.removeFromParent();high.position.z=-.75;low.position.z=.75;
 instance.updateMatrixWorld(true);return instance;
}
export {makeBrickFill} from './boardwalk.js';
export function roadMaps(THREE,color,normal,repeatMeters=[24,12]){
 for(const t of [color,normal]){
  if(!t)continue;
  t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=8;
  if('colorSpace' in t)t.colorSpace=t===color?THREE.SRGBColorSpace:THREE.NoColorSpace;
  else t.encoding=t===color?THREE.sRGBEncoding:THREE.LinearEncoding;
  t.needsUpdate=true;
 }
 const opts={map:color,roughness:repeatMeters[0]===24?.814:.94,metalness:0};
 if(normal){opts.normalMap=normal;opts.normalScale=new THREE.Vector2().setScalar(repeatMeters[0]===24?.77:.54);}
 return new THREE.MeshStandardMaterial(opts);
}
// The coordinate pair is cumulative distance along the street and offset toward +Z.
// Keep one UV origin across adjacent meshes. Use the same pair for albedo and normal.
export function streetUV(roads,name,distance,lateral){
 const [L,W]=roads[name].repeatMeters;
 return [distance/L,-lateral/W];
}
function randomStream(seed){
 let state=seed>>>0;
 return ()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
}
// Fixed 24 m cells give panning chunks the same wear where they overlap.
export function planStreetWear(roads,{from=0,to=48,width=12,seed=207,doors=[],hitches=[],pools=[],junctions=[]}={}){
 if(!(to>from&&width>0))throw Error('Empty street');
 const marks=[],half=width/2,layers=roads.layers;
 for(let index=Math.floor((from-18)/24);index<=Math.floor((to+18)/24);index++){
  const start=index*24,rand=randomStream((seed^Math.imul(index+113,0x9e3779b1))>>>0);
  const pick=(locations,zone)=>locations.length?locations[Math.floor(rand()*locations.length)]:[start+rand()*24,(rand()<.5?-1:1)*(zone==='door'?half-.43:half-1.34)];
  const inside=pts=>pts.filter(([x])=>x>=start&&x<start+24);
  const entries=inside(doors),ties=inside(hitches),wet=inside(pools),intersections=inside(junctions);
  function add(id,x,y,angle,scale,weight=1){
   const spec=layers[id],opacity=spec.opacity*weight;
   const aspect=1+.28*Math.sin(x*3.88+y*1.32);
   const patch=['mud','pothole','puddle','scuff'].includes(id);
   marks.push({id,x,y,angle,width:spec.sizeMeters[0]*scale*(patch?aspect:1),height:spec.sizeMeters[1]*scale*(patch?1/aspect:1),opacity,flip:rand()>.5});
  }
  for(const [id,spec] of Object.entries(layers)){
   const n=spec.per24m;
   for(let i=0;i<n;i++){
    let x=start+24*(i+.19+.64*rand())/n,y=(rand()-.5)*width*.71;
    const size=spec.scale[0]+(spec.scale[1]-spec.scale[0])*rand();
    let angle=(rand()*2-1)*spec.angleDegrees*Math.PI/180;
    if(id==='ruts-bend') y=(i%2===1?-1:1)*(.53+rand()*width*.213);
    if(id==='ruts-cross'&&intersections.length)[x,y]=pick(intersections);
    if(id==='ruts-merge')y*=.48;
    if(id==='pothole'){y*=.87;angle*=.72;}
    if(id==='puddle')continue;
    if(id==='mud'){
     if(wet[i])[x,y]=wet[i];
     if(i<layers.puddle.per24m)add('puddle',x,y,angle,size*.95,.84+.16*rand());
    }
    if(spec.zone==='verge')y=Math.sign(y||1)*(half-.38-1.4*rand());
    if(spec.zone==='door'||spec.zone==='hitch'){
     const candidates=spec.zone==='door'?entries:ties;
     if(candidates.length){
      [x,y]=pick(candidates,spec.zone);x+=(rand()-.5)*2.68;y+=(rand()-.5)*1.44;
      if(id==='boot')angle=(rand()-.5)*.89+Math.PI/2;
     }else y=(rand()>.5?1:-1)*(half-.29-rand()*1.67);
    }
    add(id,x,y,angle,size,.64+.36*rand());
   }
  }
 }
 const order=Object.keys(layers);
 return marks.filter(m=>m.x+Math.hypot(m.width,m.height)/2>=from&&m.x-Math.hypot(m.width,m.height)/2<=to).sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id));
}
// Render an alpha overlay once at chunk creation. Images are keyed by layer ID.
export function paintStreetWear(ctx,marks,images,{from=0,to=48,width=12,enabled=null}={}){
 ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height);
 ctx.scale(ctx.canvas.width/(to-from),ctx.canvas.height/width);ctx.translate(-from,width/2);
 for(const m of marks){
  if(enabled&&!enabled.has(m.id))continue;
  ctx.save();ctx.globalAlpha=m.opacity;ctx.translate(m.x,m.y);ctx.rotate(m.angle);
  ctx.scale(m.flip?-1:1,1);
  ctx.drawImage(images[m.id],-m.width/2,-m.height/2,m.width,m.height);
  ctx.restore();
 }
 ctx.restore();
}
