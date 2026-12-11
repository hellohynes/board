<script setup>
// Efforts: the active work grouped by effort, highest score first. A row is collapsed by default;
// its button (aria-expanded/aria-controls) opens the sub-efforts and tasks inside, and a task opens its card drawer.
// Unassigned lists the live cards no effort holds: you assign each to an effort or archive it (nothing is guessed or moved for you).
// "Ask for an update" only prefills the chat composer for that stream's lead: nothing is sent here.
// The list comes from the server's store read (GET /api/state `efforts`), so this view never calls
// GitHub, Jira or a terminal itself.
import { computed, reactive } from 'vue';
import { DtButton, DtSelectMenu } from '@dialpad/dialtone-vue';
import { DtIconChevronDown, DtIconChevronUp } from '@dialpad/dialtone-icons/vue';
import { rel, server } from '../../store.js';
import { chatDrafts } from '../../lib/draftsSync.js';
import { assignEffort, setArchived } from '../../lib/drawer.js';
import { askUpdateText, assignOptions, countMarks, effortDetailId, isExpanded, subEffortText, toggleExpanded } from '../../lib/efforts.js';
import './efforts.css';

const emit = defineEmits(['open', 'chat']);
const expanded = reactive({});
const efforts = computed(() => server.value.efforts || []);
// The review session: the review cards today's sitting should cover (see reviewSession in lib/efforts.mjs).
const reviewSession = computed(() => server.value.reviewSession || []);
// Cards filed under Other, each with a suggested effort. The board only suggests: it never moves them.
const otherSuggestions = computed(() => server.value.otherSuggestions || []);
// Live cards with no effort, and the efforts they can go to. Both are empty until efforts exist.
const unassigned = computed(() => server.value.unassigned || []);
const choices = computed(() => assignOptions(server.value.effortOptions || []));
const picks = reactive({});
async function assign(r) {
  if (!picks[r.cardId]) return;
  if (await assignEffort(r.cardId, picks[r.cardId])) delete picks[r.cardId];
}
const marks = e => countMarks(e.counts);
const toggle = id => Object.assign(expanded, toggleExpanded(expanded, id));
const updated = t => { const ms = Date.parse(t.updatedAt || ''); return isNaN(ms) ? '' : rel(ms); };
const cardWhen = r => { const ms = Date.parse(r.waitingSince || ''); return isNaN(ms) ? '' : rel(ms); };
// Stage, then the status only when it says more than the stage, then the owner.
const taskMeta = t => [t.stage, String(t.status || '').toLowerCase() === String(t.stage || '').toLowerCase() ? '' : t.status, t.owner].filter(Boolean).join(' · ');
function ask(e, el) {
  chatDrafts[e.id] = askUpdateText(e.name);
  emit('chat', e.id, el);
}
</script>

