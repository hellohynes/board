export function roadPoint(route,s){
 const {line,chain}=route;s=Math.max(0,Math.min(chain.at(-1),s));let lo=0,hi=chain.length-1;
 while(hi-lo>1){const m=(lo+hi)>>1;if(chain[m]>s)hi=m;else lo=m}
 const [x,z]=line[lo],[X,Z]=line[hi],len=chain[hi]-chain[lo],t=(s-chain[lo])/len;
 return {x:x+(X-x)*t,z:z+(Z-z)*t,tx:(X-x)/len,tz:(Z-z)/len};
}
