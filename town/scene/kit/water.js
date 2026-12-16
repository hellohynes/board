// The baseline water (scene/baseline/scene.mjs), unchanged except where its two textures are read:
// the baseline reads them at xz/88+.5 (its 88 m valley); here at xz/uvMap.xy+uvMap.zw, so the same shader
// covers any rectangle. Baseline values: uvMap = (88, 88, .5, .5).
// fields: r = .5 + d/3.6 (signed distance into the water, m), g = depth/1.3 m, b = ford. flow: rg = channel tangent.
import * as T from '../../vendor/three/three.module.js';

export function makeWater(kit, { hydro, flowTex, sun, clock, waterY, rect, fordStyle = 0 }) {
  const [x0, z0, w, h] = rect; // world rectangle the textures cover
  const waterGeo = new T.PlaneGeometry(w, h); waterGeo.rotateX(-Math.PI / 2); waterGeo.translate(x0 + w / 2, 0, z0 + h / 2);
  const wmat = new T.ShaderMaterial({ transparent: true, depthWrite: false, fog: true, uniforms: { ...T.UniformsUtils.clone(T.UniformsLib.fog), sunDirection: { value: sun.position.clone().sub(sun.target.position).normalize() }, waterY: { value: waterY }, fields: { value: hydro }, flowTex: { value: flowTex }, time: clock, uvMap: { value: new T.Vector4(w, h, -x0 / w, -z0 / h) }, fordStyle: { value: fordStyle } }, vertexShader: `
 varying vec2 vXZ;
 #include <fog_pars_vertex>
 void main(){vXZ=position.xz;vec4 mvPosition=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mvPosition;
 #include <fog_vertex>
 }
 `, fragmentShader: `

 #include <fog_pars_fragment>
 varying vec2 vXZ;uniform sampler2D fields;uniform sampler2D flowTex;uniform vec3 sunDirection;uniform float time;uniform float waterY;uniform vec4 uvMap;uniform float fordStyle;
 float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
 void main(){vec4 f=texture2D(fields,vXZ/uvMap.xy+uvMap.zw);float sd=(f.r-.5)*3.6;if(sd<.002)discard;
 vec2 p=vXZ;vec3 fd=texture2D(flowTex,p/uvMap.xy+uvMap.zw).rgb;vec2 tangent=normalize(fd.rg*2.-1.);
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
 float physicalDepth=f.g*1.3;vec3 c=mix(shallow,deep,max(smoothstep(.03,.91,physicalDepth),.8*f.b*fordStyle));c=mix(c,mix(vec3(.20,.29,.23),vec3(.07,.13,.13),fordStyle),f.b*.51);
 float rippleTone=(.7*bars+.3*wind-.35)*(.25+.75*f.g);
 c+=vec3(.018,.043,.051)*(sway-.5)+vec3(.005,.011,.014)*rippleTone+vec3(.26,.25,.18)*glint;
 vec3 reflectedNormal=normalize(vec3(normal.x*.052*(bars-.5),1.,normal.y*.052*(bars-.5)));
 float fresnel=.045+.82*pow(1.-clamp(dot(reflectedNormal,v),0.,1.),3.);
 vec3 reflected=reflect(-v,reflectedNormal);vec3 skyColor=mix(vec3(.69,.72,.63),vec3(.19,.39,.54),smoothstep(.04,.92,reflected.y));
 c=mix(c,skyColor,fresnel);float edge=clamp(fwidth(sd),.009,.065);
 float foam=(1.-smoothstep(.025-edge*.5,.025+edge*.5,sd))*step(.34,noise(p*5.+time*.025));
 // Region fords (fordStyle 1; the baseline passes 0): riffle crests across the flow over the stones, a
 // the water kept as opaque as the river's (a clear film over pale gravel read as a pale patch with hard edges).
 float rif=f.b*fordStyle;
 float crest=smoothstep(.62,.98,sin(dot(adv,tangent)*11.+noise(p*2.3)*5.))*smoothstep(.35,.7,noise(p*1.7+vec2(time*.05,0.)));
 c+=vec3(.09,.10,.09)*rif*crest;foam*=1.-rif;
 c=mix(c,vec3(.79,.83,.70),foam*.83);
 float body=clamp(.18+physicalDepth*.81-.08*f.b,.15,.96);body=mix(body,max(body,.86),rif);
 gl_FragColor=vec4(c,mix(body,.94,foam));
 #include <tonemapping_fragment>
 #include <encodings_fragment>
 #include <fog_fragment>
 }` });
  const water = kit.mesh(waterGeo, wmat, false, false); water.position.y = waterY; water.renderOrder = 1;
  return water;
}
