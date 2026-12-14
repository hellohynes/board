import * as T from 'three';
import {makeTraffic} from './town-motion.mjs';
import {makeKit} from '../kit/core.mjs';
import {configureRenderer,setSky,addLights,applyTownGrade} from '../kit/lighting.mjs';
import {makeWater} from '../kit/water.mjs';
import {makeLandMaterial,addHinterland} from '../kit/land.mjs';
import {addGrass} from '../kit/grass.mjs';
import {dressMeadow} from '../kit/meadow.mjs';
import {addPlants} from '../kit/plants.mjs';
import {addWoodlands} from '../kit/woodlands.mjs';
import {addForestStands} from '../kit/forest.mjs';
import {addRocks} from '../kit/rocks.mjs';
import {createTelegram} from './telegram.mjs';
import {ClearanceAudit} from './geometry-check.mjs';
import {shops,worldSize,groundSamples,streetZ,farCurb,nearCurb,streetWidth,foundryZ,boulevardLeft,boulevardRight} from './town-layout.mjs';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {mergeBufferGeometries,mergeVertices} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
const payload=window.PACKED, canvas=document.querySelector('canvas'),state=document.querySelector('#state');
const bytes=name=>{const s=atob(payload[name]),a=new Uint8Array(s.length);for(let i=0;i<s.length;i++)a[i]=s.charCodeAt(i);return a};
let seed=89641;const rand=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
const clamp=(v,min=0,max=1)=>Math.max(min,Math.min(max,v)),mix=(a,b,t)=>a+(b-a)*t;
const data=new Float32Array(bytes('ground.bin').buffer),M=groundSamples;
function sampleGrid(x,z,k=0){
 const a=clamp(x/worldSize+.5)*(M-1),b=clamp(z/worldSize+.5)*(M-1),i=Math.min(M-2,Math.floor(a)),j=Math.min(M-2,Math.floor(b)),p=9*(j*M+i)+k;
 return mix(mix(data[p],data[p+9],a-i),mix(data[p+M*9],data[p+(M+1)*9],a-i),b-j);
}
// Match the rendered terrain triangle, including its diagonal, for contact queries.
const resolution=320,sceneAudit=new ClearanceAudit(), fixtures=new ClearanceAudit(), obstacles=[];
function ground(x,z,k=0){
 if(k)return sampleGrid(x,z,k);
 const a=clamp(x/worldSize+.5)*resolution,b=clamp(z/worldSize+.5)*resolution;
 const i=Math.min(resolution-1,Math.floor(a)),j=Math.min(resolution-1,Math.floor(b));
 const u=a-i,v=b-j,at=(I,J)=>sampleGrid((I/resolution-.5)*worldSize,(J/resolution-.5)*worldSize);
 return u+v<1?at(i,j)*(1-u-v)+at(i+1,j)*u+at(i,j+1)*v:at(i+1,j+1)*(u+v-1)+at(i+1,j)*(1-v)+at(i,j+1)*(1-u);
}
function reserve(id,x,z,rx,rz,bottom,top,optional=false){
 if(optional&&network.crossings.some(c=>{const dx=x-c.center.x,dz=z-c.center.z;
   return Math.abs(dx*c.center.tx+dz*c.center.tz)<(c.end-c.start)/2+2.0+rx&&Math.abs(-dx*c.center.tz+dz*c.center.tx)<2.18+rz;
 }))return false;
 const min=[x-rx,bottom,z-rz],max=[x+rx,top,z+rz];
 if(optional&&obstacles.some(p=>min.every((v,i)=>p.max[i]>v+.002&&max[i]>p.min[i]+.002)))return false;
 obstacles.push({min,max});sceneAudit.solid(id,id,min,max);return true;
}
function snapToMesh(g,id){
 const v=g.attributes.position;let gap=Infinity;
 for(let i=0;i<v.count;i++)gap=Math.min(gap,v.getY(i)-ground(v.getX(i),v.getZ(i)));
 g.translate(0,-gap,0);let bearing=Infinity;
 for(let i=0;i<v.count;i++)bearing=Math.min(bearing,v.getY(i)-ground(v.getX(i),v.getZ(i)));
 return bearing;
}
const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance',preserveDrawingBuffer:false});
configureRenderer(renderer,1.25);renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;
const start=new T.Vector3(-4.5,.82,5.55),focus=start.clone();
const scene=new T.Scene(),camera=new T.PerspectiveCamera(30,1,.3,240);
const elevation=50*Math.PI/180,azimuth=32*Math.PI/180;
const forward=new T.Vector3(Math.sin(azimuth),0,Math.cos(azimuth));
const right=new T.Vector3(Math.cos(azimuth),0,-Math.sin(azimuth));
const view=forward.clone().multiplyScalar(Math.cos(elevation));view.y=Math.sin(elevation);
let cameraDistance=50;
setSky(scene);
function cameraUpdate(){camera.position.copy(focus).addScaledVector(view,cameraDistance);camera.lookAt(focus);camera.updateMatrixWorld();}
function resize(){const w=innerWidth,h=innerHeight;renderer.setSize(w,h,false);
 camera.aspect=w/h;cameraDistance=Math.max(66,74/camera.aspect);scene.fog.near=cameraDistance+19;scene.fog.far=cameraDistance+97;camera.updateProjectionMatrix();cameraUpdate()}
