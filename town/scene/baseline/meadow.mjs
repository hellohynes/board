import * as T from 'three';

// A world-locked field is shared by the ground, blades and flower placement.
export function dressMeadow({land,grass,trees,worldSize,ground,scene}){
 const n=384,mask=new Uint8Array(n*n*4),shade=new Float32Array(n*n);
 const clamp=v=>Math.max(0,Math.min(1,v));
 const cell=(v)=>(v/worldSize+.5)*n-.5, coord=i=>((i+.5)/n-.5)*worldSize;
 for(const [cx,cz,r] of trees){
  const rad=r*1.42;
  for(let j=Math.max(0,Math.floor(cell(cz-rad)));j<=Math.min(n-1,Math.ceil(cell(cz+rad)));j++)
   for(let i=Math.max(0,Math.floor(cell(cx-rad)));i<=Math.min(n-1,Math.ceil(cell(cx+rad)));i++){
    const dx=(coord(i)-cx)/rad,dz=(coord(j)-cz)/rad,q=clamp(1-dx*dx-dz*dz);
    shade[j*n+i]=Math.max(shade[j*n+i],q*q*(3-2*q));
   }
 }
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){
  const x=coord(i),z=coord(j),id=j*n+i,k=id*4;
  const water=ground(x,z,1),road=ground(x,z,2),lot=ground(x,z,3);
  const grassMask=clamp((road-.12)/.77)*clamp((lot-.15)/.77)*clamp((-water-.36)/.65);
  const field=Math.sin(x*.48+z*.25+1.9*Math.sin(z*.21))+Math.cos(z*.52-x*.21+.82*Math.sin(x*.38))+.34*Math.sin(x*1.28+z*.93);
  const dry=clamp((field-.35)/1.25)*(1-shade[id])*.88;
  const wear=clamp(1-Math.min(road/2.0,lot/1.45))*(.68+.26*Math.sin(x*1.5-z*1.2));
  mask[k]=255*shade[id]*grassMask;mask[k+1]=255*dry*grassMask;mask[k+2]=255*wear*grassMask;mask[k+3]=255;
 }
 const fieldMap=new T.DataTexture(mask,n,n,T.RGBAFormat);fieldMap.minFilter=fieldMap.magFilter=T.LinearFilter;fieldMap.needsUpdate=true;
 const material=land.material,previous=material.onBeforeCompile;
 material.onBeforeCompile=function(shader,...rest){
  previous.call(this,shader,...rest);shader.uniforms.meadowField={value:fieldMap};
  shader.fragmentShader='uniform sampler2D meadowField;\n'+shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
  vec3 meadow=texture2D(meadowField,vUv).rgb;
  diffuseColor.rgb*=mix(vec3(1.),vec3(.55,.68,.66),meadow.r);
  diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.52,1.15,.64)+vec3(.016,.010,0.),meadow.g);
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.20,.143,.077),meadow.b*.60);`);
 };
 material.needsUpdate=true;
 function sample(x,z){return 4*(Math.round(clamp(cell(z)/(n-1))*(n-1))*n+Math.round(clamp(cell(x)/(n-1))*(n-1)))}
 const geo=grass.geometry,verts=geo.attributes.position,cols=geo.attributes.color;
 for(let i=0;i<verts.count;i+=3){
  const x=verts.getX(i),z=verts.getZ(i),k=sample(x,z),dark=mask[k]/255,dry=mask[k+1]/255,worn=mask[k+2]/255;
  for(let d=0;d<3;d++){const v=i+d;cols.setXYZ(v,cols.getX(v)*(1-.43*dark+.57*dry),cols.getY(v)*(1-.32*dark+.13*dry),cols.getZ(v)*(1-.30*dark-.28*dry));
   if(d===2){verts.setY(v,verts.getY(i)+(verts.getY(v)-verts.getY(i))*(1-.72*worn));}}
 }
 cols.needsUpdate=verts.needsUpdate=true;
 let seed=6317;const random=()=>((seed=Math.imul(seed,1664525)+1013904223|0)>>>0)/4294967296;
 const xyz=[],colors=[];const color=h=>new T.Color(h).convertSRGBToLinear();
 const stems=color(0x66774a),warm=color(0xe0c976),cream=color(0xe2ddc1),lilac=color(0xad9ab3);
 function tri(a,b,c,t){xyz.push(...a,...b,...c);for(let n=0;n<3;n++)colors.push(t.r,t.g,t.b)}
 for(let group=0;group<270;group++){
  const cx=random()*51-29,cz=random()*44-22,k=sample(cx,cz);
  if(mask[k]>117||mask[k+2]>88||ground(cx,cz,1)>-.8||ground(cx,cz,2)<.9||ground(cx,cz,3)<1.05)continue;
  if(random()>.42)continue;
  const col=mask[k+1]>100?warm:random()<.45?lilac:cream;
  for(let head=0;head<22+group%15;head++){
   const x=cx+(random()+random()-1)*1.15,z=cz+(random()+random()-1)*.84;
   if(ground(x,z,2)<.75||ground(x,z,3)<.85||ground(x,z,1)>-.48)continue;
   const y=ground(x,z),ht=.13+random()*.18,dx=(random()-.5)*.05,x1=x+dx,cy=y+ht;
   tri([x-.009,y,z],[x+.009,y,z],[x1,cy,z],stems);
   for(let p=0;p<5;p++){const a=p*1.25664+.31*head,r=.032+random()*.024;
    tri([x1,cy,z],[x1+Math.cos(a-.48)*r,cy+.009,z+Math.sin(a-.48)*r],[x1+Math.cos(a+.48)*r,cy+.012,z+Math.sin(a+.48)*r],col);}
  }
 }
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));g.setAttribute('color',new T.Float32BufferAttribute(colors,3));g.computeVertexNormals();
 const flowers=new T.Mesh(g,new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}));flowers.name='Meadow wildflower colonies';flowers.receiveShadow=true;scene.add(flowers);
}
