import * as T from 'three';
import {makeTraffic} from './town-motion.mjs';
import {addForestStands} from './forest-stands.mjs';
import {dressMeadow} from './meadow.mjs';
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
renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.25));renderer.outputEncoding=T.sRGBEncoding;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=.88;
renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=true;
const start=new T.Vector3(-4.5,.82,5.55),focus=start.clone();
const scene=new T.Scene(),camera=new T.PerspectiveCamera(30,1,.3,240);
const elevation=50*Math.PI/180,azimuth=32*Math.PI/180;
const forward=new T.Vector3(Math.sin(azimuth),0,Math.cos(azimuth));
const right=new T.Vector3(Math.cos(azimuth),0,-Math.sin(azimuth));
const view=forward.clone().multiplyScalar(Math.cos(elevation));view.y=Math.sin(elevation);
let cameraDistance=50;
scene.background=new T.Color(0xa9b8ac);scene.fog=new T.Fog(0x94a7a4,85,163);
function cameraUpdate(){camera.position.copy(focus).addScaledVector(view,cameraDistance);camera.lookAt(focus);camera.updateMatrixWorld();}
function resize(){const w=innerWidth,h=innerHeight;renderer.setSize(w,h,false);
 camera.aspect=w/h;cameraDistance=Math.max(66,74/camera.aspect);scene.fog.near=cameraDistance+19;scene.fog.far=cameraDistance+97;camera.updateProjectionMatrix();cameraUpdate()}