addEventListener('resize',resize);resize();
const {sun}=addLights(scene,renderer);
const tex=async(name,color=false)=>{const t=await new T.TextureLoader().loadAsync('data:image/png;base64,'+payload[name]);t.flipY=false;t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());if(color)t.encoding=T.sRGBEncoding;return t};
const kit=makeKit({scene,ground,rand,reserve:(...a)=>reserve(...a),audit:sceneAudit,obstacles,waterY:0});const {mesh,append,rod,flush,batch}=kit;
let foundryObject,traffic;const actors={wagons:[],walkers:[]},network=JSON.parse(new TextDecoder().decode(bytes('routes.json'))),waterY=network.waterLevel;kit.waterY=waterY;const clock={value:0},treeCrowns=kit.treeCrowns;
let telegrams=[];
async function main(){
 const [landTex,hydro,ao,flowTex,model]=await Promise.all([tex('ground.png',true),tex('water-fields.png'),tex('ground-ao.png'),tex('flow.png'),new Promise((resolve,reject)=>new GLTFLoader().parse(bytes('foundry.glb').buffer,'',resolve,reject))]);
 const landGeo=new T.PlaneGeometry(worldSize,worldSize,resolution,resolution);landGeo.rotateX(-Math.PI/2);
 const v=landGeo.attributes.position,uv=landGeo.attributes.uv;
 for(let i=0;i<v.count;i++){const x=v.getX(i),z=v.getZ(i);v.setY(i,sampleGrid(x,z));uv.setXY(i,x/worldSize+.5,z/worldSize+.5)}
 landGeo.computeVertexNormals();landGeo.setAttribute('uv2',uv.clone());
 const land=mesh(landGeo,makeLandMaterial({map:landTex,ao}),true,true);
 land.name='Mill Creek terrain and forest slopes';
 const modelScene=model.scene;modelScene.position.set(-4.5,ground(-4.5,foundryZ),foundryZ);modelScene.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;o.material.envMapIntensity=.53;}});scene.add(modelScene);foundryObject=modelScene;
 addHinterland(kit,land.material,{rect:[-worldSize/2,-worldSize/2,worldSize,worldSize]});
 const water=makeWater(kit,{hydro,flowTex,sun,clock,waterY,rect:[-worldSize/2,-worldSize/2,worldSize,worldSize]});
 addStreet();addStreetLife();addGrass(kit);addPlants(kit);addWoodlands(kit,{view:{start,forward,right}});const forest=addForestStands({T,scene,ground,treeCrowns,obstacles});addRocks(kit);addSmoke();addSignals();
 traffic=makeTraffic({T,scene,actors,network,ground});
 const buildButton=document.querySelector('#start-effort');
 buildButton.onclick=()=>{const ok=traffic.start({id:'review-build',buildingId:'survey-middle',state:'active'});
  if(ok){buildButton.disabled=true;buildButton.textContent='Crew dispatched'}};
 dressMeadow({land,grass:scene.getObjectByName('Static grass blades'),trees:treeCrowns,worldSize,ground,scene});
 applyTownGrade(scene,water);
 const markerSites=[...shops,{id:'foundry',x:-4.5,z:foundryZ,roofAttachment:{height:3.63+.055/Math.cos(.24),z:.35,pitch:.24}}];
 const efforts=JSON.parse(new TextDecoder().decode(bytes('efforts.json')));
 function setEfforts(snapshot){
  for(const effort of snapshot)if(effort.state==='active'&&effort.buildingId?.startsWith('survey-'))traffic.start(effort);
  const wanted=new Map(snapshot.filter(e=>e.questions?.length&&markerSites.some(site=>site.id===e.buildingId)).map(e=>[e.id,e]));
  const existing=new Map();
  for(const marker of telegrams){
   if(wanted.get(marker.effortId)?.buildingId===marker.buildingId)existing.set(marker.effortId,marker);
   else marker.dispose();
  }
  const updated=[];
  for(const e of wanted.values()){
   const marker=existing.get(e.id);
   if(marker){marker.setEffort(e);updated.push(marker);continue}
   const shop=markerSites.find(s=>s.id===e.buildingId);
   if(!shop)throw Error('Unknown effort building: '+e.buildingId);
   updated.push(createTelegram({scene,camera,effort:e,shop,grade:ground(shop.x,shop.z)}));
  }
  telegrams.splice(0,telegrams.length,...updated);
 }
 setEfforts(efforts);
 window.addEventListener('update-efforts',event=>setEfforts(event.detail.efforts));
 scene.traverse(obj=>{
  const m=obj.material;if(obj.isMesh&&obj.castShadow&&m?.map&&m.alphaTest>0){
   obj.customDepthMaterial=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking,map:m.map,alphaTest:m.alphaTest,side:T.DoubleSide});
  }
 });
 const geometryReport={streetWidthMeters:streetWidth,scene:sceneAudit.finish(),shopDetails:fixtures.finish()};
 window.sceneReview={scene,camera,renderer,model:modelScene,traffic,network,forest,actors,clock,water,land,signals,telegrams,setEfforts,geometryReport,ready:true};state.hidden=true;render();
}
const smoke=[];
function addSmoke(){const c=document.createElement('canvas');c.width=c.height=64;const ctx=c.getContext('2d'),g=ctx.createRadialGradient(32,32,2,32,32,32);g.addColorStop(0,'rgba(210,204,184,.44)');g.addColorStop(.45,'rgba(200,198,183,.20)');g.addColorStop(1,'rgba(200,198,183,0)');ctx.fillStyle=g;ctx.fillRect(0,0,64,64);const t=new T.CanvasTexture(c);
 for(let i=0;i<9;i++){const sp=new T.Sprite(new T.SpriteMaterial({map:t,transparent:true,depthWrite:false,opacity:.24}));scene.add(sp);smoke.push(sp)}}
