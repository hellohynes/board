<script setup>
// One effort on the Organize page: its area and tags (a saved value, or the draft file's suggestion), the counts, and the changes a person can make:
// move it to another area, edit its tags, merge it into another effort, put its unplaced cards in an effort, and for a quiet one Keep, Park or Close.
// Each button runs one operation (lib/organizeApi.js); the page reads again when the board's operation count changes (that includes Undo).
import { computed, ref } from 'vue';
import { DtButton, DtInput, DtSelectMenu } from '@dialpad/dialtone-vue';
import { cardsText, dayText, unplacedText } from '../../lib/organize.js';
import { closeEffort, keepEffort, mergeInto, parkEffort, saveTags, setArea } from '../../lib/organizeApi.js';
import OrganizeCard from './OrganizeCard.vue';

const props = defineProps({
  effort: { type: Object, required: true },
  areas: { type: Array, required: true }, // [{ value, label }] the nine areas and Unsorted
  targets: { type: Array, required: true }, // [{ value, label }] every effort a card can go in
  quietDays: { type: Number, required: true },
  keepDays: { type: Number, required: true },
});

const e = computed(() => props.effort);
const open = ref(false); // the unplaced cards are showing
const mode = ref(''); // '' | 'tags' | 'merge' | 'close'
const busy = ref(false);
const tagText = ref(''), mergeTo = ref(''), closeWhy = ref('');

const mergeable = computed(() => !e.value.milestones.length && e.value.state !== 'archived');
const mergeChoices = computed(() => [{ value: '', label: 'Choose an effort' }, ...props.targets.filter(t => t.value !== e.value.id)]);
const areaName = id => (props.areas.find(a => a.value === id) || {}).label || id;

async function run(fn) { busy.value = true; try { return await fn(); } finally { busy.value = false; } }
const pickArea = v => { if (v && v !== e.value.area) run(() => setArea(e.value, v, areaName(v))); };
async function addTag() {
  const t = tagText.value.trim();
  if (!t) return;
  if (await run(() => saveTags(e.value, [...e.value.tags, t]))) tagText.value = '';
}
const dropTag = t => run(() => saveTags(e.value, e.value.tags.filter(x => x !== t)));
async function merge() {
  const target = props.targets.find(t => t.value === mergeTo.value);
  if (target && await run(() => mergeInto(e.value, target))) mode.value = '';
}
async function close() {
  const why = closeWhy.value.trim();
  if (why && await run(() => closeEffort(e.value, why))) { mode.value = ''; closeWhy.value = ''; }
}
const toggle = m => { mode.value = mode.value === m ? '' : m; };
</script>