<template>
  <main id="efforts" class="efforts" aria-label="Efforts">
    <section v-if="reviewSession.length" class="rsession" aria-label="Review session">
      <h2 class="rsession__title">Review session</h2>
      <ul class="rsession__list">
        <li v-for="r in reviewSession" :key="r.cardId" class="rsession__row">
          <button type="button" class="rsession__open" :data-rreview="r.cardId" @click="emit('open', r.cardId)">{{ r.title }}</button>
          <span class="rsession__meta">{{ [r.effort, r.window, cardWhen(r), r.later ? 'later' : ''].filter(Boolean).join(' · ') }}</span>
        </li>
      </ul>
    </section>
    <section v-if="unassigned.length" class="osuggest" aria-label="Unassigned cards">
      <h2 class="osuggest__title">Unassigned: {{ unassigned.length }} {{ unassigned.length === 1 ? 'card' : 'cards' }} no effort holds yet</h2>
      <ul class="osuggest__list">
        <li v-for="r in unassigned" :key="r.cardId" class="osuggest__row unassigned__row" :data-unassigned="r.cardId">
          <button type="button" class="rsession__open" :data-uopen="r.cardId" @click="emit('open', r.cardId)">{{ r.title }}</button>
          <span class="rsession__meta">{{ [r.stage, cardWhen({ waitingSince: r.activityAt })].filter(Boolean).join(' · ') }}</span>
          <span class="unassigned__actions">
            <dt-select-menu v-model="picks[r.cardId]" class="unassigned__pick" :label="`Effort for ${r.title}`" :show-label="false" size="200" :options="[{ value: '', label: 'Choose an effort' }, ...choices]" />
            <dt-button size="100" importance="outlined" :disabled="!picks[r.cardId]" :data-uassign="r.cardId" @click="assign(r)">Assign</dt-button>
            <dt-button size="100" importance="clear" kind="muted" :data-uarchive="r.cardId" @click="setArchived(r.cardId, true)">Archive</dt-button>
          </span>
        </li>
      </ul>
      <p class="osuggest__note">Nothing moves until you say so.</p>
    </section>
    <section v-if="otherSuggestions.length" class="osuggest" aria-label="Cards in Other">
      <h2 class="osuggest__title">Cards in Other: where they may belong</h2>
      <ul class="osuggest__list">
        <li v-for="s in otherSuggestions" :key="s.cardId" class="osuggest__row">
          <span class="osuggest__card">{{ s.title }}</span>
          <span class="osuggest__arrow" aria-hidden="true">→</span>
          <span class="osuggest__effort">{{ s.suggestedEffort ? s.suggestedEffort.name : 'No match yet' }}</span>
          <span v-if="s.reason" class="osuggest__why">{{ s.reason }}</span>
        </li>
      </ul>
      <p class="osuggest__note">Nothing moves until you say so.</p>
    </section>
    <p v-if="!efforts.length" class="empty">Nothing active in the last two weeks</p>
    <ul v-else class="elist" aria-label="Efforts by score">
      <li v-for="e in efforts" :key="e.id" class="erow" :data-effort="e.id">
        <div class="erow__head">
          <dt-button class="erow__toggle" importance="clear" kind="muted" size="200" :aria-expanded="String(isExpanded(expanded, e.id))" :aria-controls="effortDetailId(e.id)" :data-etoggle="e.id" @click="toggle(e.id)">
            <template #startIcon="{ iconSize }">
              <dt-icon-chevron-up v-if="isExpanded(expanded, e.id)" :size="iconSize" />
              <dt-icon-chevron-down v-else :size="iconSize" />
            </template>
            {{ e.name }}
          </dt-button>
          <span v-if="e.status" class="erow__status">{{ e.status }}</span>
          <span v-if="e.subEfforts && e.subEfforts.length" class="erow__status" :data-esubs="e.id">{{ subEffortText(e.subEfforts.length) }}</span>
          <span class="erow__marks">
            <span v-for="m in marks(e)" :key="m.key" class="emark" :class="{ 'emark--zero': !m.value }">{{ m.text }}</span>
          </span>
          <span class="erow__score" title="First-pass score: events + 2×tasks + 3×PRs + 4×waiting">score {{ e.score }}</span>
        </div>
        <div v-show="isExpanded(expanded, e.id)" :id="effortDetailId(e.id)" class="erow__detail">
          <ul v-if="e.subEfforts && e.subEfforts.length" class="esubs" :aria-label="`Sub-efforts of ${e.name}`">
            <li v-for="sub in e.subEfforts" :key="sub.id" class="esub" :data-esub="sub.id">
              <div class="esub__head">
                <span class="esub__name">{{ sub.name }}</span>
                <span v-if="sub.status" class="erow__status">{{ sub.status }}</span>
                <span class="erow__marks"><span v-for="m in marks(sub)" :key="m.key" class="emark" :class="{ 'emark--zero': !m.value }">{{ m.text }}</span></span>
              </div>
              <ul v-if="sub.tasks.length" class="etasks" :aria-label="`Tasks in ${sub.name}`">
                <li v-for="t in sub.tasks" :key="t.id" class="etask">
                  <button type="button" class="etask__open" :data-etask="t.id" @click="emit('open', t.id)">{{ t.title }}</button>
                  <span class="etask__meta">{{ taskMeta(t) }}</span>
                  <span v-if="updated(t)" class="etask__when">{{ updated(t) }}</span>
                </li>
              </ul>
            </li>
          </ul>
          <ul v-if="e.tasks.length" class="etasks" :aria-label="`Tasks in ${e.name}`">
            <li v-for="t in e.tasks" :key="t.id" class="etask">
              <button type="button" class="etask__open" :data-etask="t.id" @click="emit('open', t.id)">{{ t.title }}</button>
              <span class="etask__meta">{{ taskMeta(t) }}</span>
              <span v-if="updated(t)" class="etask__when">{{ updated(t) }}</span>
            </li>
          </ul>
          <p v-else-if="!(e.subEfforts && e.subEfforts.length)" class="empty empty--small">No tasks in this effort yet.</p>
          <div class="send-row">
            <dt-button importance="outlined" size="100" :data-ask="e.id" @click="ask(e, $event.currentTarget)">Ask for an update</dt-button>
          </div>
        </div>
      </li>
    </ul>
  </main>
</template>
