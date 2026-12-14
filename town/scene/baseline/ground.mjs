import fs from 'node:fs';
import {routes,roadPoint,waterLevel} from './roads.mjs';
import {shops,worldSize,groundSamples,streetZ,streetWidth,farCurb,nearCurb,foundryZ,boulevardLeft,boulevardRight,shopDistance} from './town-layout.mjs';
import {recipe} from './valley-layout.mjs';
import {preparePath,sampleGround} from '../../outputs/freeform-terrain/terrain-engine.mjs';
import {buildChannel,bankCharacter,connectedLake,curve} from '../../outputs/freeform-terrain/natural-water.mjs';
import {field,lattice as hash,mix} from '../style-sample/ground-fields.mjs';
import {blank,writePNG} from '../png.mjs';
const root='outputs/frontier-3d/assets/';
const river=buildChannel([...recipe.outlet,[410,416],[530,395],[705,515],[980,660],[1300,672]],{straightHalfWidth:9.2,bendGain:13}),creek=buildChannel([[-1150,-572],[-890,-484],[-633,-369],[-507,-182],[-412,-124],[-322,9],...recipe.inlet],{straightHalfWidth:3.1,bendGain:1.6});
const shore=preparePath(connectedLake(creek,river,recipe.upperLake,recipe.lowerLake,[recipe.island]));
const paths=routes.map(r=>preparePath([r.line],{closed:false})),flow=preparePath([river.line],{closed:false});
function shoreDistance(x,z){const wz=z-15.8;return sampleGround(shore,(x-wz)*32/3,(x+wz+30)*32/3).d*3/Math.sqrt(2048)}
const crossings=[];
for(const r of routes){
 let wet=null;
 for(let s=0;s<r.chain.at(-1);s+=.12){
  const p=roadPoint(r,s),inside=shoreDistance(p.x,p.z)>0;
  if(inside&&wet===null)wet=s;
  if(!inside&&wet!==null){const mid=roadPoint(r,(s+wet)/2);
   crossings.push({route:r.id,kind:r.id==='cross'&&Math.hypot(mid.x-7.65,mid.z-13.25)<5?'ford':'timber-bridge',wetStart:wet,wetEnd:s,start:wet-1.15,end:s+1.15,center:mid});
   wet=null;
  }
 }
}
fs.writeFileSync(root+'routes.json',JSON.stringify({routes:routes.map(({id,name,ends,line,chain,width})=>({id,name,ends,line,chain,width})),crossings,waterLevel}));
console.log('Route crossings',crossings.map(c=>[c.route,c.kind,c.center.x.toFixed(1),c.center.z.toFixed(1)]));
const sections=new Map(flow.segments.map((s,i)=>[s,river.sections[i]]));
const limit=(v,a=0,b=1)=>Math.max(a,Math.min(b,v)),soft=t=>(t=limit(t))*t*(3-2*t);
const hill=(x,z,a,b,r)=>Math.exp(-((x-a)**2+(z-b)**2)/r**2);
const M=groundSamples,N=2048, dArray=new Float32Array(M*M*9),flip=t=>Math.round(255*limit(t));
function terrain(x,z){
 const waterZ=z-15.8,gx=(x-waterZ)*32/3,gy=(x+waterZ+30)*32/3,s=sampleGround(shore,gx,gy),d=s.d*3/Math.sqrt(2048);
 const fordDistance=Math.abs(sampleGround(paths[1],x,z).d);
 // Keep two wheel lanes clear, but let the worn shoulder follow drainage
 // and grass islands. Both ends narrow into their outbound tracks.
 const east=Math.max(0,x-1.3),west=Math.max(0,-15-x);
 const rightFall=soft(east/7.8),leftFall=soft(west/10.8);
 const centre=streetZ+.27*Math.sin(x*.31)+.19*Math.sin(x*.67+1.2)-.21*west;
 const shoulder=.64*Math.sin(x*.52+(z>centre?.8:3.1))+.38*Math.sin(x*.97+.4*z);
 const width=mix(6.58+shoulder,1.03+.21*Math.sin(x*.42),Math.max(rightFall,leftFall));
 const signedRoad=Math.abs(z-centre)-width;
 const roadEnd=x-5.9;
 const mainStreet=Math.max(signedRoad,roadEnd);
 const mainDist=Math.abs(sampleGround(paths[0],x,z).d);
 let rd=Math.max(0,Math.min(fordDistance-1.38,mainDist-1.45,mainStreet));
 for(const shop of shops){
  const doorZ=shop.z+shop.d*.5,doorX=shop.x-shop.w*.15;
  rd=Math.min(rd,Math.hypot(x-doorX,z-limit(z,doorZ,streetZ)));
 }
 const isLake=s.qx< -49,sec=isLake?null:sections.get(sampleGround(flow,s.qx,s.qy).segment);
 const bump=(p,rx,ry)=>Math.exp(-(((s.qx-p[0])/rx)**2+((s.qy-p[1])/ry)**2));
 const beach=bump(recipe.beach,52,38),point=bump(recipe.rockyPoint,17,27),bend=sec?bankCharacter(sec,s.qx,s.qy):null;
 const bar=isLake?beach:bend.bar,cut=isLake?point:bend.exposed,shelf=(isLake?limit(7+16*beach-5*point,2,24):bend.shelf)*.066291;
 const u=(x+15)/30,v=(z+15)/30,n=field(u,v,7,8,23),ridge=1.17*hill(x,z,-11,-11,5.7)+.52*hill(x,z,8,-11,6.2)+.40*hill(x,z,10,9,5);
 let lot=Math.hypot(Math.max(0,Math.abs(x+4.5)-4.5),Math.max(0,Math.abs(z-foundryZ)-3));
 for(const shop of shops)lot=Math.min(lot,shopDistance(x,z,shop));
 const isFord=crossings.some(c=>c.kind==='ford'&&Math.hypot(x-c.center.x,z-c.center.z)<4.5);
 const ford=isFord?(1-soft((fordDistance-1.22)/.58)):0;
 const dryHeight=.37+.36*n+ridge;
 let height=d>0?waterLevel-.025-1.05*soft(d/Math.max(.52,shelf)):
  waterLevel-.025+(dryHeight-waterLevel)*soft(-d/(1.05+.38*bar-.56*cut));
 if(d<0)height+=Math.min(1,-d*2)*.10*(n-.4);
 if(d>0)height=mix(height,waterLevel-.085+.035*(n-.5),ford);
 const back=-(x*.53+z*.85);
 const range=soft((back-10.5)/15)*soft((-d-.5)/2.5);
 const ridgeform=5.9+2.7*Math.sin(x*.29+z*.16)+2.3*Math.cos(z*.31-x*.1)+1.7*Math.sin(x*.69+z*.32);
 const lateral=x*.848-z*.53,spine=24+2.3*Math.sin(lateral*.14)+1.15*Math.cos(lateral*.31);
 const ledge=Math.exp(-Math.pow((back-spine)/3.25,2))*(2.4+.72*Math.sin(lateral*.42)+.55*Math.cos(lateral*.67));
 height+=range*(ridgeform+ledge+Math.max(0,back-26)*.21);
 const blockDistance=Math.hypot(Math.max(0,boulevardLeft-.5-x,x-boulevardRight-.5),Math.max(0,farCurb-2.1-z,z-nearCurb-1.7));
 height=mix(.48,height,soft(Math.min(lot,blockDistance)/1.1));
 return [height,d,rd,lot,bar,cut,shelf,ford,sec?Math.atan2(sec.ty,sec.tx):-.3];
}
for(let j=0;j<M;j++)for(let i=0;i<M;i++)dArray.set(terrain((i/(M-1)-.5)*worldSize,(j/(M-1)-.5)*worldSize),(j*M+i)*9);
fs.writeFileSync(root+'ground.bin',Buffer.from(dArray.buffer));
const img=blank(N,N),hydro=blank(N,N),ao=blank(N,N),flowTex=blank(N,N);
const blend=(a,b,t)=>a.map((v,k)=>mix(v,b[k],limit(t)));
for(let j=0;j<N;j++)for(let i=0;i<N;i++){
 const u=(i+.5)/N,v=(j+.5)/N,x=(u-.5)*worldSize,z=(v-.5)*worldSize;
 const ix=Math.min(M-2,Math.floor(u*(M-1))),iz=Math.min(M-2,Math.floor(v*(M-1))),base=(ix+iz*M)*9,fx=u*(M-1)-ix,fz=v*(M-1)-iz;
 const samp=k=>mix(mix(dArray[base+k],dArray[base+9+k],fx),mix(dArray[base+M*9+k],dArray[base+(M+1)*9+k],fx),fz);
 const d=samp(1),rd=samp(2),lot=samp(3),bar=samp(4),cut=samp(5),shelf=samp(6),ford=samp(7);
 const broad=field(u,v,11,9,7),tuft=field(u,v,51,39,14),rough=field(u,v,109,98,22),grain=hash(i,j,11),meadow=field(u,v,4,6,71);
 const hilltop=samp(0);
 let rgb=blend([51,78,38],[146,144,72],soft(.41*broad+.59*meadow));rgb=blend(rgb,[69,106,50],tuft*.36);
 rgb=blend(rgb,[143,128,74],soft((tuft*.55+meadow*.45-.62)*4)*.7);
 const ridgeBand=.5+.5*Math.sin(x*1.4+z*.58+hilltop*3.7+rough*.9);
 const mineral=blend([84,92,88],[139,137,117],.48*rough+.34*broad+.18*ridgeBand);
 rgb=blend(rgb,mineral,soft((hilltop-2.1)/3.0)*(.72+.28*ridgeBand));

 const sand=soft((d+bar*1.18+.12*tuft)/.18);
 if(d>-.01||sand>0)rgb=blend(rgb,blend([160,137,94],[206,188,133],rough),sand);
 const erode=soft((d+.46*cut+.03)/.13)*cut;rgb=blend(rgb,[104,85,65],erode);
 const grit=field(u,v,517,445,101),packed=field(u,v,147,182,15);
 const west=Math.max(0,-15-x),east=Math.max(0,x-1.3);
 const taper=Math.max(soft(east/7.8),soft(west/10.8));
 const centre=streetZ+.27*Math.sin(x*.31)+.19*Math.sin(x*.67+1.2)-.21*west;
 const shoulder=.64*Math.sin(x*.52+(z>centre?.8:3.1))+.38*Math.sin(x*.97+.4*z);
 const width=mix(6.58+shoulder,1.03+.21*Math.sin(x*.42),taper);
 const signed=Math.max(Math.abs(z-centre)-width,x-6.0+.62*Math.sin(z*1.02)+.58*(tuft-.5));
 const scatter=(tuft-.5)*1.04+(packed-.5)*.60+(grit-.5)*.24;
 const shoulderWear=1-soft((signed+1.09+scatter)/1.93);
 const approach=Math.min(soft((x-4.1)/3.1),1);
 const narrowTrack=(1-soft((rd-.02-.22*rough)/.95));

 const verge=Math.max(0,1-Math.abs(signed+.9)/3.1);
 const trail=Math.max(shoulderWear*(1-.70*verge*soft((tuft*.57+.43*packed-.40)/.43)),narrowTrack*.70);
 const apron=(1-soft((lot+.15-.92*tuft)/.93))*(.57+.43*rough);
 const dirt=blend([107,87,64],[157,131,92],.38*grit+.32*packed+.30*grain);
 rgb=blend(rgb,dirt,Math.max(apron,trail));
 const lane=mix(2.48,.06,taper);
 const wheelOffset=Math.abs(Math.abs(Math.abs(z-centre)-lane)-.71+.09*Math.sin(x*.53+z*.37));
 const rut=(1-soft(wheelOffset/(.15+.07*packed)))*trail*(.58+.37*tuft)*soft((6.6-x)/2.4);
 rgb=blend(rgb,[85,69,51],rut*.77);
 if(d>0){rgb=blend(rgb,blend([102,116,100],[150,151,116],rough),soft(d/(shelf+.15))*.7);if(ford>.25&&grain>.84)rgb=blend(rgb,[174,166,143],ford*.76)}
 const fac=mix(.84+.15*broad+.13*rough+.10*grain,.90+.08*packed+.08*grit+.09*grain,trail);img.data.set([...rgb.map(v=>Math.min(255,v*fac)),255],(j*N+i)*4);
 hydro.data.set([flip(.5+d/3.6),flip(d/(shelf+.022)),flip(ford),flip((waterLevel-samp(0))/1.3)],(j*N+i)*4);
 const theta=samp(8),tx=Math.cos(theta),ty=Math.sin(theta),ax=(tx+ty)/Math.SQRT2,az=(ty-tx)/Math.SQRT2;
 flowTex.data.set([flip(ax*.5+.5),flip(az*.5+.5),flip(broad),255],(j*N+i)*4);
 let occ=0;for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]){
  let horizon=0;for(const r of [2,5,12]){const xx=limit(ix+dx*r,0,M-1),zz=limit(iz+dz*r,0,M-1);horizon=Math.max(horizon,(dArray[(zz*M+xx)*9]-dArray[base])/(r*worldSize/(M-1)*Math.hypot(dx,dz)))}occ+=Math.atan(horizon)/10;
 }
 let contact=Math.exp(-Math.hypot(Math.max(0,Math.abs(x+4.5)-4),Math.max(0,Math.abs(z-foundryZ+.22)-2.28))*4)*.50;
 for(const shop of shops)contact=Math.max(contact,.53*Math.exp(-shopDistance(x,z,shop)*3.6));
 const o=flip(1-occ*.74-contact*.88);ao.data.set([o,o,o,255],(j*N+i)*4);
}
writePNG(root+'ground.png',img);writePNG(root+'water-fields.png',hydro);writePNG(root+'ground-ao.png',ao);writePNG(root+'flow.png',flowTex);
console.log('Terrain',M,'samples per side.');
