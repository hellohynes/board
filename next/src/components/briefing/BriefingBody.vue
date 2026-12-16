<script setup>
// The briefing, as the body of the Now panel (briefing/SPEC.md): a written note from a chief of staff. It draws what GET /api/briefing sends and
// keeps the reader's place: rows already shown never move while the panel is open, gone rows fade out, new rows fade in at the end of their section.
// A Needs-your-response row can be marked as read (the board keeps it out until something newer arrives); nothing goes to an outside system.
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { DtButton, DtInput, DtLink, DtText } from '@dialpad/dialtone-vue';
import { DtIconRefresh } from '@dialpad/dialtone-icons/vue';
import { ui } from '../../store.js';
import { QUEUE_SHOWN, capRows, dateLine, dayViewUrl, greeting, hourOf, isMarked, sectionNote, sectionTitle, sourceLines } from '../../lib/briefing.js';
import { briefing, markHoldingDone, markRead, refreshBriefing, sendInput, watchBriefing } from '../../lib/briefingStore.js';
import BriefingGrid from './BriefingGrid.vue';
import BriefingRow from './BriefingRow.vue';
import BriefingSummary from './BriefingSummary.vue';
import './briefing.css';

const emit = defineEmits(['open']);
const text = ref('');
const data = computed(() => briefing.data);
const limits = computed(() => (data.value && data.value.limits) || {});
// The Queue folds past its first rows; a row the reader just marked as read is already out of its list.
const queueAll = ref(false);
const sections = computed(() => (data.value ? data.value.sections : []).map(s => {
  const rows = s.id === 'people' ? s.rows.filter(r => !isMarked(r, briefing.marked)) : s.rows;
  const capped = s.id === 'needs_you' ? capRows(rows, limits.value.needs_you_shown || QUEUE_SHOWN, queueAll.value) : { rows, hidden: 0 };
  return { ...s, title: sectionTitle(s), rows: capped.rows, folded: capped.hidden, note: sectionNote({ ...s, rows }) };
}));
const orgs = computed(() => (data.value && data.value.lastTwoWeeks ? data.value.lastTwoWeeks.orgs || [] : []));
// The past-year chart: shown whenever the server has a grid for it, whatever sections are on; a failed read leaves the 14-day grids as they are (and raises a notice).
const year = computed(() => (data.value && data.value.year && data.value.year.weeks && data.value.year.weeks.length ? data.value.year : null));
const sources = computed(() => sourceLines(data.value ? data.value.sourceTable : [], ui.now, data.value ? data.value.tz : undefined, data.value ? data.value.refreshing : []));
// The reader's own clock and zone: the date line and the greeting follow it and tick with the page.
const hello = computed(() => greeting(hourOf(ui.now), data.value && data.value.user && data.value.user.firstName));
const today = computed(() => dateLine(ui.now));
// Refresh rechecks every source; it is busy while the request is in flight or the server is still reading sources.
const checking = computed(() => briefing.forcing || !!(data.value && (data.value.refreshing || []).length));
// The written headline and summary when the server has one, else the template headline. `writing` is true only while a run is going: a queued run
// (the 60 s wait) does not scramble the text.
const written = computed(() => (data.value && data.value.written) || null);
const headlineText = computed(() => (written.value ? written.value.headline : data.value ? data.value.headline.text : ''));
const writingNow = computed(() => !!(data.value && (data.value.writing || []).some(w => w.state === 'running')));
const fullDay = computed(() => dayViewUrl(ui.now, data.value ? data.value.tz : undefined, data.value ? data.value.refreshing : []));

async function send() { if (await sendInput(text.value)) text.value = ''; }
const onKey = e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } };

let stop = null;
onMounted(() => { stop = watchBriefing(); });
onUnmounted(() => { if (stop) stop(); });
</script>

