<script setup>
// The playground: presets on the left, the cards in the middle, the knobs for the selected preset on the right (Dialtone's own playground layout).
import { computed, reactive } from 'vue';
import { CARD, PRESETS, TONES } from './presets.js';
import DevCard from './components/DevCard.vue';

const state = reactive({ sel: PRESETS[0].id, draft: JSON.parse(JSON.stringify(PRESETS[0])), dark: false });
const preset = computed(() => PRESETS.find(p => p.id === state.sel));
function pick(id) { state.sel = id; state.draft = JSON.parse(JSON.stringify(PRESETS.find(p => p.id === id))); }
const CHIPS = [['all', 'Every PR'], ['deciding', 'Deciding PR + count'], ['rollup', 'Rollup line']];
const FOOTER = [['all', 'Badge, marks, agent, age'], ['badge-age', 'Badge and age']];
const MARKS = [['all', 'All marks'], ['one', 'One mark'], ['corner', 'Corner mark'], ['meter', 'Progress meter'], ['none', 'None']];
const TITLE = [['title', 'Card title'], ['ask', 'The question']];
const ASK = [['need', 'Need line'], ['count', 'Answered count'], ['none', 'Nothing']];
function set(key, v) { state.draft[key] = v; }
function toggleDark() { state.dark = !state.dark; document.documentElement.setAttribute('data-dt-mode', state.dark ? 'dark' : 'light'); }
</script>

<template>
  <div class="pg">
    <header class="pg__top">
      <div class="pg__brand"><span class="pg__mark" aria-hidden="true" />Card playground</div>
      <span class="pg__sub">Board card options, fake data</span>
      <span class="pg__spacer" />
      <button type="button" class="pg__btn" :aria-pressed="String(state.dark)" @click="toggleDark">{{ state.dark ? 'Dark' : 'Light' }}</button>
    </header>
    <div class="pg__body">
      <nav class="pg__list" aria-label="Card presets">
        <h2 class="pg__h">Presets</h2>
        <button v-for="p in PRESETS" :key="p.id" type="button" class="pg__item" :class="{ 'pg__item--on': p.id === state.sel }" :aria-pressed="String(p.id === state.sel)" @click="pick(p.id)">{{ p.name }}</button>
        <h2 class="pg__h pg__h--gap">Badge tones</h2>
        <dl class="pg__tones">
          <template v-for="(list, tone) in TONES" :key="tone">
            <dt>{{ tone }}</dt>
            <dd>{{ list.join(', ') }}</dd>
          </template>
        </dl>
      </nav>
      <main class="pg__stage">
        <p class="pg__note">{{ preset.note }}</p>
        <dev-card :preset="state.draft" :card="CARD" />
        <p class="pg__caption">One card, one preset. Switch presets on the left; change the knobs on the right.</p>
      </main>
      <aside class="pg__knobs" aria-label="Options">
        <h2 class="pg__h">Options</h2>
        <label class="pg__label">PR chips</label>
        <select class="pg__select" :value="state.draft.chips" @change="set('chips', $event.target.value)">
          <option v-for="[v, t] in CHIPS" :key="v" :value="v">{{ t }}</option>
        </select>
        <label class="pg__label">Footer</label>
        <select class="pg__select" :value="state.draft.footer" @change="set('footer', $event.target.value)">
          <option v-for="[v, t] in FOOTER" :key="v" :value="v">{{ t }}</option>
        </select>
        <label class="pg__label">Marks</label>
        <select class="pg__select" :value="state.draft.marks" @change="set('marks', $event.target.value)">
          <option v-for="[v, t] in MARKS" :key="v" :value="v">{{ t }}</option>
        </select>
        <label class="pg__label">Title</label>
        <select class="pg__select" :value="state.draft.title" @change="set('title', $event.target.value)">
          <option v-for="[v, t] in TITLE" :key="v" :value="v">{{ t }}</option>
        </select>
        <label class="pg__label">Ask line</label>
        <select class="pg__select" :value="state.draft.ask" @change="set('ask', $event.target.value)">
          <option v-for="[v, t] in ASK" :key="v" :value="v">{{ t }}</option>
        </select>
        <label class="pg__label">Badge</label>
        <select class="pg__select" :value="state.draft.badge" @change="set('badge', $event.target.value)">
          <option value="full">The state label</option>
          <option value="tone">One of five tones</option>
        </select>
        <label class="pg__check"><input type="checkbox" :checked="state.draft.compact" @change="set('compact', $event.target.checked)" /> Compact density</label>
      </aside>
    </div>
  </div>
</template>
