// All dimensions in meters. Use solids before batching; coincident bearing
// faces are valid. An assembly can contain deliberate fasteners and joints.
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
function oriented(p){return p.obb||{center:p.min.map((v,i)=>(v+p.max[i])/2),radii:p.min.map((v,i)=>(p.max[i]-v)/2),axes:[[1,0,0],[0,1,0],[0,0,1]]}}
function penetrates(a,b){
 const A=oriented(a),B=oriented(b),delta=A.center.map((v,i)=>v-B.center[i]);
 const radius=(box,axis)=>box.axes.reduce((n,v,i)=>n+Math.abs(dot(v,axis))*box.radii[i],0);
 for(const axis of [...A.axes,...B.axes,...A.axes.flatMap(i=>B.axes.map(j=>cross(i,j)))]){
  const len=Math.hypot(...axis);if(len<1e-9)continue;
  if(radius(A,axis)+radius(B,axis)-Math.abs(dot(delta,axis))<=.001*len)return false;
 }return true;
}
export class ClearanceAudit {
 constructor(){this.parts=[];this.bearings=[];this.tests=0}
 solid(id,assembly,min,max,obb){this.parts.push({id,assembly,min:[...min],max:[...max],obb})}
 bearing(id,bottom,support){this.bearings.push({id,error:Math.abs(bottom-support)})}
 collisions(){
  const hits=[],sorted=this.parts.slice().sort((a,b)=>a.min[0]-b.min[0]);
  this.tests=0;
  for(let i=0;i<sorted.length;i++)for(let j=i+1;j<sorted.length;j++){
   const a=sorted[i],b=sorted[j];
   if(b.min[0]>=a.max[0]-.001)break;
   if(a.assembly===b.assembly)continue;
   this.tests++;
   const overlap=a.min.map((v,k)=>Math.min(a.max[k],b.max[k])-Math.max(v,b.min[k]));
   if(overlap.every(d=>d>.001)&&penetrates(a,b))hits.push({a:a.id,b:b.id,overlap:overlap.map(v=>+v.toFixed(4))});
  }return hits;
 }
 finish(){
  const hits=this.collisions(),unsupported=this.bearings.filter(b=>b.error>.001);
  if(hits.length||unsupported.length)throw Error('Geometry clearance: '+JSON.stringify({hits:hits.slice(0,24),unsupported:unsupported.slice(0,12)}));
  return {solids:this.parts.length,independentBroadPhasePairs:this.tests,bearings:this.bearings.length,penetrations:hits.length,unsupported:unsupported.length,toleranceMeters:.001};
 }
}
