// Seconds relative to each marker's own alert. sample() never changes its clock.
export function createAlertClock(now, reduced=false, random=Math.random){
 let start,initialHeight,rate,next,disabled=reduced;
 const arcs=[[0,.64,17],[.64,.34,6],[.98,.20,2.25],[1.18,.13,.72]];
 const impacts=[.64,.98,1.18],waveLife=.86;
 const wait=()=>15+15*random();
 function launch(t,height=0){
  start=t;initialHeight=height;rate=.96+.08*random();
  next=t+(impacts[2]+waveLife)*rate+wait();
 }
 function sample(t){
  const elapsed=disabled?Infinity:Math.max(0,(t-start)/rate);
  let hop=0,squash=0;
  for(const [begin,duration,height] of arcs){
   const u=(elapsed-begin)/duration;if(u<0||u>=1)continue;
   hop=4*height*u*(1-u)+(begin===0?initialHeight*(1-u):0);
   break;
  }
  for(let i=0;i<impacts.length;i++){
   const u=(elapsed-impacts[i])/.085;
   if(u>=0&&u<1)squash=Math.max(squash,(1-i*.3)*Math.sin(Math.PI*u));
  }
  return {hop,squash,waves:impacts.map(at=>(elapsed-at)/waveLife)};
 }
 if(disabled){start=-Infinity;initialHeight=0;rate=1;next=Infinity}else launch(now);
 return {
  sample,
  tick(t){if(!disabled&&t>=next)launch(t);return sample(t)},
  alert(t){if(!disabled)launch(t,sample(t).hop)},
  reduce(on,t){if(on===disabled)return;disabled=on;start=-Infinity;next=on?Infinity:t+wait()},
  get start(){return start},get rate(){return rate},get next(){return next}
 };
}