let last=0;
function render(now=0){requestAnimationFrame(render);if(document.hidden)return;const dt=Math.min(.10,Math.max(0,(now-last)/1000));clock.value+=dt;last=now;traffic?.update(dt);
 for(let i=0;i<smoke.length;i++){const t=(clock.value*.16+i/smoke.length)%1;smoke[i].position.set(-1.83+t*.78,6.19+t*2.05,foundryZ-1.40+t*.19);smoke[i].scale.setScalar(.36+t*1.12);smoke[i].material.opacity=.32*(1-t)}
 for(const mark of signals)mark.material.uniforms.viewport.value.set(innerWidth,innerHeight);for(const telegram of telegrams)telegram.update(now*.001);renderer.render(scene,camera);}
function pan(dx,dy){
 const pixelSpan=2*cameraDistance*Math.tan(camera.fov*Math.PI/360)/(camera.zoom*innerHeight);
 focus.addScaledVector(right,-dx*pixelSpan);focus.addScaledVector(forward,-dy*pixelSpan/Math.sin(elevation));
 focus.x=clamp(focus.x,-18,10);focus.z=clamp(focus.z,-13,12);cameraUpdate()
}
function zoomBy(factor){camera.zoom=clamp(camera.zoom*factor,.91,1.12);camera.updateProjectionMatrix();}
canvas.addEventListener('wheel',e=>{e.preventDefault();zoomBy(Math.exp(-clamp(e.deltaY,-150,150)*.0014))},{passive:false});
let down=null;
canvas.onpointerdown=e=>{down=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId)};
canvas.onpointermove=e=>{if(down){pan(e.clientX-down[0],e.clientY-down[1]);down=[e.clientX,e.clientY]}};
canvas.onpointerup=canvas.onpointercancel=()=>down=null;
addEventListener('keydown',e=>{if(document.querySelector('dialog[open]'))return;const off={ArrowLeft:[36,0],ArrowRight:[-36,0],ArrowUp:[0,36],ArrowDown:[0,-36]}[e.key];if(off){e.preventDefault();pan(...off)}});
document.querySelector('#reset').onclick=()=>{focus.copy(start);camera.zoom=1;camera.updateProjectionMatrix();cameraUpdate()};

