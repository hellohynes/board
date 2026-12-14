# Baseline sources

Copied unchanged from the asset agent's 3D sample (three.js 0.139.2) on 2026-12-14. The scene modules in `town/scene/` are split from these files; these copies are the record and are not loaded by the page.

| File | Source | SHA-256 |
| --- | --- | --- |
| baseline/scene.mjs | work/modern/scene.mjs | c10899ebcfb4b741439cddf36f3e73a96831ea245099a1511f18d9727c32958b |
| baseline/telegram.mjs | work/modern/telegram.mjs | da52c1eb219cbbd1b01f01d2d1d061ae3bef418dca891fa40b00b0f188663d18 |
| baseline/telegram-timing.mjs | work/modern/telegram-timing.mjs | 006816e98dad4ad99a9420fcff99b7e5ea9089734d7e395a3d7561566310b792 |
| baseline/meadow.mjs | work/modern/meadow.mjs | 25cf4cef81e1b97f37808c2cf8d37fcfbc90dead0baf6867e0de94affd63c180 |
| baseline/geometry-check.mjs | work/modern/geometry-check.mjs | 6be2126c4dac415abd9b3e51742708704fd3a641dce22212f7ba3c349804501d |
| baseline/town-layout.mjs | work/modern/town-layout.mjs | de15c6fd839f0e6029700fc3dacc716d21c764cffcdf435418da07675310063e |
| baseline/roads.mjs | work/modern/roads.mjs | 2da8ec88eaaf37f00f06ef4192e307f76007f71ae4c16a1e31538c5721f9c70e |
| baseline/valley-layout.mjs | work/modern/valley-layout.mjs | 851d6e95b5ad189e150b7f2ea92e2a612f247213fe95f339ebc0b07e0f817129 |
| baseline/ground.mjs | work/modern/ground.mjs | e62941a730d8f94fbbea456e8bbdcb9cfee648a3855e2c1044364d9e512b6c52 |
| baseline/question-ui.css | work/modern/question-ui.css | ae60ef9cbd5d056395951dee9f7292dbb339eef60236930102221983d312fbbb |
| baseline/question-ui.html | work/modern/question-ui.html | b8cd5e4e275c21e1fb3fb9026e6ff68e532f86b64760a9d1e1508a7506c1a85f |
| baseline/natural-water.mjs | outputs/freeform-terrain/natural-water.mjs | 5f917bfbeec200f16f555e8b09e6c3f7c9f3a83e796df2ec94cc320b4df1412e |
| baseline/terrain-engine.mjs | outputs/freeform-terrain/terrain-engine.mjs | 513db2a6ac0e031984566a97a83083c09009ef0d73b1840073dede9c95ac9cd2 |
| baseline/ground-fields.mjs | work/style-sample/ground-fields.mjs | ce2cb33e0e83928ca900d763a18a1e08c4d950631df03e85200660c87ceea284 |
| ../vendor/three/three.module.js | three@0.139.2 build/three.module.js | 1b0354996c12bbee4b162ae70a0dae1849656ddf9fe07bbf888af98682d7ca22 |
| ../vendor/three/BufferGeometryUtils.js | three@0.139.2 examples/jsm/utils | eed048fc5e2e4cad87f3bb749d72b871e831137391f456d174fa41f518069930 |

Not copied (paths relative to the asset agent's outputs folder):

- `frontier-3d/assets/ground.bin` (44fc5fa7bb0a…): the baked 88 m valley. Replaced by terrain generated in the browser from a seed (decision 4).
- `frontier-3d/assets/ground.png` (030c806a71a3…): the baked 88 m valley. Replaced by terrain generated in the browser from a seed (decision 4).
- `frontier-3d/assets/ground-ao.png` (86b17f23c574…): the baked 88 m valley. Replaced by terrain generated in the browser from a seed (decision 4).
- `frontier-3d/assets/water-fields.png` (2c1f8d3cf63c…): the baked 88 m valley. Replaced by terrain generated in the browser from a seed (decision 4).
- `frontier-3d/assets/flow.png` (1ea65913e9ad…): the baked 88 m valley. Replaced by terrain generated in the browser from a seed (decision 4).
- `frontier-3d/assets/foundry.glb` (7df8e2b8c473…): fails manifest 2.0.0 (cue colors baked into always-lit parts, yard props past the lot). Gray boxes stand in until the asset agent's revised model arrives (decision 1).

One local change: `vendor/three/BufferGeometryUtils.js` line 12 imports `./three.module.js` instead of the bare `three`, so the page needs no import map. The hash above is of the original file.
