import {mergeBufferGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {roadPoint} from './road-sample.mjs';

export function makeTraffic({T,scene,actors,network,ground}){
 const main=network.routes.find(r=>r.id==='main'),clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 const mat=(color,roughness=.85)=>new T.MeshStandardMaterial({color:new T.Color(color).convertSRGBToLinear(),metalness:0,roughness,envMapIntensity:.16});
 const wood=mat(0x805936),dark=mat(0x4b4130),plank=mat(0x997346);
 const texture=document.createElement('canvas');texture.width=128;texture.height=256;const grain=texture.getContext('2d');grain.fillStyle='#b7a991';grain.fillRect(0,0,128,256);
 for(let i=0;i<1500;i++){const x=(i*71)%127,y=(i*83+i*i*3)%255;grain.fillStyle=i%4?'rgba(72,46,23,.27)':'rgba(232,223,189,.42)';grain.fillRect(x,y,1+(i%2),3+(i*13%77));}
 const timberMap=new T.CanvasTexture(texture);timberMap.encoding=T.sRGBEncoding;for(const m of [wood,dark,plank]){m.map=timberMap;m.bumpMap=timberMap;m.bumpScale=.013;}

 const cube=new T.BoxGeometry(1,1,1);
 function box(parent,x,y,z,w,h,d,m,cast=true){const o=new T.Mesh(cube,m);o.position.set(x,y,z);o.scale.set(w,h,d);o.castShadow=cast;o.receiveShadow=true;parent.add(o);return o}
 function beam(parent,a,b,width,height,m){const A=new T.Vector3(...a),B=new T.Vector3(...b),delta=B.clone().sub(A);
  const o=box(parent,(A.x+B.x)/2,(A.y+B.y)/2,(A.z+B.z)/2,width,delta.length(),height,m);
  o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());return o;}
 const bridges=[];
 for(const c of network.crossings){
  if(c.kind!=='timber-bridge')continue;
  const r=network.routes.find(route=>route.id===c.route),a=roadPoint(r,c.start),b=roadPoint(r,c.end);
  if(ground(c.center.x,c.center.z,1)<=0)throw Error('Dry bridge span');
  const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
  let height=network.waterLevel+.76;
  for(let s=c.start;s<=c.end+.01;s+=.16){const t=roadPoint(r,s);for(const n of [-2.18,0,2.18])height=Math.max(height,ground(t.x-t.tz*n,t.z+t.tx*n)+.13);}

  const bridge=new T.Group();bridge.name='Timber through-road bridge';bridge.position.set((a.x+b.x)/2,height,(a.z+b.z)/2);bridge.rotation.y=-Math.atan2(dz,dx);scene.add(bridge);
  const width=4.3,planks=Math.ceil(len/.24);
  for(let i=0;i<planks;i++)box(bridge,-len/2+(i+.5)*len/planks,-.09,0,len/planks-.006,.18,width,i%4===0?wood:plank);
  for(const side of [-1,1]){
   const z=side*(width/2-.12);box(bridge,0,-.30,z,len,.30,.24,dark);
   box(bridge,0,.83,z,len+.14,.13,.12,wood);
   for(const x of [-len/2+.09,0,len/2-.09]){box(bridge,x,.40,z,.14,.80,.14,wood);
    if(x){const gx=bridge.position.x+x*dx/len-z*dz/len,gz=bridge.position.z+x*dz/len+z*dx/len;
     const deep=height-ground(gx,gz);if(deep>.43)box(bridge,x,-(deep+.43)/2,z,.26,deep-.43,.27,dark);}}
   beam(bridge,[-len/2+.18,.18,z],[-.16,.76,z],.076,.082,wood);
   beam(bridge,[.16,.76,z],[len/2-.18,.18,z],.076,.082,wood);
  }
  // Ramp ends bear on the road grade; both approaches are part of the travel surface.
  const ramps=[];
  for(const dir of [-1,1]){
   const edge=dir<0?c.start:c.end,out=roadPoint(r,edge+dir*1.8),outer=ground(out.x,out.z)+.02;
   const drop=height-outer,span=Math.hypot(1.8,drop),o=box(bridge,dir*(len/2+.90),-drop/2-.046,0,span,.09,width,wood);
   o.rotation.z=-dir*Math.atan2(drop,1.8);ramps.push(outer);
  }
  const batches=new Map();
  for(const piece of [...bridge.children]){
   piece.updateMatrix();const g=piece.geometry.clone().applyMatrix4(piece.matrix);
   if(!batches.has(piece.material))batches.set(piece.material,[]);batches.get(piece.material).push(g);bridge.remove(piece);
  }
  for(const [m,geos] of batches){const o=new T.Mesh(mergeBufferGeometries(geos),m);o.castShadow=o.receiveShadow=true;bridge.add(o);}
  bridges.push({...c,height,ramps});
 }
 function roadHeight(route,s,x,z){
  for(const c of bridges){if(route.id!==c.route||s<c.start-1.8||s>c.end+1.8)continue;
   if(s<c.start)return c.ramps[0]+(c.height-c.ramps[0])*(s-c.start+1.8)/1.8;
   if(s>c.end)return c.height+(c.ramps[1]-c.height)*(s-c.end)/1.8;
   return c.height;
  }
  return ground(x,z);
 }
 const wagons=actors.wagons;
 for(const w of wagons){
  let best=Infinity;main.line.forEach(([x,z],i)=>{const dist=Math.hypot(x-w.root.position.x,z-w.root.position.z);
   if(dist<best){best=dist;w.s=main.chain[i]}});w.travel=0;
 }
 const walkers=actors.walkers;
 function walk(actor,x,z,dx,dz,step){
  actor.root.position.set(x,ground(x,z),z);actor.root.rotation.y=Math.atan2(dx,dz);
  actor.legs.forEach((leg,i)=>{const f=step*5.1+i*Math.PI;leg.rotation.x=.30*Math.sin(f);leg.position.y=leg.userData.restY+(1-Math.cos(f*2))*.019});
 }
 for(const w of walkers){w.legs.forEach(l=>l.userData.restY=l.position.y);w.progress=w.root.position.z;w.direction=w===walkers[0]?1:-1;w.travel=0;}
 function clonedWorker(){
  const original=walkers[0],root=original.root.clone(true);
  const legs=original.legs.map(o=>root.children[original.root.children.indexOf(o)]);
  root.visible=true;root.rotation.set(0,0,0);scene.add(root);return {root,legs};
 }
 const jobs=new Map(),sites={'survey-west':-16,'survey-middle':-9,'survey-east':-2};
 const occupied=new Set();
 function start(e){
  if(!e?.id||!Object.hasOwn(sites,e.buildingId)||jobs.has(e.id)||occupied.has(e.buildingId))return false;
  occupied.add(e.buildingId);const x=sites[e.buildingId],z=14.96;
  const frame=new T.Group();frame.position.set(x,ground(x,z),z);frame.name='Construction · '+e.id;scene.add(frame);
  const beams=[];
  for(const dir of [-1,1]){
   beams.push(box(frame,0,.14,dir*.81,3.8,.22,.17,wood),box(frame,dir*1.82,.14,0,.17,.22,1.46,wood));
  }
  for(const u of [-1.82,1.82])for(const v of [-.81,.81])beams.push(box(frame,u,1.12,v,.14,1.76,.14,wood));
  for(const dir of [-1,1])beams.push(box(frame,0,2.08,dir*.81,3.8,.16,.16,wood));
  beams.forEach(o=>{o.visible=false;o.castShadow=false});
  const crew=[0,1].map((_,i)=>{
   const w=clonedWorker();const route=[[-4.8+i*.60,.8], [x-.72+i*1.45,1.55], [x-.72+i*1.45,13.9]];
   w.points=route;w.index=0;w.travel=0;walk(w,...route[0],0,1,0);return w;
  });
  jobs.set(e.id,{id:e.id,frame,beams,crew,state:'arriving',stage:0,workTime:0});
  return true;
 }
 window.addEventListener('start-effort',e=>start(e.detail));
 const birdGeometry=new T.BufferGeometry(),birds=6,birdPositions=new Float32Array(birds*36);
 birdGeometry.setAttribute('position',new T.BufferAttribute(birdPositions,3).setUsage(T.DynamicDrawUsage));
 const flock=new T.Mesh(birdGeometry,new T.MeshBasicMaterial({color:new T.Color('#323632').convertSRGBToLinear(),side:T.DoubleSide}));flock.frustumCulled=false;flock.name='Flying crows';scene.add(flock);
 // A static cached shadow map plus lightweight moving ground-contact shadows.
 const c=document.createElement('canvas');c.width=c.height=48;const ctx=c.getContext('2d'),g=ctx.createRadialGradient(24,24,1,24,24,24);
 g.addColorStop(0,'rgba(43,36,45,.55)');g.addColorStop(.53,'rgba(43,36,45,.24)');g.addColorStop(1,'rgba(43,36,45,0)');ctx.fillStyle=g;ctx.fillRect(0,0,48,48);
 const shadows=new T.InstancedMesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:new T.CanvasTexture(c),transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}),32);
 shadows.frustumCulled=false;scene.add(shadows);
 const matrix=new T.Object3D();let sn=0,time=0;
 function contact(x,y,z,w,d,yaw){matrix.position.set(x,y+.026,z);matrix.rotation.set(-Math.PI/2,0,yaw,'XYZ');matrix.scale.set(w,d,1);matrix.updateMatrix();shadows.setMatrixAt(sn++,matrix.matrix);}
 const blockers=()=>[...walkers,...[...jobs.values()].flatMap(j=>j.crew)];
 function hazard(x,z,direction){
  return wagons.some(w=>{const a=w.root.position;
   return Math.abs(a.x-x)<4.3&&Math.abs(a.z-z)<1.65&&((a.z-z)*direction>-.3);});
 }
 function update(dt){
  time+=dt;sn=0;
  for(const w of wagons){const before=w.root.position,heading=w.sign;
   const hold=blockers().some(a=>{const p=a.root.position,forward=(p.x-before.x)*heading;return Math.abs(p.z-before.z)<1.04&&forward>3.9&&forward<5.6});
   const distance=hold?0:dt*(heading===1?1.08:1.17);w.travel+=distance;w.s=(w.s+main.chain.at(-1)+distance*heading)%main.chain.at(-1);
   const p=roadPoint(main,w.s),lane=heading*(.87+1.61*clamp((13-Math.abs(p.x+6))/5,0,1));
   const x=p.x+p.tz*lane,z=p.z-p.tx*lane,y=roadHeight(main,w.s,x,z),yaw=-Math.atan2(p.tz,p.tx);
   w.root.position.set(x,y,z);w.root.rotation.y=yaw;
   w.wheels.forEach(o=>o.rotation.z=-heading*w.travel/w.radius);
   w.legs.forEach((o,i)=>{const phase=w.travel*4.3+[0,Math.PI,Math.PI*.68,Math.PI*1.68][i];o.rotation.z=heading*.255*Math.sin(phase)});
   contact(x,y,z,3.4,1.92,yaw);contact(x+heading*3*p.tx,y,z+heading*3*p.tz,2.12,.89,yaw);
  }
  walkers.forEach((w,i)=>{if(w.progress>=13.4)w.direction=-1;if(w.progress<=.98)w.direction=1;
   const x=i?-2.22:-.96;if(!hazard(x,w.progress,w.direction)){w.progress+=w.direction*(i?.64:.76)*dt;w.travel+=dt*(i?.64:.76)}
   walk(w,x,w.progress,0,w.direction,w.travel);contact(x,ground(x,w.progress),w.progress,.52,.45,0);
  });
  for(const job of jobs.values()){
   if(job.stage)contact(job.frame.position.x,job.frame.position.y,job.frame.position.z,4.0,1.95,0);
   let arrived=true;
   for(const w of job.crew){
    if(w.index<w.points.length-1){arrived=false;const p=w.root.position,target=w.points[w.index+1],dx=target[0]-p.x,dz=target[1]-p.z,len=Math.hypot(dx,dz);
     if(!hazard(p.x,p.z,Math.sign(dz))||Math.abs(dz)<.5){const travel=Math.min(len,.98*dt),f=travel/Math.max(len,.0001);w.travel+=travel;
      walk(w,p.x+dx*f,p.z+dz*f,dx,dz,w.travel);if(len-travel<.001)w.index++;}
    }else if(job.state==='framing'){w.root.rotation.x=.055+.055*Math.sin(time*3+w.root.position.x)}
    contact(w.root.position.x,w.root.position.y,w.root.position.z,.52,.45,0);
   }
   if(arrived&&job.state==='arriving')job.state='framing';
   if(job.state==='framing'){job.workTime+=dt;const next=Math.min(job.beams.length,1+Math.floor(job.workTime/1.45));
    while(job.stage<next)job.beams[job.stage++].visible=true;
    if(next===job.beams.length){job.state='frame-raised';for(const w of job.crew)w.root.rotation.x=0;}
   }
  }
  shadows.count=sn;shadows.instanceMatrix.needsUpdate=true;
  for(let i=0;i<birds;i++){
   const phase=time*.15+i*.084,x=-7+12*Math.cos(phase)+Math.sin(i*2.3)*1.4,z=2+9*Math.sin(phase)+Math.cos(i*1.9)*1.8,y=5.6+Math.sin(phase*1.8+i)*.6;
   const flap=Math.sin(time*6.7+i*2.11)*(.4+.3*Math.sin(time*.37+i)),tx=-Math.sin(phase),tz=Math.cos(phase);
   const hull=[[.12,0,0],[-.13,0,0],[-.10,.22,.05],[.12,0,0],[-.10,.22,.05],[-.22,.44,.04+flap*.24]];
   for(let k=0;k<12;k++){const [u,span,h]=hull[k%6],l=span*(k<6?1:-1);
    birdPositions.set([x+u*tx-l*tz,y+h,z+u*tz+l*tx],i*36+k*3);}
  }birdGeometry.attributes.position.needsUpdate=true;
 }
 return {update,start,jobs,bridges,flock};
}