function addStreetLife(){
 const f=foundryObject;
 const fbox=new T.Box3().setFromObject(f);sceneAudit.solid('foundry envelope','foundry',fbox.min.toArray(),fbox.max.toArray());
 obstacles.push({min:fbox.min.toArray(),max:fbox.max.toArray()});
 sceneAudit.bearing('foundry foundation',f.position.y,ground(-4.5,foundryZ));
 const make=(name,g,col)=>append(name,g,col);
 const timber=(x,y,z,w,h,d,col)=>{
  const g=new T.BoxGeometry(w,h,d);g.translate(x,y,z);make('fittings',g,col);
 };
 // Unbuilt lots have corner pegs. Only the buildings own a boardwalk.
 for(const x0 of [-19,-12,-5]){
  for(const x of [x0,x0+6])for(const z of [nearCurb+.76,nearCurb+3.14]){
   const y=ground(x,z),h=.82,w=.091,id='survey stake '+x+','+z;
   reserve(id,x,z,.10,.10,y,y+h);
   timber(x,y+h/2,z,w,h,w,0x967048);timber(x,y+h-.085,z,.095,.13,.095,0xede0b8);
   timber(x+.071,y+h-.09,z-.009,.16,.045,.035,0xc3a268);
   sceneAudit.bearing(id,y,ground(x,z));
  }
 }
 for(const [x,z] of [[-16.2,farCurb+.65],[-3.3,farCurb+.65],]){
  const y=ground(x,z),w=2.55,railY=y+1.04;
  reserve('hitch rail '+x,x,z,w*.5,.11,y,railY+.1);
  for(const dx of [-w/2+.15,w/2-.15]){
   const bottom=ground(x+dx,z);timber(x+dx,(bottom+railY-.07)/2,z,.14,railY-.07-bottom,.14,0x746044);
   sceneAudit.bearing('rail feet',bottom,ground(x+dx,z));
  }
  timber(x,railY,z,w,.14,.14,0x806848);
 }
 const mobileMat=new T.MeshStandardMaterial({vertexColors:true,roughness:.82,envMapIntensity:.26});
 const mark=()=>batch.get('fittings')?.length||0;
 function extract(begin,pivot,root){
  const items=batch.get('fittings').splice(begin),geo=mergeBufferGeometries(items);
  geo.translate(-pivot[0],-pivot[1],-pivot[2]);const o=new T.Mesh(geo,mobileMat);o.receiveShadow=true;
  o.position.set(pivot[0]-root.position.x,pivot[1]-root.position.y,pivot[2]-root.position.z);
  root.add(o);return o;
 }
 // Each rig is seated from its four wheel bearings. Axles support the wagon
 // frame, cargo rests on the bed and the horse has individual hoof contacts.
 function rig(x,z,sign,kind){
  const size=kind===0?1:.89,base=ground(x,z),id='wagon '+kind;
  const root=new T.Group();root.position.set(x,base,z);scene.add(root);const begin=mark(),wheels=[],legs=[];
  const at=(u,y,v)=>[x+sign*u*size,base+y*size,z+sign*v*size];
  const box=(u,y,v,w,h,d,c)=>timber(...at(u,y,v),w*size,h*size,d*size,c);
  const link=(a,b,r,rr,c)=>rod('fittings',at(...a),at(...b),r*size,rr*size,c);
  const oval=(u,y,v,a,b,c,color,rz=0)=>{
   const g=new T.SphereGeometry(1,14,10);g.scale(a*size,b*size,c*size);g.rotateZ(sign*rz);g.translate(...at(u,y,v));make('fittings',g,color);
  };
  reserve(id,x+sign*1.42,z,3.10,.94*size,base,base+2.30);
  for(const u of [-.93,.94])for(const v of [-.78,.78]){
   const wm=mark(),[xx,,zz]=at(u,0,v),y0=ground(xx,zz),rad=.48*size;
   const tor=new T.TorusGeometry(rad-.038*size,.038*size,8,32);tor.translate(xx,y0+rad,zz);make('fittings',tor,0x3a3934);
   sceneAudit.bearing(id+' wheel',y0+rad-rad,ground(xx,zz));
   const hw=(y0-base)/size+.48;
   for(let n=0;n<9;n++){const a=n*2*Math.PI/9;link([u,hw,v],[u+.44*Math.cos(a),hw+.44*Math.sin(a),v],.019,.017,0x8a6742)}
   link([u,hw,v-.08],[u,hw,v+.08],.09,.09,0x5e5547);wheels.push(extract(wm,[xx,y0+rad,zz],root));
  }
  const bed=.80;box(0,bed,0,2.85,.15,1.35,0x756045);
  for(const v of [-.655,.655])for(let n=0;n<3;n++)box(0,bed+.145+n*.141,v,2.85,.135,.065,kind?0x6d7773:0x8f6a43);
  for(const u of [-1.408,1.408])box(u,bed+.285,0,.055,.43,1.23,0x876745);
  for(const v of [-.525,.525])for(const u of [-.93,.94])box(u,.59,v,.15,.27,.12,0x514a3b);
  for(const u of [-.93,.94])link([u,.48,-.78],[u,.48,.78],.055,.055,0x4d483c);

  if(kind===0){
   for(const u of [-.86,-.15]){box(u,1.16,0,.67,.57,1.08,0x9b8056);for(const t of [-.23,.23])box(u+t,1.16,0,.035,.58,1.09,0x595348)}
  }else{
   for(const u of [-.82,.02]){oval(u,1.12,.02,.39,.245,.48,0xb6a17c);oval(u,1.54,.02,.32,.175,.39,0xb29a72)}
  }
  box(1.0,1.36,0,.52,.10,1.31,0x756346);
  // Driver bears on the seat; reins run forward outside the shafts.
  oval(1.03,1.66,0,.165,.255,.19,kind?0x475c65:0x5e6454);
  oval(1.07,1.98,0,.13,.14,.12,0xa98458);
  box(1.06,2.10,0,.35,.035,.30,0x544c40);box(1.06,2.162,0,.21,.09,.20,0x675842);
  for(const v of [-.15,.15]){
   link([1.10,1.46,v],[1.39,1.36,v],.075,.058,0x4c504b);link([1.39,1.36,v],[1.44,1.06,v],.060,.048,0x4c504b);
   link([1.07,1.80,v],[1.32,1.66,v],.062,.045,0x5b6156);
  }
  // The horse has its own meter ruler. A lighter wagon still takes a full-size draft horse.
  const hx=x+sign*(1.4*size+1.64),hy=ground(hx,z);
  const hp=(u,y,v)=>[hx+sign*u,hy+y,z+sign*v];
  const horseOval=(u,y,v,rx,ry,rz,col,tilt=0)=>{
   const g=new T.SphereGeometry(1,16,12);g.scale(rx,ry,rz);g.rotateZ(tilt*sign);g.translate(...hp(u,y,v));make('fittings',g,col);return g;
  };
  const limb=(a,b,r,rr,col)=>rod('fittings',hp(...a),hp(...b),r,rr,col);
  const coat=kind?0x665545:0x8a6041,mane=0x42372e;
  horseOval(-.08,1.24,0,.87,.405,.36,coat);
  horseOval(-.52,1.23,0,.46,.43,.35,coat);
  const shoulder=horseOval(.36,1.30,0,.385,.45,.368,coat);
  shoulder.computeBoundingBox();
  const withers=shoulder.boundingBox.max.y-hy;
  if(Math.abs(withers-1.75)>.005)throw Error('Draft horse shoulder height');
  horseOval(.57,1.65,0,.244,.51,.222,coat,-.47);horseOval(.49,1.81,0,.12,.31,.14,mane,-.46);
  horseOval(.83,1.99,0,.337,.169,.165,coat,-.21);horseOval(1.08,1.91,0,.15,.107,.15,mane);
  for(const v of [-.09,.09]){
   horseOval(.71,2.175,v,.05,.126,.048,coat,.15);horseOval(.90,2.026,1.59*v,.026,.027,.017,0x2a2821);
  }
  for(const [u,v,step] of [[-.58,-.225,-.16],[-.55,.225,.12],[.38,-.23,.15],[.42,.23,-.09]]){
   const lm=mark(),[xx,,zz]=hp(u+step,0,v),floor=ground(xx,zz)-hy;
   limb([u,1.15,v],[u+step*.45,.60,v],.129,.079,coat);
   limb([u+step*.45,.60,v],[u+step,floor+.13,v],.081,.054,coat);
   horseOval(u+step,floor+.185,v,.090,.124,.080,kind?0xb1a38c:0x77644d);
   timber(xx,hy+floor+.068,zz,.178,.136,.138,0x493e36);sceneAudit.bearing(id+' hoof',hy+floor,ground(xx,zz));legs.push(extract(lm,hp(u,1.15,v),root));
  }
  limb([-.77,1.44,0],[-1.01,.68,.04],.109,.066,mane);
  for(const v of [-1,1]){
   rod('fittings',at(.90,.69,v*.53),hp(.35,1.00,v*.45),.043,.038,0x806342);
   limb([.27,1.65,v*.30],[.46,1.02,v*.33],.044,.044,0x504131);
   rod('fittings',at(1.32,1.66,v*.15),hp(-.42,1.51,v*.42),.012,.012,0x504432);
   limb([-.42,1.51,v*.42],[1.03,1.93,v*.15],.012,.012,0x504432);
  }
  extract(begin,[x,base,z],root);actors.wagons.push({root,wheels,legs,sign,radius:.48*size});
 }
 rig(-11.8,streetZ-2.48,1,0);rig(-4.0,streetZ+2.48,-1,1);

 function walker(x,z,h,direction){
  const base=ground(x,z),s=h/1.76,root=new T.Group();root.position.set(x,base,z);scene.add(root);const begin=mark(),legs=[];
  reserve('crossing agent '+x,x,z,.28,.21,base,base+h);
  const gbox=(dx,y,dz,w,hh,d,c)=>timber(x+s*dx,base+s*y,z+s*dz,w*s,hh*s,d*s,c);
  const ball=(y,a,b,c,col)=>{const g=new T.SphereGeometry(1,14,9);g.scale(a*s,b*s,c*s);g.translate(x,base+y*s,z);make('fittings',g,col)};
  for(const sign of [-1,1]){const lm=mark(),xx=x+sign*.105*s,zz=z+sign*direction*.14*s,y0=ground(xx,zz);
   timber(xx,y0+.06*s,zz,.14*s,.12*s,.22*s,0x484036);rod('fittings',[xx,y0+.12*s,zz],[xx,base+.84*s,z],.062*s,.084*s,0x454746);sceneAudit.bearing('boot',y0,ground(xx,zz));legs.push(extract(lm,[xx,base+.84*s,z],root));}
  ball(1.05,.203,.32,.146,0x40545b);ball(1.48,.145,.157,.125,0xac8952);
  for(const sign of [-1,1])rod('fittings',[x+sign*.189*s,base+1.27*s,z],[x+sign*.234*s,base+.88*s,z-sign*.09*s],.071*s,.053*s,0x5c665f);
  gbox(0,1.64,0,.35,.035,.31,0x5c4935);gbox(0,1.708,0,.23,.105,.22,0x6c5640);
  extract(begin,[x,base,z],root);actors.walkers.push({root,legs});
 }
 walker(-1.42,streetZ-1.05,1.71,1);walker(-2.15,streetZ-.17,1.79,-1);
 flush('fittings',new T.MeshStandardMaterial({vertexColors:true,roughness:.84,envMapIntensity:.26}));
}

