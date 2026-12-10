<script setup>
// The Briefing: the Now view as a written note from a chief of staff (briefing/SPEC.md). It draws what GET /api/briefing sends
// and keeps the reader's place: rows already shown never move, gone rows drop, new rows arrive at the end of their section.
// The only things it can do are tell the briefing something and mark a Holding item done; nothing goes to an outside system.
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { DtButton, DtInput, DtText } from '@dialpad/dialtone-vue';
import { clock } from '../../lib/clock.js';
import { sectionNote } from '../../lib/briefing.js';
import { briefing, markHoldingDone, sendInput, watchBriefing } from '../../lib/briefingStore.js';
import BriefingGrid from '../briefing/BriefingGrid.vue';
import BriefingRow from '../briefing/BriefingRow.vue';
import '../briefing/briefing.css';

const emit = defineEmits(['open']);
const text = ref('');
const data = computed(() => briefing.data);
const sections = computed(() => (data.value ? data.value.sections : []).map(s => ({ ...s, note: sectionNote(s) })));
// Two columns on a wide window: the first three sections, then the rest. A section never changes column.
const columns = computed(() => [sections.value.slice(0, 3), sections.value.slice(3)]);
const orgs = computed(() => (data.value && data.value.lastTwoWeeks ? data.value.lastTwoWeeks.orgs || [] : []));
const limits = computed(() => (data.value && data.value.limits) || {});
const updated = computed(() => (data.value ? clock(data.value.generatedAt) : ''));

async function send() { if (await sendInput(text.value)) text.value = ''; }
const onKey = e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } };

let stop = null;
onMounted(() => { stop = watchBriefing(); });
onUnmounted(() => { if (stop) stop(); });
</script>

<template>
  <main id="briefing" class="briefing" aria-label="Briefing">
    <div class="briefing__page">
      <p v-if="!data && !briefing.error" class="briefing__quiet" role="status">Reading the briefing…</p>
      <p v-if="briefing.error" class="briefing__quiet briefing__quiet--warn" role="alert">{{ data ? 'Could not refresh the briefing. Showing the last one.' : 'Could not load the briefing.' }} {{ briefing.error }}.</p>

      <template v-if="data">
        <header class="briefing__head">
          <dt-text as="h2" variant="headline-lg" class="briefing__headline">{{ data.headline.text }}</dt-text>
          <dt-text as="p" variant="body-sm" tone="secondary" class="briefing__asof">Written {{ updated }}</dt-text>
        </header>

        <div class="briefing__cols">
          <div v-for="(col, ci) in columns" :key="ci" class="briefing__col">
            <section v-for="s in col" :id="`briefing-${s.id}`" :key="s.id" class="briefing__section" :aria-labelledby="`briefing-${s.id}-h`">
              <dt-text :id="`briefing-${s.id}-h`" as="h3" variant="headline-md" class="briefing__h">{{ s.title }}</dt-text>

              <div v-if="s.id === 'last_two_weeks' && s.note.kind !== 'not_connected' && orgs.length" class="briefing__grids">
                <briefing-grid v-for="o in orgs" :key="o.org" :org="o" />
              </div>
              <dt-text v-else-if="s.note.kind !== 'rows'" as="p" variant="body-md" tone="secondary" class="briefing__note">{{ s.note.text }}</dt-text>

              <ul v-if="s.rows.length && !(s.id === 'last_two_weeks' && orgs.length)" class="briefing__rows">
                <briefing-row
                  v-for="r in s.rows" :key="r.id" :row="r" :section-id="s.id" :now="data.generatedAt" :tz="data.tz" :limit="limits.agenda_per_meeting || 4"
                  @open="id => emit('open', id)" @done="markHoldingDone"
                />
              </ul>
            </section>
          </div>
        </div>
      </template>

      <section class="briefing__section briefing__input" aria-label="Tell me anything">
        <dt-input id="briefing-text" v-model="text" type="textarea" rows="3" label="Tell me anything." placeholder="A thought, a follow-up or a reminder goes to Holding. A note about an effort goes to that effort." @keydown="onKey" />
        <div class="briefing__send">
          <dt-button importance="primary" size="200" :disabled="!text.trim() || briefing.sending" @click="send">Send</dt-button>
          <dt-text as="span" variant="body-sm" tone="secondary" role="status" class="briefing__sent">{{ briefing.sent }}</dt-text>
        </div>
      </section>
    </div>
  </main>
</template>
