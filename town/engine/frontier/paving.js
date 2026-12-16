// The visible curb is the zero reference. Recess the building by 8.77 m
// to cover the former deck plus the exposed brick to the curb.
export function brickFrontage(id,x,curbZ,side='N',grade=0){
 if(!['brick-block-3-mid-nodeck','brick-block-3-end-nodeck'].includes(id))throw Error('Expected a deck-free brick block');
 if(!['N','S'].includes(side))throw Error('Frontage side must be N or S');
 const s=side==='N'?1:-1,rot=side==='N'?0:Math.PI;
 const building={model:id,x,y:grade,z:curbZ-s*8.77,rot};
 const modules=Array.from({length:10},(_,i)=>({model:'walk-brick-1-5',x:x+(i-4.5)*1.5,y:grade,z:curbZ-s*1.5,rot}));
 return {building,modules,entrance:[x,grade+.30,building.z+5.88*s],curbZ};
}
// The old filler is a single square. Retain only the street half and
// recenter it before rotating it into the street's local axes.
export function brickGap(instance){
 const street=instance.getObjectByName('StreetHalf'),porch=instance.getObjectByName('PorchHalf');
 if(!street||!porch)throw Error('Expected the walk-brick-1-5 model');
 porch.removeFromParent();street.position.z=-.75;
 for(const [name,z] of [['Deck_N',-.75],['Deck_S',.75]]){
  const socket=instance.getObjectByName(name);if(socket)socket.position.z=z;
 }
 instance.updateMatrixWorld(true);return instance;
}
export function roadMaps(THREE,color,normal){
 for(const t of [color,normal]){
  if(!t)continue;
  t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.anisotropy=8;
  if('colorSpace' in t)t.colorSpace=t===color?THREE.SRGBColorSpace:THREE.NoColorSpace;
  else t.encoding=t===color?THREE.sRGBEncoding:THREE.LinearEncoding;
  t.needsUpdate=true;
 }
 const opts={map:color,roughness:normal?.79:.95,metalness:0};
 if(normal){opts.normalMap=normal;opts.normalScale=new THREE.Vector2(.8,.8);}
 return new THREE.MeshStandardMaterial(opts);
}