function addStreet(){
 for(const s of shops){
  const {x,z,w,d,h}=s,y=ground(x,z),front=z+d/2;
  let fixtureId=null;
  const part=(dx,dy,dz,width,height,depth,color,tilt=0)=>{
   const g=new T.BoxGeometry(width,height,depth);g.rotateX(tilt);g.translate(x+dx,y+dy,z+dz);if(fixtureId){g.computeBoundingBox();fixtures.solid(fixtureId+'/'+fixtures.parts.length,fixtureId,g.boundingBox.min.toArray(),g.boundingBox.max.toArray());}append('street',g,color);
  };
  const facing=(dx,dy,depthOffset,width,height,depth,color)=>part(dx,dy,d/2+depthOffset,width,height,depth,color);
  part(0,.16,0,w+.18,.32,d+.18,0x797568);part(0,h/2+.27,0,w,h,d,s.tone);
  const pitch=.29;
  for(const dir of [-1,1])part(0,h+.49,dir*d*.25,w+.28,.13,d*.53,s.roof,pitch*dir);
  facing(0,h+s.parapet*.40,.02,w+.10,s.parapet+.10,.22,s.tone);
  facing(0,h+s.parapet*.89+.02,.04,w+.34,.13,.31,0x686b65);
  facing(0,h+s.parapet*.65,.15,w-.25,.07,.11,0xc4beb1);
  for(const xx of [-w*.46,w*.46])facing(xx,h*.50+.23,.045,.15,h-.04,.13,0x8b8980);
  const door=-w*.12;fixtureId=s.id+'/door';
  facing(door,1.26,.055,.88,2.0,.08,0x414742);facing(door,1.22,.105,.70,1.82,.035,0x777b70);
  facing(door,1.57,.13,.48,.66,.045,0x464f4c);
  for(const dx of [-w*.35,w*.28]){
   for(const wy of h>4?[1.40,3.42]:[1.4]){fixtureId=s.id+'/window'+dx+'/'+wy;
    facing(dx,wy,.083,.75,.97,.065,0x414a48);facing(dx,wy,.13,.047,.95,.035,0xa8a79a);
    facing(dx,wy-.08,.13,.73,.047,.035,0xa8a79a);facing(dx,wy-.51,.12,.89,.07,.16,0xc4bda9);
   }
  }
  if(h>4){fixtureId=s.id+'/upper-window';facing(door,3.42,.09,.57,.86,.055,0x515853);facing(door,3.45,.13,.055,.84,.035,0xa6a397);}
  fixtureId=s.id+'/blank-sign';facing(0,2.49,.13,w*.57,.38,.09,0x747970);facing(0,2.49,.19,w*.52,.25,.04,0xb5b2a4);
  fixtureId=null;
  const deckTop=.32,depth=farCurb-front,step=depth/11,id=s.id;
  for(let i=0;i<11;i++)part(0,deckTop-.045,d/2+(i+.5)*step,w+.17,.09,step-.006,i%3?0x947e63:0x9f896c);
  for(const xx of [-w*.43,0,w*.43])part(xx,.115,d/2+depth/2,.12,.23,depth,0x76644f);
  const pitchAw=.095,rd=depth+.10,rz=front+.10+rd/2,roofY=y+2.76,postZ=farCurb-.17;
  const low=roofY-(postZ+.065-rz)*Math.tan(pitchAw)-.055/Math.cos(pitchAw);
  part(0,roofY-y,rz-z,w+.18,.11,rd,s.id==='assay-office'?0x9b8d72:s.roof,pitchAw);
  part(0,low-y-.075,postZ-z,w+.12,.15,.13,0x786d59);
  for(const xx of [-w*.43,w*.43]){
   fixtureId=s.id+'/post'+xx;const foot=y+deckTop,head=low-.15;
   part(xx,(head+foot)/2-y,postZ-z,.115,head-foot,.115,0x817560);
   fixtures.bearing(id+' canopy post',foot,y+deckTop);
  }
  fixtureId=null;reserve(id,x,(z-d/2+farCurb)/2,w/2+.12,(farCurb-z+d/2)/2,y,y+h+1.45);
  for(const Z of [-d*.24,d*.26])part(w/2+.03,1.41,Z,.06,.81,.58,0x5e6660);
  part(w*.28,h+.70,-d*.19,.42,1.36,.45,0x7b7770);part(w*.28,h+1.38,-d*.19,.55,.12,.57,0x656660);
 }
 flush('street',new T.MeshStandardMaterial({vertexColors:true,roughness:.89,envMapIntensity:.19}));
}
const signals=[];
function addSignals(){
 const marks=[
  ['work',[-.12,1.30,foundryZ-.10],14,14,'#ffcf05'],
  ['agent',[-6.314,2.19,foundryZ+3.43],12,12,'#12dcce']
 ];
 for(const [kind,pos,w,h,color] of marks){
  const c=document.createElement('canvas');c.width=96;c.height=72;const ctx=c.getContext('2d');
  {
   ctx.fillStyle='#383d35';ctx.beginPath();ctx.ellipse(48,36,32,29,0,0,Math.PI*2);ctx.fill();
   ctx.fillStyle=color;ctx.beginPath();ctx.ellipse(48,36,kind==='agent'?22:19,kind==='agent'?11:19,0,0,Math.PI*2);ctx.fill();
   ctx.fillStyle='#fff6d7';ctx.beginPath();ctx.arc(43,31,3.6,0,6.283);ctx.fill();
  }
  const map=new T.CanvasTexture(c);map.minFilter=T.LinearFilter;
  const m=new T.ShaderMaterial({uniforms:{stamp:{value:map},sizePx:{value:new T.Vector2(w,h)},viewport:{value:new T.Vector2(innerWidth,innerHeight)}},transparent:true,depthWrite:false,depthTest:false,
    vertexShader:'uniform vec2 sizePx,viewport;varying vec2 st;void main(){st=uv;vec4 pivot=projectionMatrix*modelViewMatrix*vec4(0.,0.,0.,1.);pivot.xy+=position.xy*sizePx*2./viewport*pivot.w;gl_Position=pivot;}',
    fragmentShader:'uniform sampler2D stamp;varying vec2 st;void main(){vec4 c=texture2D(stamp,st);if(c.a<.08)discard;gl_FragColor=c;}'});
  const o=mesh(new T.PlaneGeometry(1,1),m,false,false);o.position.set(...pos);o.name='Signal · '+kind;o.frustumCulled=false;o.renderOrder=5;signals.push(o);
 }
}
main().catch(e=>{state.textContent='Scene could not start: '+e.message;console.error(e)});
