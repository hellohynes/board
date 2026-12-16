<script setup>
// One piece of written text that scrambles while the server writes its replacement. While `writing`, the text cycles glyphs in place (same length,
// spaces and punctuation kept); when the new text arrives it resolves left to right over about a second (lib/scramble.js). It never scrambles on
// first paint, never while the reader has the text selected or focused, and with reduced motion it only dims. A screen reader gets the final
// text once (polite) and never the glyph noise.
import { onBeforeUnmount, ref, watch } from 'vue';
import { FRAME_MS, RESOLVE_MS, noise, resolveFrame } from '../../lib/scramble.js';

const props = defineProps({
  text: { type: String, default: '' },
  writing: { type: Boolean, default: false },
  offset: { type: Number, default: 0 }, // characters of the sentence before this piece
  total: { type: Number, default: 0 }, // characters in the whole sentence (0: this piece alone)
});
const emit = defineEmits(['phase']);
const shown = ref(props.text);
const phase = ref('still'); // still | writing | resolving | dim (reduced motion)
const el = ref(null);
let timer = 0, raf = 0, startedWith = '';

const setPhase = p => { if (phase.value !== p) { phase.value = p; emit('phase', p); } };
const stop = () => { clearInterval(timer); cancelAnimationFrame(raf); timer = 0; raf = 0; };
const reduced = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
// Selected or focused text is the reader's: it is never replaced by noise.
function held() {
  const e = el.value;
  if (!e) return false;
  const sel = window.getSelection && window.getSelection();
  return !!((sel && !sel.isCollapsed && sel.containsNode(e, true)) || e.contains(document.activeElement));
}
function settle() { stop(); shown.value = props.text; setPhase('still'); }

function begin() {
  stop();
  startedWith = props.text;
  if (reduced()) return setPhase('dim');
  if (held()) return;
  setPhase('writing');
  shown.value = noise(props.text);
  timer = setInterval(() => { shown.value = noise(startedWith); }, FRAME_MS);
}
function resolve() {
  stop();
  const t0 = performance.now();
  setPhase('resolving');
  const tick = now => {
    const p = Math.min(1, (now - t0) / RESOLVE_MS);
    shown.value = resolveFrame(props.text, p, { offset: props.offset, total: props.total });
    if (p < 1) raf = requestAnimationFrame(tick); else settle();
  };
  raf = requestAnimationFrame(tick);
}

watch(() => [props.text, props.writing], ([text, writing], [before, wasWriting]) => {
  if (writing) { if (!wasWriting) begin(); return; }
  if (wasWriting) { // the run is over: the new text, or the old one back when nothing was written
    if (phase.value === 'still' || phase.value === 'dim' || text === startedWith || held()) settle(); else resolve();
    return;
  }
  if (text !== before) settle(); // a change nobody asked for (another poll): shown at once, no effect
});
onBeforeUnmount(stop);
</script>

<template>
  <span ref="el" class="scramble" :class="{ 'scramble--dim': phase === 'dim' }" :aria-busy="writing ? 'true' : null" :data-phase="phase">
    <span class="scramble__glyphs" aria-hidden="true">{{ shown }}</span><span class="sr-only" aria-live="polite">{{ text }}</span>
  </span>
</template>