addEventListener('resize',resize);resize();
scene.add(new T.HemisphereLight(0xdce8ef,0x87775c,.81));
const sun=new T.DirectionalLight(0xffdb9c,2.24);sun.position.set(-22,25,8);sun.castShadow=true;
Object.assign(sun.shadow.camera,{left:-35,right:35,top:35,bottom:-35,near:.25,far:95});sun.shadow.mapSize.set(2048,2048);sun.shadow.normalBias=.023;sun.shadow.bias=-.00023;sun.shadow.radius=3;scene.add(sun);
// A low-frequency outdoor reflection field supplies diffuse sky and metal reflections.
const skyData=new Uint8Array(256*128*4);
for(let j=0;j<128;j++)for(let i=0;i<256;i++){
 const y=j/127,t=i/255,glow=Math.exp(-((t-.73)**2/.008+(y-.66)**2/.035));
 const c=y>.5?[154+80*(1-y)+42*glow,178+45*(1-y)+26*glow,189+38*(1-y)+9*glow]:[101+40*y,107+37*y,83+41*y];
 skyData.set([...c,255],(j*256+i)*4);
}
const sky=new T.DataTexture(skyData,256,128);sky.mapping=T.EquirectangularReflectionMapping;sky.encoding=T.sRGBEncoding;sky.needsUpdate=true;
const pm=new T.PMREMGenerator(renderer),env=pm.fromEquirectangular(sky);scene.environment=env.texture;sky.dispose();pm.dispose();
const tex=async(name,color=false)=>{const t=await new T.TextureLoader().loadAsync('data:image/png;base64,'+payload[name]);t.flipY=false;t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());if(color)t.encoding=T.sRGBEncoding;return t};
function mesh(g,m,cast=true,receive=true){const o=new T.Mesh(g,m);o.castShadow=cast;o.receiveShadow=receive;scene.add(o);return o}
let foundryObject,traffic;const actors={wagons:[],walkers:[]},network=JSON.parse(new TextDecoder().decode(bytes('routes.json'))),waterY=network.waterLevel;const clock={value:0},treeCrowns=[];
let telegrams=[];
async function main(){
 const [landTex,hydro,ao,flowTex,model]=await Promise.all([tex('ground.png',true),tex('water-fields.png'),tex('ground-ao.png'),tex('flow.png'),new Promise((resolve,reject)=>new GLTFLoader().parse(bytes('foundry.glb').buffer,'',resolve,reject))]);
 const landGeo=new T.PlaneGeometry(worldSize,worldSize,resolution,resolution);landGeo.rotateX(-Math.PI/2);
 const v=landGeo.attributes.position,uv=landGeo.attributes.uv;
 for(let i=0;i<v.count;i++){const x=v.getX(i),z=v.getZ(i);v.setY(i,sampleGrid(x,z));uv.setXY(i,x/worldSize+.5,z/worldSize+.5)}
 landGeo.computeVertexNormals();landGeo.setAttribute('uv2',uv.clone());
 const land=mesh(landGeo,new T.MeshStandardMaterial({map:landTex,envMapIntensity:.17,roughness:.96,metalness:0,aoMap:ao,aoMapIntensity:1.30,bumpMap:landTex,bumpScale:.034}),true,true);
 land.name='Mill Creek terrain and forest slopes';
 const modelScene=model.scene;modelScene.position.set(-4.5,ground(-4.5,foundryZ),foundryZ);modelScene.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;o.material.envMapIntensity=.53;}});scene.add(modelScene);foundryObject=modelScene;
 addHinterland(land.material);
 const waterGeo=new T.PlaneGeometry(worldSize,worldSize);waterGeo.rotateX(-Math.PI/2);
 const wmat=new T.ShaderMaterial({transparent:true,depthWrite:false,fog:true,uniforms:{...T.UniformsUtils.clone(T.UniformsLib.fog),sunDirection:{value:sun.position.clone().sub(sun.target.position).normalize()},waterY:{value:waterY},fields:{value:hydro},flowTex:{value:flowTex},time:clock},vertexShader:`
 varying vec2 vXZ;
 #include <fog_pars_vertex>
 void main(){vXZ=position.xz;vec4 mvPosition=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mvPosition;
 #include <fog_vertex>
 }
 `,fragmentShader:`
 
 #include <fog_pars_fragment>
 varying vec2 vXZ;uniform sampler2D fields;uniform sampler2D flowTex;uniform vec3 sunDirection;uniform float time;uniform float waterY;
 float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
 void main(){vec4 f=texture2D(fields,vXZ/88.+.5);float sd=(f.r-.5)*3.6;if(sd<.002)discard;
 vec2 p=vXZ;vec3 fd=texture2D(flowTex,p/88.+.5).rgb;vec2 tangent=normalize(fd.rg*2.-1.);
 float sway=noise(p*.77+vec2(time*.045,0.));float det=noise(p*3.+vec2(0.,time*.077));
 vec2 normal=vec2(-tangent.y,tangent.x),adv=p-time*.085*tangent;
 float bars=.42*noise(adv*5.)+.32*noise((adv+.15*tangent)*5.)+.26*noise((adv-.15*tangent)*5.);
 float wind=sin(dot(adv,vec2(7.,-13.))+2.8*sway+1.9*noise(adv*1.8));
 float shortWave=sin(dot(adv,vec2(19.,9.))+noise(adv*2.6)*5.);
 vec2 slope=.23*normal*wind+.18*vec2(.74,.67)*shortWave+.22*(vec2(det,sway)-.5);
 slope+=.13*normalize(sunDirection.xz)*sin(dot(p,vec2(9.,-6.))+det*3.+time*.58);
 vec3 waveNormal=normalize(vec3(slope.x,1.,slope.y));
 vec3 v=normalize(cameraPosition-vec3(p.x,waterY,p.y)),halfLight=normalize(v+sunDirection);
 float spec=max(0.,dot(waveNormal,halfLight));
 float daylight=pow(spec,132.);
 float broken=smoothstep(.54,.81,det)*smoothstep(.39,.70,sway);
 float glint=daylight*broken*.34;
 vec3 deep=vec3(.013,.072,.119),shallow=vec3(.100,.252,.240);
 float physicalDepth=f.g*1.3;vec3 c=mix(shallow,deep,smoothstep(.03,.91,physicalDepth));c=mix(c,vec3(.20,.29,.23),f.b*.51);
 float rippleTone=(.7*bars+.3*wind-.35)*(.25+.75*f.g);
 c+=vec3(.018,.043,.051)*(sway-.5)+vec3(.005,.011,.014)*rippleTone+vec3(.26,.25,.18)*glint;
 vec3 reflectedNormal=normalize(vec3(normal.x*.052*(bars-.5),1.,normal.y*.052*(bars-.5)));
 float fresnel=.045+.82*pow(1.-clamp(dot(reflectedNormal,v),0.,1.),3.);
 vec3 reflected=reflect(-v,reflectedNormal);vec3 skyColor=mix(vec3(.69,.72,.63),vec3(.19,.39,.54),smoothstep(.04,.92,reflected.y));
 c=mix(c,skyColor,fresnel);float edge=clamp(fwidth(sd),.009,.065);
 float foam=(1.-smoothstep(.025-edge*.5,.025+edge*.5,sd))*step(.34,noise(p*5.+time*.025));
 c=mix(c,vec3(.79,.83,.70),foam*.83);
 gl_FragColor=vec4(c,mix(clamp(.18+physicalDepth*.81-.08*f.b,.15,.96),.94,foam));
 #include <tonemapping_fragment>
 #include <encodings_fragment>
 #include <fog_fragment>
 }`});const water=mesh(waterGeo,wmat,false,false);water.position.y=waterY;water.renderOrder=1;
 addStreet();addStreetLife();addGrass();addPlants();addWoodlands();const forest=addForestStands({T,scene,ground,treeCrowns,obstacles});addRocks();addSmoke();addSignals();
 traffic=makeTraffic({T,scene,actors,network,ground});
 const buildButton=document.querySelector('#start-effort');
 buildButton.onclick=()=>{const ok=traffic.start({id:'review-build',buildingId:'survey-middle',state:'active'});
  if(ok){buildButton.disabled=true;buildButton.textContent='Crew dispatched'}};
 dressMeadow({land,grass:scene.getObjectByName('Static grass blades'),trees:treeCrowns,worldSize,ground,scene});
 const graded=new Set();scene.traverse(obj=>{
  for(const mat of [obj.material].flat()){
   if(!mat||graded.has(mat)||(!mat.isMeshStandardMaterial&&!mat.isMeshLambertMaterial&&obj!==water))continue;
   graded.add(mat);const apply=mat.onBeforeCompile;
   mat.onBeforeCompile=function(shader,...args){
    apply.call(this,shader,...args);
    shader.fragmentShader=shader.fragmentShader.replace('#include <encodings_fragment>',`#include <encodings_fragment>
    float greenWeight=smoothstep(.012,.14,gl_FragColor.g-max(gl_FragColor.r*.91,gl_FragColor.b));
    gl_FragColor.rgb+=greenWeight*vec3(-.023,.001,.019);
    float townLuma=dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));
    gl_FragColor.rgb=clamp((mix(vec3(townLuma),gl_FragColor.rgb,1.07)-.47)*1.085+.47,0.,1.);`);
   };
   mat.customProgramCacheKey=()=>apply.toString()+'town-grade-1';
  }
 });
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
function addGrass(){
 const p=[],col=[];
 function vertex(x,y,z,c,w){p.push(x,y,z);col.push(c.r,c.g,c.b)}
 for(let i=0;i<92000;i++){
  const x=49*rand()-28,z=43*rand()-23,d=ground(x,z,1),road=ground(x,z,2),lot=ground(x,z,3);
  if(d>=-.03||lot<.03)continue;
  const boundary=clamp(Math.min(x+28,21-x,z+23,20-z)/4.3);
  const edge=clamp((d*-1-.15-ground(x,z,4)*.66)/.80)*clamp(lot/1.4)*boundary;
  const fringe=clamp((road+.05)/1.65);
  const cluster=.5+.24*Math.sin(x*2.3+Math.sin(z*1.2))+.22*Math.sin(z*2.9+x*.7);
  if(rand()>(.012+.988*fringe*fringe*(3-2*fringe))*edge*(cluster*.63+.21))continue;
  const y=ground(x,z)-.012,height=(.08+rand()*.18)*(.56+cluster*.54)*(.44+.56*fringe),hue=rand();
  const leaf=new T.Color().setHSL(.162+rand()*.05,.24+rand()*.16,.32+rand()*.14).convertSRGBToLinear();
  const tip=new T.Color().setHSL(hue>.79?.12:.17,.32+rand()*.13,.39+rand()*.17).convertSRGBToLinear();
  for(let b=0;b<4;b++){
   const a=rand()*Math.PI*2,r=.018+rand()*.022,dx=Math.cos(a),dz=Math.sin(a),h=height*(.72+rand()*.48),lean=.025+rand()*.07;
   vertex(x-dz*r,y,z+dx*r,leaf,0);vertex(x+dz*r,y,z-dx*r,leaf,0);vertex(x+dx*lean,y+h,z+dz*lean,tip,h);
  }
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(p,3));g.setAttribute('color',new T.Float32BufferAttribute(col,3));g.computeVertexNormals();
 const normals=g.attributes.normal;for(let i=0;i<normals.count;i++)normals.setXYZ(i,.04,.996,.08);
 const mat=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
 const grass=mesh(g,mat,false,true);grass.name='Static grass blades';
}
const batch=new Map();
function append(name,g,color){if(g.index)g=g.toNonIndexed();const c=new T.Color(color).convertSRGBToLinear(),a=new Float32Array(g.attributes.position.count*3);
 for(let i=0;i<a.length;i+=3){a[i]=c.r;a[i+1]=c.g;a[i+2]=c.b}
 g.setAttribute('color',new T.BufferAttribute(a,3));if(!batch.has(name))batch.set(name,[]);batch.get(name).push(g);
}
function rod(name,from,to,r1,r2,color){
 const A=new T.Vector3(...from),B=new T.Vector3(...to),delta=B.clone().sub(A);const g=new T.CylinderGeometry(r2,r1,delta.length(),7);
 g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize()));g.translate(...A.add(B).multiplyScalar(.5).toArray());append(name,g,color);
}
function flush(name,mat){if(!batch.get(name)?.length)return;mesh(mergeBufferGeometries(batch.get(name)),mat);batch.delete(name)}
function pineTexture(){
 const c=document.createElement('canvas');c.width=128;c.height=192;const ctx=c.getContext('2d');
 function twig(x1,y1,x2,y2,w,color){ctx.strokeStyle=color;ctx.lineWidth=w;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke()}
 twig(64,191,64,7,3,'#535e39');
 for(let i=0;i<100;i++){const y=10+rand()*171,s=rand()>.5?1:-1,width=(.18+.82*Math.sin(y/192*Math.PI*.79))*57;
  const xx=64+s*width*(.58+rand()*.42),yy=y-13-rand()*19;
  twig(64,y,xx,yy,1.7,'#577553');for(let j=0;j<14;j++){const t=j/14,x=mix(64,xx,t),Y=mix(y,yy,t);twig(x,Y,x+s*(4+6*rand()),Y-(5+rand()*13),1.25,rand()>.48?'#88a978':'#497756')}}
 const t=new T.CanvasTexture(c);t.encoding=T.sRGBEncoding;return t;
}
function addPlants(){
 const fronds=[],fc=[],fu=[],pines=[];
 const groups=[[-20,-10,6],[8,-14,6],[14,-8,4],[-21,7,5],[19,8,4],[-5,-17,7],[-13,-23,8],[-28,-11,9],[22,-18,6]];
 for(const [cx,cz,count] of groups)for(let i=0;i<count;i++){
  const x=cx+(rand()-.5)*5.9,z=cz+(rand()-.5)*5.9,y=ground(x,z);
  if(ground(x,z,1)>-.45||ground(x,z,3)<1||pines.some(p=>Math.hypot(p[0]-x,p[1]-z)<1.1))continue;
  const H=3.5+rand()*2.45,r=H*.217;if(ground(x,z,2)<1||!reserve('pine-'+i+'-'+x,x,z,r,r,y,y+H,true))continue;
  sceneAudit.bearing('pine-root',y,ground(x,z));pines.push([x,z]);treeCrowns.push([x,z,r]);
  rod('timber',[x,y,z],[x+.07,y+H,z],H*.030,.025,0x67533c);
  const rings=11,phase=rand()*6;
  for(let j=0;j<rings;j++){
   const t=j/rings,cy=y+H*(.27+.70*t),R=r*(1-t*.88)*(.84+.21*rand()),n=9-Math.floor(t*4);
   for(let k=0;k<n;k++){const a=phase+k/n*6.283+j*1.64+(rand()-.5)*.38,dx=Math.cos(a),dz=Math.sin(a),length=R*(.83+.24*rand()),wide=length*.38;
    const pts=[[x-dz*wide*.12,cy+.10,z+dx*wide*.12],[x+dz*wide*.12,cy+.10,z-dx*wide*.12],
     [x+dx*length+dz*wide,cy-length*.35,z+dz*length-dx*wide],[x+dx*length-dz*wide,cy-length*.35,z+dz*length+dx*wide],
     [x+dx*length*.53,cy-length*.04+.09,z+dz*length*.53]];
    const uv=[[0,0],[1,0],[1,1],[0,1],[.5,.53]],c=new T.Color().setScalar(.65+.29*rand()+.12*t);
    for(const i of [0,1,4,1,2,4,2,3,4,3,0,4]){fronds.push(...pts[i]);fc.push(c.r,c.g,c.b);fu.push(...uv[i]);}
   }
  }
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(fronds,3));g.setAttribute('color',new T.Float32BufferAttribute(fc,3));g.setAttribute('uv',new T.Float32BufferAttribute(fu,2));g.computeVertexNormals();
 mesh(g,new T.MeshLambertMaterial({map:pineTexture(),vertexColors:true,alphaTest:.24,side:T.DoubleSide}));
 // Reed stems root on the stream bed. Understory is generated with leaf cards below.
 for(let i=0;i<6300;i++){
  const x=rand()*28-14,z=rand()*28+1.8,d=ground(x,z,1);
  if(d<-.09||d>.15||ground(x,z,2)<.8)continue;
  const gx=(x-z+15.8)*32/3,gy=(x+z-15.8+30)*32/3;
  if(!(Math.hypot((gx+87)/1.3,gy-287)<29||(gx>32&&gx<72&&ground(x,z,4)>.48)))continue;
  if(!reserve('reeds-'+i,x,z,.24,.24,ground(x,z)-.12,ground(x,z)+.8,true))continue;
  for(let j=0;j<9;j++){const z0=z+(rand()-.5)*.23,x0=x+(rand()-.5)*.22,y=ground(x0,z0),h=.28+rand()*.40,off=(rand()-.5)*.20;
   rod('reeds',[x0,y,z0],[x0+off,y+h,z0+.04],.014,.006,rand()>.4?0x7d8350:0x626e3d);
   if(j%3===0)rod('reeds',[x0+off,y+h-.07,z0+.04],[x0+off+.006,y+h+.018,z0+.047],.025,.019,0x695137);}
 }
 flush('timber',new T.MeshStandardMaterial({vertexColors:true,roughness:.94}));flush('sage',new T.MeshLambertMaterial({vertexColors:true}));flush('reeds',new T.MeshStandardMaterial({vertexColors:true,roughness:.95}));
}
function stoneFinish(){
 const m=new T.MeshStandardMaterial({vertexColors:true,roughness:.9,envMapIntensity:.24});
 m.onBeforeCompile=sh=>{
 sh.vertexShader='varying vec3 lithic;\n'+sh.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nlithic=position;');
 sh.fragmentShader='varying vec3 lithic;float sv(vec3 p){return fract(sin(dot(p,vec3(52.3,69.1,113.2)))*19345.22);}float stone(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(sv(i),sv(i+vec3(1,0,0)),f.x),mix(sv(i+vec3(0,1,0)),sv(i+vec3(1,1,0)),f.x),f.y),mix(mix(sv(i+vec3(0,0,1)),sv(i+vec3(1,0,1)),f.x),mix(sv(i+vec3(0,1,1)),sv(i+vec3(1)),f.x),f.y),f.z);}\n'+sh.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\nfloat grit=stone(lithic*24.);float seam=sin(lithic.y*37.+lithic.x*3.+stone(lithic*5.)*2.);diffuseColor.rgb*=.73+.31*grit+.16*stone(lithic*4.)+.07*seam;float wetBand=1.-smoothstep(-.335,-.265,lithic.y);diffuseColor.rgb*=mix(vec3(1.),vec3(.42,.55,.57),wetBand);');};
 return m;
}
function addRocks(){
 let id=0;
 function add(x,z,r,h,color){
  const g=new T.SphereGeometry(1,24,16),v=g.attributes.position;
  for(let i=0;i<v.count;i++){
   const a=v.getX(i),b=v.getY(i),c=v.getZ(i),q=.90+.06*Math.sin(a*3+c*2)*Math.cos(b*4-a*.7);
   // Smoothly compressed crown and sole give the stones bedding planes.
   v.setXYZ(i,a*q,.83*Math.tanh(b*1.65)+.07*a,c*q);
  }
  g.scale(r,h,r*.64);g.rotateY(rand()*6);g.translate(x,0,z);g.computeVertexNormals();
  g.computeBoundingBox();const half=g.boundingBox.getCenter(new T.Vector3()).y;
  const bed=ground(x,z),wet=ground(x,z,1)>0;g.translate(0,bed-half,0);g.computeBoundingBox();const bb=g.boundingBox;
  if(!reserve('stone-'+id++,x,z,r,r,bb.min.y,bb.max.y,true))return;
  sceneAudit.bearing('embedded stone center '+id,(bb.min.y+bb.max.y)*.5,bed);
  append('rock',g,color);
  if(wet&&bb.min.y<waterY&&bb.max.y>waterY+.015){
   // Intersect the actual rounded stone with the horizontal water plane.
   const vp=g.attributes.position,idx=g.index,pos=[];
   for(let j=0;j<idx.count;j+=3){const crossings=[];
    for(let k=0;k<3;k++){const a=idx.getX(j+k),b=idx.getX(j+((k+1)%3)),ay=vp.getY(a),by=vp.getY(b);
     if((ay>waterY)===(by>waterY))continue;
     const t=(waterY-ay)/(by-ay);crossings.push([mix(vp.getX(a),vp.getX(b),t),mix(vp.getZ(a),vp.getZ(b),t)]);
    }
    if(crossings.length!==2)continue;
    const outside=([X,Z])=>{const l=Math.hypot(X-x,Z-z)||1;return [X+.032*(X-x)/l,Z+.032*(Z-z)/l]};
    const [a,b]=crossings,A=outside(a),B=outside(b);
    for(const [X,Z] of [a,b,B,a,B,A])pos.push(X,waterY+.009,Z);
   }
   if(pos.length){const ring=new T.BufferGeometry();ring.setAttribute('position',new T.Float32BufferAttribute(pos,3));ring.computeVertexNormals();append('stone-foam',ring,0xc6d7cb);}

  }
 }
 function fromG(gx,gy){return [(gx+gy)/64*3-15,(gy-gx)/64*3-15+15.8]}
 for(const [a,b,r] of [[-125,293,.49],[-118,295,.30],[-131,286,.34],[-179,324,.20],[-184,319,.12],[150,350,.39],[63,430,.26]]){
  const [x,z]=fromG(a,b);add(x,z,r,r*.34,0x827c6d);
 }
 for(let i=0;i<780;i++){const x=rand()*42-25,z=rand()*43-12,d=ground(x,z,1);if(ground(x,z,3)<.6||ground(x,z,2)<.48&&ground(x,z,7)<.4)continue;
  if(Math.abs(d)>.45&&rand()>.03)continue;const r=.036+rand()**3*.19;add(x,z,r,r*.47,rand()>.47?0x968a73:0x7c8073);}
 // Place partly submerged skerries on the shallow shelf, selected by bed depth.
 const initialRings=batch.get('stone-foam')?.length||0;let inWater=0;
 for(let j=0;j<13000&&inWater<14;j++){
  const x=-17+rand()*36,z=13+rand()*15,d=ground(x,z,1),depth=waterY-ground(x,z);
  if(d<.045||depth<.065||depth>.25||ground(x,z,2)<1.5)continue;
  add(x,z,.38+rand()*.29,(depth+.12)*1.7,0x7d8078);
  inWater=(batch.get('stone-foam')?.length||0)-initialRings;
 }
 flush('rock',stoneFinish());const foamMat=new T.MeshBasicMaterial({vertexColors:true,transparent:true,opacity:.83,depthWrite:false,side:T.DoubleSide});
 const foamParts=batch.get('stone-foam');if(foamParts?.length){const r=mesh(mergeBufferGeometries(foamParts),foamMat,false,false);r.renderOrder=2;batch.delete('stone-foam')}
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
function addHinterland(landMaterial){
 // Join the playable basin to a continuous outer landscape along its actual height.
 const positions=[],colors=[],steps=100,edge=worldSize/2;
 for(let side=0;side<4;side++){
  function edgePoint(t){return [[-edge+t*worldSize,-edge],[edge,-edge+t*worldSize],[edge-t*worldSize,edge],[-edge,edge-t*worldSize]][side]}
  function point(k,n){
   const [x,z]=edgePoint(k/steps),r=1+n*.065,X=x*r,Z=z*r;
   const spine=7+4*Math.sin(X*.067+Z*.042)+3*Math.cos(Z*.12-X*.05)+1.4*Math.sin(X*.29+Z*.22);
   const y=mix(ground(x,z),spine+Math.max(0,-Z*.09),clamp(n/6));
   return [X,y,Z];
  }
  for(let i=0;i<steps;i++)for(let n=0;n<25;n++){
   const q=[point(i,n),point(i+1,n),point(i+1,n+1),point(i,n+1)];
   for(const k of [0,1,2,0,2,3]){const [x,y,z]=q[k];positions.push(x,y,z);const c=new T.Color(0x536e56).lerp(new T.Color(0x868d87),clamp((y-5)/8)).convertSRGBToLinear();colors.push(c.r,c.g,c.b)}
  }
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setAttribute('color',new T.Float32BufferAttribute(colors,3));g.computeVertexNormals();
 g.deleteAttribute('normal');const smooth=mergeVertices(g,.001);smooth.computeVertexNormals();
 const v=smooth.attributes.position,uv=new Float32Array(v.count*2);
 for(let i=0;i<v.count;i++){const x=v.getX(i),z=v.getZ(i),scale=Math.max(Math.abs(x),Math.abs(z))/(worldSize/2);
  uv[2*i]=x/scale/worldSize+.5;uv[2*i+1]=z/scale/worldSize+.5;}
 smooth.setAttribute('uv',new T.BufferAttribute(uv,2));smooth.setAttribute('uv2',smooth.attributes.uv.clone());
 const mat=landMaterial.clone();mat.side=T.DoubleSide;mesh(smooth,mat,false,true).name='Distant mountain ridges';
}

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
function addWoodlands(){
 // Leaf clusters are small textured cards on forked limbs, with shaded cores.
 const paper=document.createElement('canvas');paper.width=paper.height=96;const ctx=paper.getContext('2d');
 for(let j=0;j<8;j++){
  const a=-2.35+j*.57,ex=43+Math.sin(a)*(22+rand()*21),ey=68-(.45+.55*Math.cos(a))*(34+rand()*30);
  ctx.strokeStyle='#82847b';ctx.lineWidth=1.1;ctx.beginPath();ctx.moveTo(42,82);ctx.quadraticCurveTo((42+ex)/2+3,(82+ey)/2-1,ex,ey);ctx.stroke();
  for(let i=0;i<29;i++){
   const t=.18+rand()*.82,xx=mix(42,ex,t)+(rand()-.5)*14,yy=mix(82,ey,t)+(rand()-.5)*10,tone=142+Math.floor(rand()*107);
   ctx.fillStyle='rgb('+tone+','+tone+','+tone+')';ctx.beginPath();ctx.ellipse(xx,yy,2.2+rand()*3.0,1.3+rand()*2.3,a+rand(),0,6.283);ctx.fill();
  }
 }
 const map=new T.CanvasTexture(paper);map.encoding=T.sRGBEncoding;
 const palette=[0x789349,0x8a9c58,0x66894e,0x84955a,0xab9b4a,0xb78542,0xb8814c];
 const centers=[[-14,-10,6,5],[-3,-14,9,6],[8,-9,7,5],[-23,-3,7,5],[13,6,5,4],
 [-16,10,4,4],[4,12,4,4],[-22,-15,10,7],[-31,-3,12,8],[16,-20,14,8],
 [-10,-27,15,10],[-25,-25,15,10],[23,-4,14,9],[27,12,16,10],[-34,15,13,10]];
 const foliage=[],touched=[];
 for(const [a,b,count,radius] of centers)for(let i=0;i<count;i++){
  const x=a+(rand()+rand()-1)*radius,z=b+(rand()+rand()-1)*radius,y=ground(x,z);
  if(ground(x,z,1)>-.46||ground(x,z,2)<1.2||ground(x,z,3)<1.4||touched.some(([u,v])=>Math.hypot(x-u,z-v)<1.06))continue;
  const screenForward=(x-start.x)*forward.x+(z-start.z)*forward.z;
  if(screenForward>8&&Math.abs((x-start.x)*right.x+(z-start.z)*right.z)<12)continue;
  touched.push([x,z]);
  const H=2.35+rand()*3.15,R=H*(.22+rand()*.14);
  const autumn=rand()<.14;let base=new T.Color(palette[autumn?4+Math.floor(rand()*3):Math.floor(rand()*4)]);
  if(!reserve('deciduous-'+x,x,z,1.33*R,1.33*R,y,y+H+R,true))continue;
  treeCrowns.push([x,z,R*1.18]);sceneAudit.bearing('tree root',y,ground(x,z));
  rod('woods',[x,y,z],[x+.14,y+H*.68,z+.05],H*.029,.048,0x655f4d);
  for(let q=0;q<8;q++){
   const angle=q*2.40+rand()*.7,spread=R*(q===7?.11:.27+.74*rand()),cx=x+spread*Math.cos(angle),cz=z+spread*Math.sin(angle),cy=y+H*(q===7?.94:.50+.35*rand());
   if(q%2===0)rod('woods',[x,y+H*.35,z],[cx,cy,cz],.065,.025,0x716954);
   const rr=R*(.55+rand()*.25);
   for(let j=0;j<24;j++){
    const ang=j*2.4+rand(),ey=rand()*1.8-.70,lat=Math.sqrt(Math.max(0,1-ey*ey)),nx=Math.cos(ang)*lat,nz=Math.sin(ang)*lat;
    const pg=new T.PlaneGeometry(rr*(.92+.30*rand()),rr*(.86+.35*rand()));
    pg.lookAt(new T.Vector3(nx,ey,nz));pg.translate(cx+nx*rr*.81,cy+ey*rr*.70,cz+nz*rr*.81);
    const ln=pg.attributes.normal,leafNormal=new T.Vector3(nx*.65,.72+ey*.31,nz*.65).normalize();
    for(let ni=0;ni<ln.count;ni++)ln.setXYZ(ni,leafNormal.x,leafNormal.y,leafNormal.z);
    append('leaves',pg,base.clone().multiplyScalar(.83+rand()*.28).getHex());
   }
  }
 }
 for(let i=0;i<140;i++){
  const c=touched[Math.floor(rand()*touched.length)];if(!c)continue;
  const x=c[0]+(rand()-.5)*4,z=c[1]+(rand()-.5)*4;
  if(ground(x,z,1)>-.45||ground(x,z,2)<.72||ground(x,z,3)<.9)continue;
  const r=.22+rand()*.47;if(!reserve('underbrush-'+i,x,z,r,r,ground(x,z),ground(x,z)+r*1.7,true))continue;const tone=rand()>.30?0x71814d:0x9a884e;
  const rootY=ground(x,z);sceneAudit.bearing('shrub root',rootY,ground(x,z));
  for(let j=0;j<12;j++){
   const a=j*2.4,dx=Math.cos(a),dz=Math.sin(a),top=rootY+r*(.5+rand()*.8);
   if(j%3===0)rod('woods',[x,rootY,z],[x+dx*r*.32,top,z+dz*r*.32],.021,.009,0x70664a);
   const g=new T.PlaneGeometry(r*(.8+rand()*.3),r*.88);
   g.lookAt(new T.Vector3(dx,.55,dz));g.translate(x+dx*r*.41,top,z+dz*r*.41);append('leaves',g,tone);
  }
 }
 flush('woods',new T.MeshStandardMaterial({vertexColors:true,roughness:.9,envMapIntensity:.18}));
 flush('leaves',new T.MeshLambertMaterial({map,vertexColors:true,alphaTest:.36,side:T.DoubleSide}));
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
