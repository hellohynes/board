import * as T from 'three';
import {createAlertClock} from './telegram-timing.mjs';

function canvasTexture(w,h,paint){
 const c=document.createElement('canvas');c.width=w;c.height=h;paint(c.getContext('2d'),w,h);
 const t=new T.CanvasTexture(c);t.encoding=T.sRGBEncoding;return t;
}
function foldedEnvelope(count){
 const body=new T.Group();
 const stock=canvasTexture(128,80,(c,w,h)=>{
  c.fillStyle='#f0dfb6';c.fillRect(0,0,w,h);
  for(let i=0;i<950;i++){const x=(i*67+i*i*7)%w,y=(i*17+i*i*11)%h;c.fillStyle=i%3?'rgba(103,65,31,.07)':'rgba(255,252,227,.20)';c.fillRect(x,y,1+i%4,1)}
 });
 const paper=(color)=>new T.MeshStandardMaterial({map:stock,color,roughness:.94,side:T.DoubleSide,transparent:true,depthTest:false,depthWrite:false,envMapIntensity:.28});
 const add=(geom,mat,order)=>{const mesh=new T.Mesh(geom,mat);mesh.renderOrder=order;body.add(mesh);return mesh};
 add(new T.BoxGeometry(1,.617,.058),paper(0xa98762),30);
 function flap(coords,color,order){
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(coords.flat(),3));
  g.setAttribute('uv',new T.Float32BufferAttribute(coords.flatMap(([x,y])=>[x+.5,y/.617+.5]),2));
  g.computeVertexNormals();add(g,paper(color),order);
 }
 flap([[-.50,.308,.029],[-.50,-.306,.030],[.038,-.025,.081]],0xd3b58c,31);
 flap([[.50,-.306,.030],[.50,.308,.029],[-.038,-.025,.081]],0xc2a27c,31);
 flap([[-.496,-.306,.039],[.496,-.306,.039],[0,.088,.102]],0xf8e7c9,32);
 flap([[-.50,.308,.045],[0,-.052,.119],[0,.308,.068]],0xffefd3,33);
 flap([[0,.308,.068],[0,-.052,.119],[.50,.308,.045]],0xf1daba,33);
 // Exposed thickness of the closing flap makes the crease legible at 1×.
 for(const side of [-1,1]){
  const a=[side*.49,.303,.054],b=[0,-.059,.122],c=[0,-.082,.123],d=[side*.49,.285,.057];
  flap([a,b,c],0x917751,33.4);flap([a,c,d],0x917751,33.4);
 }
 const shape=new T.Shape(),r=.173;
 for(let i=0;i<42;i++){const a=i*Math.PI/21,k=r*(1+.044*Math.sin(5*a+.6)+.032*Math.sin(8*a));const x=k*Math.cos(a),y=k*Math.sin(a);if(i)shape.lineTo(x,y);else shape.moveTo(x,y)}shape.closePath();
 const wax=new T.MeshStandardMaterial({color:0xe63c13,emissive:0xfa4b15,emissiveIntensity:.24,metalness:.05,roughness:.43,transparent:true,depthTest:false,depthWrite:false});
 // Preserve the wax pigment under warm direct light; retain the modeled bevel's
 // PBR lightness and highlights without letting the reserved hue bleach to cream.
 wax.fog=false;wax.onBeforeCompile=shader=>{
  shader.fragmentShader=shader.fragmentShader.replace('#include <tonemapping_fragment>',`#include <tonemapping_fragment>
  float waxLight=clamp(dot(gl_FragColor.rgb,vec3(.299,.587,.114)),0.,1.);
  gl_FragColor.rgb=vec3(.926,.0704,.0075)*(.56+.49*waxLight)+vec3(.025)*smoothstep(.68,1.,waxLight);`);
 };
 const seal=add(new T.ExtrudeGeometry(shape,{depth:.028,bevelEnabled:true,bevelThickness:.012,bevelSize:.009,bevelSegments:3}),wax,34);
 seal.position.set(.025,-.057,.122);
 const rim=add(new T.TorusGeometry(.143,.008,6,36),wax,35);rim.position.copy(seal.position);rim.position.z+=.041;
 const numeral=add(new T.PlaneGeometry(.264,.264),new T.MeshBasicMaterial({transparent:true,toneMapped:false,depthTest:false,depthWrite:false}),36);
 numeral.name='Pending question count';numeral.position.copy(rim.position);numeral.position.z+=.012;
 function setCount(n){
  numeral.material.map?.dispose();numeral.visible=n>1;
  numeral.material.map=n>1?canvasTexture(128,128,c=>{c.fillStyle='#fff7dc';c.textAlign='center';c.textBaseline='middle';c.font='bold '+(n<10?107:n<100?83:57)+'px Georgia';c.fillText(String(n),64,69,119)}):null;
  numeral.material.needsUpdate=true;
 }
 setCount(count);
 const glowMap=canvasTexture(96,96,(c,w,h)=>{const g=c.createRadialGradient(48,48,3,48,48,47);g.addColorStop(0,'rgba(255,207,153,.72)');g.addColorStop(.45,'rgba(255,165,100,.27)');g.addColorStop(1,'rgba(255,142,83,0)');c.fillStyle=g;c.fillRect(0,0,w,h)});
 const glow=new T.Sprite(new T.SpriteMaterial({map:glowMap,transparent:true,depthTest:false,depthWrite:false,opacity:.51,toneMapped:false}));glow.scale.set(1.72,1.36,1);glow.renderOrder=29;body.add(glow);
 return {body,glow,wax,setCount};
}

