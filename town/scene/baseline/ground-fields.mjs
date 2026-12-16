const mix=(a,b,t)=>a+(b-a)*t;
const smooth=t=>t*t*(3-2*t);
const wrap=(i,n)=>(i%n+n)%n;
function lattice(i,j,seed){
 let a=Math.imul(i+97,1597334677)^Math.imul(j+31,3812015801)^Math.imul(seed,2798796415);
 a=Math.imul(a^(a>>>15),2246822507);
 return ((a^(a>>>13))>>>0)/4294967296;
}
// Periodic fields repeat at the two logical grid edges, including their tangents.
function field(u,v,cols,rows,seed){
 const x=u*cols,y=v*rows,i=Math.floor(x),j=Math.floor(y);
 const sample=(dx,dy)=>lattice(wrap(i+dx,cols),wrap(j+dy,rows),seed);
 return mix(mix(sample(0,0),sample(1,0),smooth(x-i)),mix(sample(0,1),sample(1,1),smooth(x-i)),smooth(y-j));
}
function sandDirtColor(c,u,v,variant=0){
 const envelope=16*u*(1-u)*v*(1-v);
 const a=u+.13*variant*envelope, b=v-.09*variant*envelope;
 const edgeDistance=Math.min(u,1-u,v,1-v);
 const variation=smooth(Math.min(1,edgeDistance*12));
 function texture(cols,rows,seed){
  const common=field(u,v,cols,rows,seed);
  return mix(common,field(a,b,cols,rows,seed+variant*37),variation);
 }
 // Warp across the boundary only along its tangent, preserving neighbor agreement.
 const s=smooth(u+.83*u*(1-u)*(field(a,b,4,4,7)-.5));
 const t=smooth(v+.83*v*(1-v)*(field(a,b,4,4,23)-.5));
 const weight=mix(mix(c[0],c[1],s),mix(c[3],c[2],s),t);
 const drift=texture(3,3,17);
 const wind=texture(7,3,11);
 const grains=texture(12,11,4);
 const soil=texture(5,5,13)*.63+.37*grains;
 const dust=weight+(drift-.5)*.14+(grains-.5)*.09;
 if(dust<.41)return wind>.73&&drift>.39?14:46;
 if(dust<.51)return soil>.48?46:45;
 if(dust<.59)return wind>.67?46:45;
 if(soil>.75)return 38;
 if(soil>.70)return 12;
 if(soil<.27&&wind>.54)return 13;
 return 45;
}

export {field,lattice,mix,smooth,sandDirtColor};
