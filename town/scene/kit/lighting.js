// Renderer settings, sky, fog, hemisphere fill, warm sun with filtered shadows, the outdoor reflection field
// and the town grade: scene/baseline/scene.mjs, unchanged.
import * as T from '../../vendor/three/three.module.js';

export function configureRenderer(renderer, maxPixelRatio = 1.25) {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxPixelRatio)); renderer.outputEncoding = T.sRGBEncoding; renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = .88;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
}
export function setSky(scene) { scene.background = new T.Color(0xa9b8ac); scene.fog = new T.Fog(0x94a7a4, 85, 163); }
// The sun's shadow box is 70 m square (the baseline's); the caller moves sun and target together to follow a view.
export function addLights(scene, renderer) {
  scene.add(new T.HemisphereLight(0xdce8ef, 0x87775c, .81));
  const sun = new T.DirectionalLight(0xffdb9c, 2.24); sun.position.set(-22, 25, 8); sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -35, right: 35, top: 35, bottom: -35, near: .25, far: 95 }); sun.shadow.mapSize.set(2048, 2048); sun.shadow.normalBias = .023; sun.shadow.bias = -.00023; sun.shadow.radius = 3; scene.add(sun);
  // A low-frequency outdoor reflection field supplies diffuse sky and metal reflections.
  const skyData = new Uint8Array(256 * 128 * 4);
  for (let j = 0; j < 128; j++) for (let i = 0; i < 256; i++) {
    const y = j / 127, t = i / 255, glow = Math.exp(-((t - .73) ** 2 / .008 + (y - .66) ** 2 / .035));
    const c = y > .5 ? [154 + 80 * (1 - y) + 42 * glow, 178 + 45 * (1 - y) + 26 * glow, 189 + 38 * (1 - y) + 9 * glow] : [101 + 40 * y, 107 + 37 * y, 83 + 41 * y];
    skyData.set([...c, 255], (j * 256 + i) * 4);
  }
  const sky = new T.DataTexture(skyData, 256, 128); sky.mapping = T.EquirectangularReflectionMapping; sky.encoding = T.sRGBEncoding; sky.needsUpdate = true;
  const pm = new T.PMREMGenerator(renderer), env = pm.fromEquirectangular(sky); scene.environment = env.texture; sky.dispose(); pm.dispose();
  return { sun };
}
// The town grade, applied to every standard and Lambert material, to the water, and to any material marked
// userData.townGrade (the tree cards, baked before the grade so they take it once on screen like the models).
export function applyTownGrade(scene, water) {
  const graded = new Set(); scene.traverse(obj => {
    for (const mat of [obj.material].flat()) {
      if (!mat || graded.has(mat) || mat.userData.townGraded || (!mat.isMeshStandardMaterial && !mat.isMeshLambertMaterial && !mat.userData.townGrade && obj !== water)) continue;
      graded.add(mat); mat.userData.townGraded = true; const apply = mat.onBeforeCompile;
      mat.onBeforeCompile = function (shader, ...args) {
        apply.call(this, shader, ...args);
        shader.fragmentShader = shader.fragmentShader.replace('#include <encodings_fragment>', `#include <encodings_fragment>
    float greenWeight=smoothstep(.012,.14,gl_FragColor.g-max(gl_FragColor.r*.91,gl_FragColor.b));
    gl_FragColor.rgb+=greenWeight*vec3(-.023,.001,.019);
    float townLuma=dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));
    gl_FragColor.rgb=clamp((mix(vec3(townLuma),gl_FragColor.rgb,1.07)-.47)*1.085+.47,0.,1.);`);
      };
      mat.customProgramCacheKey = () => apply.toString() + 'town-grade-1';
      mat.needsUpdate = true;
    }
  });
}