export function createTelegram({scene,camera,effort,shop,grade}){
 let count=effort.questions.length;
 const {body,glow,wax,setCount}=foldedEnvelope(count);body.name='Telegram · '+effort.id;scene.add(body);
 const button=document.createElement('button');button.type='button';button.className='telegram-target';button.dataset.effortId=effort.id;
 const buttonLabel=()=>button.setAttribute('aria-label',effort.title+' — open '+count+' pending '+(count===1?'question':'questions'));buttonLabel();
 button.setAttribute('aria-haspopup','dialog');button.setAttribute('aria-controls','questions');document.body.append(button);
 const dialog=document.querySelector('#questions');
 const fillDialog=()=>{
  dialog.dataset.effortId=effort.id;dialog.querySelector('.office').textContent=effort.buildingName;
  dialog.querySelector('h1').textContent=effort.title;
  dialog.querySelector('h2').textContent=count===1?'Pending question':'Pending questions';
  dialog.querySelector('ol').replaceChildren(...effort.questions.map(text=>{const li=document.createElement('li');li.textContent=text;return li}));
 };
 const open=()=>{
  // The owning board can handle the request and cancel the standalone fallback.
  if(!button.dispatchEvent(new CustomEvent('open-effort-card',{bubbles:true,cancelable:true,detail:{effortId:effort.id}})))return;
  fillDialog();
  dialog.showModal();dialog.querySelector('button').focus({preventScroll:true});
 };
 button.addEventListener('click',open);
 const onClose=()=>{if(dialog.dataset.effortId===effort.id)button.focus({preventScroll:true})};dialog.addEventListener('close',onClose);
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 // Place the attachment on the visible roof slope, below the actual ridge.
 const pitch=shop.roofAttachment?.pitch??.29,zOffset=shop.roofAttachment?.z??shop.d*.14;
 const roofHeight=shop.roofAttachment?.height??(shop.h+.49+(shop.d*.25-zOffset)*Math.tan(pitch)+.065/Math.cos(pitch));
 const roofPoint=new T.Vector3(shop.x-.25,grade+roofHeight,shop.z+zOffset);
 const shadowMap=canvasTexture(96,64,(c,w,h)=>{
  c.scale(w,h);const g=c.createRadialGradient(.5,.5,.04,.5,.5,.49);
  g.addColorStop(0,'rgba(38,27,23,.88)');g.addColorStop(.5,'rgba(38,27,23,.46)');g.addColorStop(1,'rgba(38,27,23,0)');c.fillStyle=g;c.fillRect(0,0,1,1);
 });
 const shadow=new T.Mesh(new T.PlaneGeometry(1.36,.69),new T.MeshBasicMaterial({map:shadowMap,transparent:true,opacity:.37,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}));
 shadow.rotation.x=-Math.PI/2+pitch;shadow.position.copy(roofPoint);shadow.position.y+=.007;shadow.renderOrder=2;scene.add(shadow);
 // Signed distance keeps the stroke thin as the rounded-rectangle wave expands.
 function outline(opacity){
  const m=new T.ShaderMaterial({transparent:true,depthWrite:false,depthTest:false,fog:false,toneMapped:false,extensions:{derivatives:true},
   uniforms:{halfBox:{value:new T.Vector2()},radius:{value:5},alpha:{value:opacity},stroke:{value:1.6}},
   vertexShader:`varying vec2 point;void main(){point=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
   fragmentShader:`varying vec2 point;uniform vec2 halfBox;uniform float radius,alpha,stroke;
   void main(){vec2 q=abs(point)-halfBox+radius;float d=length(max(q,0.))+min(max(q.x,q.y),0.)-radius;
   float aa=max(.48,.5*fwidth(d));float cov=1.-smoothstep(.5*stroke-aa,.5*stroke+aa,abs(d));if(cov<.005)discard;
   gl_FragColor=vec4(0.98039,0.29412,0.08235,cov*alpha);}`});
  const line=new T.Mesh(new T.PlaneGeometry(128,112),m);line.renderOrder=28;line.frustumCulled=false;scene.add(line);return line;
 }
 const ring=outline(.96),waves=Array.from({length:3},()=>outline(.6));
 const timeline=createAlertClock(performance.now()/1000,reduced.matches);
 const onMotion=()=>timeline.reduce(reduced.matches,performance.now()/1000);reduced.addEventListener('change',onMotion);
 const localTilt=new T.Quaternion().setFromEuler(new T.Euler(-.075,-.145,.061));
 const v=new T.Vector3(),projectedAnchor=new T.Vector3(),width=56;
 const update=t=>{
  const w=innerWidth,h=innerHeight,anchor=projectedAnchor.copy(roofPoint).project(camera);
  const hover=button.matches(':hover,:focus-visible'),pose=timeline.tick(t),{hop,squash}=pose;
  const rest=(1-anchor.y)*h/2-23,sx=(anchor.x+1)*w/2,sy=rest-hop;
  const shown=anchor.z>-1&&anchor.z<1&&sx>0&&sx<w&&sy>0&&sy<h;
  body.visible=ring.visible=shown;button.hidden=!shown;
  for(let i=0;i<waves.length;i++)waves[i].visible=shown&&!reduced.matches&&pose.waves[i]>=0&&pose.waves[i]<1;
  if(!shown)return;
  body.position.set(anchor.x,1-2*sy/h,anchor.z).unproject(camera);
  const depth=-v.copy(body.position).applyMatrix4(camera.matrixWorldInverse).z;
  const unit=2*depth*Math.tan(camera.fov*Math.PI/360)/(h*camera.zoom);
  body.scale.set(width*unit*(1+.046*squash),width*unit*(1-.105*squash),width*unit);
  body.quaternion.copy(camera.quaternion).multiply(localTilt);
  ring.position.copy(body.position);ring.quaternion.copy(body.quaternion);ring.scale.setScalar(unit);
  ring.material.uniforms.halfBox.value.set(28*(1+.046*squash)+3.5,17.28*(1-.105*squash)+3.5);
  for(let i=0;i<waves.length;i++)if(waves[i].visible){
   const wave=waves[i],f=pose.waves[i],spread=20*(1-(1-f)**1.25);
   // Crests travel from the contact point, independently of the rebounding paper.
   wave.position.set(anchor.x,1-2*rest/h,anchor.z).unproject(camera);wave.quaternion.copy(body.quaternion);wave.scale.setScalar(unit);
   wave.material.uniforms.halfBox.value.set(31.5+spread,20.78+spread);
   wave.material.uniforms.radius.value=5+spread;wave.material.uniforms.alpha.value=.72*(1-f)**1.4;wave.material.uniforms.stroke.value=1.35;
  }
  shadow.material.opacity=.39-.16*hop/17;shadow.scale.setScalar(1+.16*hop/17);
  glow.material.opacity=hover?.94:.51;wax.emissiveIntensity=hover?.61:.24;
  button.style.transform='translate('+(sx-38)+'px,'+(rest-46)+'px)';
 };
 function setEffort(next){
  const previous=count;effort=next;count=next.questions.length;
  if(previous!==count)setCount(count);
  buttonLabel();
  if(dialog.open&&dialog.dataset.effortId===effort.id)fillDialog();
  if(count>previous)timeline.alert(performance.now()/1000);
 }
 function dispose(){
  dialog.removeEventListener('close',onClose);reduced.removeEventListener('change',onMotion);
  if(dialog.open&&dialog.dataset.effortId===effort.id)dialog.close();
  button.remove();const geometries=new Set(),materials=new Set(),maps=new Set();
  for(const root of [body,shadow,ring,...waves]){
   scene.remove(root);root.traverse(n=>{if(n.geometry&&!n.isSprite)geometries.add(n.geometry);if(n.material){materials.add(n.material);if(n.material.map)maps.add(n.material.map)}});
  }
  for(const item of [...geometries,...materials,...maps])item.dispose();
 }
 return {effortId:effort.id,buildingId:shop.id,body,button,ring,waves,shadow,update,reduced,width,timeline,setEffort,dispose};
}