<template>
  <div id="briefing" class="briefing" aria-label="Briefing">
    <header class="briefing__head">
      <div class="briefing__date-row">
        <p class="briefing__date">{{ today }}</p>
        <dt-button class="briefing__refresh" importance="clear" kind="muted" size="200" :disabled="checking" aria-label="Refresh every source" :title="checking ? 'Checking every source…' : 'Recheck every source'" @click="refreshBriefing()">
          <template #startIcon><dt-icon-refresh size="200" /></template>{{ checking ? 'Checking…' : 'Refresh' }}
        </dt-button>
      </div>
      <h2 class="briefing__hello">{{ hello }}</h2>
      <briefing-summary v-if="data" :headline="headlineText" :segments="written ? written.summary : []" :titles="written ? written.cards : {}" :writing="writingNow" @open="id => emit('open', id)" />
    </header>
    <p v-if="!data && !briefing.error" class="briefing__quiet" role="status">Reading the briefing…</p>
    <p v-if="briefing.error" class="briefing__quiet briefing__quiet--warn" role="alert">{{ data ? 'Could not refresh the briefing. Showing the last one.' : 'Could not load the briefing.' }} {{ briefing.error }}.</p>

    <template v-if="data">
      <section v-for="s in sections" :id="`briefing-${s.id}`" :key="s.id" class="briefing__section" :aria-labelledby="`briefing-${s.id}-h`">
        <div class="briefing__h-row">
          <h3 :id="`briefing-${s.id}-h`" class="briefing__h">{{ s.title }}</h3>
          <dt-link v-if="s.id === 'schedule'" class="briefing__fullday" :href="fullDay" target="_blank" rel="noopener noreferrer">Full day</dt-link>
        </div>

        <div v-if="s.id === 'last_two_weeks' && s.note.kind !== 'not_connected' && orgs.length" class="briefing__grids">
          <briefing-grid v-for="o in orgs" :key="o.org" :org="o" />
        </div>
        <dt-text v-else-if="s.note.kind !== 'rows'" as="p" variant="body-md" tone="secondary" class="briefing__note">{{ s.note.text }}</dt-text>

        <transition-group v-if="s.rows.length && !(s.id === 'last_two_weeks' && orgs.length)" tag="ul" name="brow" class="briefing__rows" :class="`briefing__rows--${s.id}`">
          <briefing-row
            v-for="r in s.rows" :key="r.id" :row="r" :section-id="s.id" :now="data.generatedAt" :tz="data.tz" :limit="limits.agenda_per_meeting || 4"
            @open="id => emit('open', id)" @done="markHoldingDone" @read="markRead"
          />
        </transition-group>
        <dt-button v-if="s.id === 'needs_you' && (s.folded || queueAll)" class="briefing__fold" importance="clear" kind="muted" size="100" :aria-expanded="String(queueAll)" @click="queueAll = !queueAll">{{ queueAll ? 'Show fewer' : `Show ${s.folded} more` }}</dt-button>
      </section>
    </template>

    <!-- The past-year chart is its own part of the panel, not a section: the sections the panel shows are a setting, and this one always shows when the server has it. -->
    <section v-if="data && year" class="briefing__section briefing__year" aria-label="GitHub, past year">
      <h3 class="briefing__h">GitHub, past year</h3>
      <briefing-grid :year="year" />
    </section>

    <section v-if="data" class="briefing__section briefing__sources" aria-label="Sources">
      <h3 class="briefing__h">Sources</h3>
      <ul class="briefing__sourcelist">
        <li v-for="s in sources" :key="s.source" :class="{ 'briefing__source--stale': s.stale }">
          <dt-text as="span" variant="body-sm"  tone="secondary"><strong>{{ s.label }}</strong> {{ s.text }}</dt-text>
        </li>
      </ul>
    </section>

    <section class="briefing__section briefing__input" aria-label="Tell me anything">
      <dt-input id="briefing-text" v-model="text" type="textarea" rows="3" label="Tell me anything." placeholder="A thought, a follow-up or a reminder goes to Holding. A note about an effort goes to that effort." @keydown="onKey" />
      <div class="briefing__send">
        <dt-button importance="primary" size="200" :disabled="!text.trim() || briefing.sending" @click="send">Send</dt-button>
        <dt-text as="span" variant="body-sm" tone="secondary" role="status" class="briefing__sent">{{ briefing.sent }}</dt-text>
      </div>
    </section>
  </div>
</template>