<template>
  <li class="orow" :data-oeffort="e.id">
    <div class="orow__line">
      <span class="orow__title">{{ e.title }}</span>
      <span class="orow__id">{{ e.id }}</span>
      <span v-for="t in e.tags" :key="t" class="otag" :class="{ 'otag--suggested': !e.tagsSaved }">
        {{ t }}<button v-if="e.tagsSaved" type="button" class="otag__x" :disabled="busy" :aria-label="`Remove tag ${t}`" @click="dropTag(t)">×</button>
      </span>
      <span v-if="!e.tagsSaved && e.tags.length" class="orow__hint">suggested</span>
      <span v-if="e.state !== 'open'" class="otag otag--state">{{ e.state }}</span>
      <span v-if="e.state === 'done' && e.stateReason" class="orow__hint">{{ e.stateReason }}</span>
      <span v-if="e.quiet" class="oquiet" :title="`No card activity for ${quietDays} days`">quiet</span>
      <span v-else-if="e.keptUntil" class="orow__hint">kept until {{ dayText(e.keptUntil) }}</span>
      <span class="orow__facts">
        <span>{{ cardsText(e) }} cards</span>
        <span>last activity {{ dayText(e.lastActivity) }}</span>
      </span>
    </div>

    <div class="orow__tools">
      <dt-select-menu class="orow__area" :model-value="e.area" :options="areas" :label="`Area of ${e.title}`" :show-label="false" size="100" :disabled="busy || e.state === 'merged'" :data-area-pick="e.id" @update:model-value="pickArea" />
      <span class="orow__hint">{{ e.areaSaved ? 'saved' : 'suggested' }}</span>
      <dt-button size="100" importance="outlined" kind="muted" type="button" :aria-expanded="String(mode === 'tags')" :data-act="'tags'" @click="toggle('tags')">Tags</dt-button>
      <dt-button v-if="mergeable" size="100" importance="outlined" kind="muted" type="button" :aria-expanded="String(mode === 'merge')" :data-act="'merge'" @click="toggle('merge')">Merge into…</dt-button>
      <template v-if="e.quiet">
        <dt-button size="100" importance="outlined" kind="muted" type="button" :disabled="busy" :data-act="'keep'" :title="`Hide the quiet flag for ${keepDays} days. Nothing else changes.`" @click="run(() => keepEffort(e, keepDays))">Keep</dt-button>
        <dt-button size="100" importance="outlined" kind="muted" type="button" :disabled="busy" :data-act="'park'" @click="run(() => parkEffort(e))">Park</dt-button>
        <dt-button size="100" importance="outlined" kind="muted" type="button" :aria-expanded="String(mode === 'close')" :data-act="'close'" @click="toggle('close')">Close…</dt-button>
      </template>
      <button v-if="e.unplaced.length" type="button" class="orow__more" :aria-expanded="String(open)" :aria-controls="`oun-${e.id}`" @click="open = !open">{{ unplacedText(e.unplaced.length) }}</button>
    </div>

    <form v-if="mode === 'tags'" class="orow__form" @submit.prevent="addTag">
      <dt-input v-model="tagText" class="orow__input" label="New tag" :show-label="false" size="200" placeholder="Add a tag" autocomplete="off" />
      <dt-button size="200" importance="outlined" type="submit" :disabled="busy || !tagText.trim()">Add tag</dt-button>
      <span v-if="!e.tagsSaved && e.tags.length" class="orow__hint">Adding a tag saves the suggested ones with it.</span>
    </form>
    <form v-if="mode === 'merge'" class="orow__form" @submit.prevent="merge">
      <dt-select-menu v-model="mergeTo" class="orow__input" :label="`Merge ${e.title} into`" :show-label="false" size="200" :options="mergeChoices" />
      <dt-button size="200" importance="outlined" type="submit" :disabled="busy || !mergeTo">Merge</dt-button>
      <span class="orow__hint">Its {{ e.totalCards }} {{ e.totalCards === 1 ? 'card moves' : 'cards move' }} to that effort and this one is retired with a note naming it. Undo is in the toast.</span>
    </form>
    <form v-if="mode === 'close'" class="orow__form" @submit.prevent="close">
      <dt-input v-model="closeWhy" class="orow__input" label="Why close it" :show-label="false" size="200" placeholder="Why is it closed? (required)" autocomplete="off" />
      <dt-button size="200" importance="outlined" type="submit" :disabled="busy || !closeWhy.trim()">Close effort</dt-button>
    </form>

    <ol v-if="e.milestones.length" class="omiles" :aria-label="`${e.title} milestones`">
      <li v-for="m in e.milestones" :key="m.id" class="omile">
        <span class="omile__title">{{ m.title }}</span>
        <span class="orow__id">{{ m.id }}</span>
        <span v-if="m.state !== 'open'" class="otag otag--state">{{ m.state }}</span>
        <span class="orow__facts"><span>{{ cardsText(m) }} cards</span></span>
      </li>
    </ol>
    <ul v-if="e.unplaced.length && open" :id="`oun-${e.id}`" class="ocards">
      <organize-card v-for="c in e.unplaced" :key="c.id" :card="c" :targets="targets" :initial="e.id" />
    </ul>
  </li>
</template>
