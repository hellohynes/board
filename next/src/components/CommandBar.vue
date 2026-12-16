<script setup>
// The command box: one line, a fixed grammar, no model (lib/command.mjs on the server). Enter asks what the line would do and shows it in one line; Enter again runs it.
// A name that matches several things is a list to pick from. A line the box does not know is sent to the chief as chat, and nothing changes on the board.
import { computed, nextTick, ref, watch } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { effortCardById, postJson, reloadState, ui } from '../store.js';
import { openCard, toast } from '../lib/drawer.js';
import { queue, uid } from '../lib/forms.js';
import { isArchivedHit, restoreHit } from '../lib/restore.js';

const text = ref(''), plan = ref(null), planFor = ref(''), error = ref(''), busy = ref(false), confirm = ref(null), input = ref(null);
const EXAMPLES = ['find 17194', 'new effort "Town lighting"', 'move pr 17299 to town', 'park board because waiting on the year review', 'merge C-4F2A into C-7QK3', 'attach DLT-3511 to skills', 'restore callout'];
const same = computed(() => !!plan.value && planFor.value === text.value.trim());
const reset = () => { plan.value = null; planFor.value = ''; error.value = ''; confirm.value = null; };
watch(text, () => { if (!same.value) { plan.value = null; error.value = ''; confirm.value = null; } });
watch(() => ui.cmdOpen, async o => { if (o) { await nextTick(); input.value?.focus(); } });

async function ask() {
  busy.value = true; error.value = '';
  const r = await postJson('/api/command', { text: text.value }).catch(() => null);
  busy.value = false;
  if (!r || !r.plan) { error.value = 'The board did not answer.'; return; }
  plan.value = r.plan; planFor.value = text.value.trim();
}
async function run(confirmed = false) {
  busy.value = true; error.value = ''; confirm.value = null;
  const r = await postJson('/api/command', { text: text.value, run: true, confirm: confirmed }).catch(() => null);
  busy.value = false;
  if (r && r.ok) { toast(`${r.preview}. Undo it from History.`); text.value = ''; reset(); await reloadState(); return; }
  if (r && r.code === 'confirm') { confirm.value = { message: r.error }; return; }
  error.value = (r && r.error) || 'That did not work.';
}
function sendToChief() {
  queue({ clientId: uid(), kind: 'chat', to: { id: 'chief', label: 'Dialpad chief of staff' }, text: text.value.trim(), files: [], at: new Date().toISOString(), status: 'sending' });
  toast('Sent to the chief. Nothing changed on the board.');
  text.value = ''; reset();
}
function enter() {
  if (!text.value.trim() || busy.value) return;
  if (!same.value) { ask(); return; }
  const p = plan.value;
  if (p.kind === 'op') run(false);
  else if (p.kind === 'chief') sendToChief();
  else if (p.kind === 'dialog') { openCard('effort:' + p.effort); close(); }
}
function pick(c) { text.value = c.text; ask(); }
function openHit(h) {
  const id = h.type === 'effort' ? (effortCardById.value[h.id] ? 'effort:' + h.id : null) : h.id;
  if (id) openCard(id); else toast(`${h.title} has no card on the board (${h.state}). Search finds it.`);
}
function close() { ui.cmdOpen = false; reset(); }
const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
const hit = h => `${h.title}${h.type === 'item' && h.effortTitle ? ' (on ' + h.effortTitle + ')' : ''}`;
const stateText = h => (isArchivedHit(h) ? (h.state === 'done' && h.type === 'item' ? 'done' : 'Archived') : h.state && h.state !== 'open' ? h.state : '');
async function restore(h) { if (await restoreHit(h)) { plan.value = null; await ask(); } }
</script>

<template>
  <section v-if="ui.cmdOpen" id="command-bar" class="cmd" aria-label="Command box" @keydown="key">
    <form class="cmd__row" @submit.prevent="enter">
      <label class="cmd__label" for="command-text">Command</label>
      <input id="command-text" ref="input" v-model="text" class="cmd__input" type="text" autocomplete="off" spellcheck="false" :placeholder="`e.g. ${EXAMPLES[0]}`" :disabled="busy">
      <dt-button type="submit" size="200" :disabled="busy || !text.trim()">{{ same && plan && plan.kind === 'op' ? 'Run' : same && plan && plan.kind === 'chief' ? 'Send to chief' : 'Preview' }}</dt-button>
      <dt-button type="button" size="200" importance="clear" kind="muted" aria-label="Close command box" @click="close">Close</dt-button>
    </form>
    <div class="cmd__out" aria-live="polite">
      <p v-if="!plan && !error" class="cmd__hint">Enter shows what it would do; Enter again does it. Try: {{ EXAMPLES.slice(1, 4).join(' · ') }}</p>
      <p v-if="error" class="cmd__error" role="alert">{{ error }}</p>
      <template v-if="plan">
        <p v-if="plan.kind === 'error'" class="cmd__error" role="alert">{{ plan.error }}</p>
        <p v-else-if="plan.kind === 'choose'" class="cmd__line">{{ plan.question }}</p>
        <p v-else class="cmd__line" :data-kind="plan.kind">{{ plan.preview }}</p>
        <ul v-if="plan.kind === 'choose'" class="cmd__list"><li v-for="c in plan.choices" :key="c.id" class="cmd__item"><span>{{ c.label }}<small>{{ c.sub }}</small></span><dt-button size="100" importance="outlined" kind="muted" type="button" @click="pick(c)">Pick</dt-button></li></ul>
        <ul v-if="plan.kind === 'find'" class="cmd__list">
          <li v-for="h in [...plan.efforts, ...plan.items]" :key="h.type + h.id" class="cmd__item"><span>{{ hit(h) }}<small>{{ h.type }}{{ stateText(h) ? ', ' + stateText(h) : '' }}</small></span><span class="cmd__acts"><dt-button v-if="isArchivedHit(h)" size="100" importance="outlined" type="button" data-restore @click="restore(h)">Restore</dt-button><dt-button v-else size="100" importance="outlined" kind="muted" type="button" @click="openHit(h)">Open</dt-button></span></li>
          <li v-if="!plan.efforts.length && !plan.items.length" class="cmd__none">Nothing matches.</li>
        </ul>
        <ul v-if="plan.kind === 'op' && plan.matches && plan.matches.length" class="cmd__list" aria-label="Already on the board"><li v-for="h in plan.matches" :key="h.type + h.id" class="cmd__item"><span>{{ hit(h) }}<small>already there: {{ h.type }}</small></span><dt-button size="100" importance="outlined" kind="muted" type="button" @click="openHit(h)">Open</dt-button></li></ul>
      </template>
      <div v-if="confirm" class="cmd__confirm" role="alert"><span>{{ confirm.message }}</span><dt-button size="200" type="button" @click="run(true)">Do it anyway</dt-button></div>
    </div>
  </section>
</template>
