<script setup>
// One stream as two table rows: the summary row (one line per cell) and a detail row, hidden until expanded, that spans every column.
import { computed } from 'vue';
import { DtBadge, DtButton } from '@dialpad/dialtone-vue';
import { DtIconChevronDown, DtIconChevronUp } from '@dialpad/dialtone-icons/vue';
import { activeCards, agentOf, live } from '../../store.js';
import { day } from '../../lib/clock.js';
import { md } from '../../lib/views/md.js';
import { sOpen } from '../../lib/views/state.js';
import { isWaitingOnYou } from '../../lib/stages.js';

const props = defineProps({ stream: { type: Object, required: true } });
const emit = defineEmits(['show', 'chat']);

const BADGE = { active: 'positive', blocked: 'critical' }; // paused and done use the default badge (4177's "subtle" has no styles of its own)
const COLS = 7;

const s = computed(() => props.stream);
const counts = computed(() => {
  const n = { waiting: 0, building: 0, responding: 0, open: 0 };
  activeCards.value.forEach(c => {
    if (c.stream !== s.value.id) return;
    if (isWaitingOnYou(c)) n.waiting += 1;
    if (c.activity === 'working') n.building += 1;
    if (c.activity === 'chief-replying') n.responding += 1;
    if (c.col !== 'done') n.open += 1;
  });
  return n;
});
// a lead terminal (or a card's terminal) in this stream that hc says is working right now
const working = computed(() => {
  const ags = live.value.agents || {}, st = s.value;
  if (st.lead && st.lead.terminal && ags[st.lead.terminal] && ags[st.lead.terminal].state === 'working') return st.lead.name || st.lead.terminal;
  let w = null;
  activeCards.value.forEach(c => { if (!w && c.stream === st.id && agentOf(c) && agentOf(c).state === 'working') w = agentOf(c).name || c.terminal; });
  return w;
});
const status = computed(() => s.value.status || 'no file');
const liveStatus = computed(() => /^(active|blocked)$/.test(s.value.status || ''));
const stale = computed(() => liveStatus.value && s.value.staleDays >= 7);
const staleClass = computed(() => (!liveStatus.value || s.value.staleDays == null ? '' : s.value.staleDays > 14 ? 'srow__stale--bad' : s.value.staleDays > 7 ? 'srow__stale--warn' : ''));
const lead = computed(() => (s.value.lead ? s.value.lead.name + (s.value.lead.terminal ? ` (${s.value.lead.terminal})` : '') : 'No lead terminal'));
const open = computed(() => !!sOpen[s.value.id]);
const detailId = computed(() => `sdet-${s.value.id}`);
const now = computed(() => s.value.now || []);
const queue = computed(() => s.value.queue || []);
const waits = computed(() => s.value.waiting || []);
const nowNone = computed(() => (working.value ? `Working: ${working.value}` : 'Nothing running'));
const upNone = computed(() => s.value.queueNote || (s.value.migrated ? 'Nothing queued' : 'Not listed yet'));
const queueTitle = i => i.title || i.key || '';
</script>

<template>
  <tr class="srow" :class="[`srow--${status.replace(/\s/g, '-')}`, { 'srow--open': open }]" :data-stream-row="s.id">
    <th scope="row" class="srow__name">
      <div class="srow__head">
        <dt-button class="srow__more" importance="clear" kind="muted" size="100" circle :data-smore="s.id" :aria-expanded="String(open)" :aria-controls="detailId" :aria-label="`Details for ${s.name}`" @click="sOpen[s.id] = !open">
          <template #startIcon="{ iconSize }"><dt-icon-chevron-up v-if="open" :size="iconSize" /><dt-icon-chevron-down v-else :size="iconSize" /></template>
        </dt-button>
        <span class="srow__id">
          <button type="button" class="srow__open" :data-sshow="s.id" title="Show this stream's cards on the board" @click="emit('show', s.id)">{{ s.name }}</button>
          <span class="srow__group">{{ s.group }}</span>
          <span v-if="!open" class="srow__tldr d-truncate" :title="s.description || ''">{{ s.description || '' }}</span>
          <span v-if="(s.missing || []).length" class="srow__missing" :title="`This stream file has no ${s.missing.join(', ')}`">Missing: {{ s.missing.join(', ') }}</span>
        </span>
      </div>
    </th>
    <td class="srow__wait">
      <span class="spv-row">
        <span class="cnt" :class="{ 'cnt--wait': counts.waiting }">{{ counts.waiting }} waiting</span>
        <span v-if="waits[0]" class="spv d-truncate" :title="waits[0]">{{ waits[0] }}</span>
      </span>
    </td>
    <td><dt-badge class="srow__status" :type="BADGE[s.status] || 'default'">{{ status }}</dt-badge></td>
    <td class="srow__nowc">
      <span v-if="now.length" class="spv-row"><span class="spv d-truncate" :title="now[0]">{{ now[0] }}</span><span v-if="now.length > 1" class="spv-more">+{{ now.length - 1 }}</span></span>
      <span v-else class="spv d-truncate" :class="{ 'spv--none': !working }" :title="nowNone">{{ nowNone }}</span>
    </td>
    <td class="srow__next"><span class="spv d-truncate" :class="{ 'spv--none': !s.next }" :title="s.next || 'Not set'">{{ s.next || 'Not set' }}</span></td>
    <td class="srow__up">
      <span v-if="queue.length" class="spv-row"><strong class="spv-more">{{ queue.length }} queued</strong><span class="spv d-truncate" :title="queueTitle(queue[0])">{{ queueTitle(queue[0]) }}</span></span>
      <span v-else class="spv spv--none d-truncate" :title="upNone">{{ upNone }}</span>
    </td>
    <td class="srow__date" :class="staleClass" title="Stream file updated">{{ s.date ? day(s.date) : '' }}<template v-if="stale">{{ ' ' }}<span class="srow__stale">{{ s.staleDays }}d</span></template></td>
  </tr>
  <tr :id="detailId" class="srow__detailrow" :hidden="!open">
    <td :colspan="COLS">
      <div v-if="open" class="srow__detail">
        <dl class="facts">
          <dt>Waiting on</dt>
          <dd>
            <ul v-if="waits.length > 1" class="srow__list"><li v-for="(l, i) in waits" :key="i">{{ l }}</li></ul>
            <template v-else>{{ waits[0] || 'Nobody listed.' }}</template>
          </dd>
          <dt>Now</dt>
          <dd>
            <ul v-if="now.length > 1" class="srow__list"><li v-for="(l, i) in now" :key="i">{{ l }}</li></ul>
            <template v-else>{{ now[0] || nowNone }}</template>
          </dd>
          <dt>Next</dt>
          <dd v-html="md(s.next || 'Not set.')" />
          <dt>Upcoming</dt>
          <dd>
            <ul v-if="queue.length > 1" class="srow__list">
              <li v-for="(i, k) in queue" :key="k"><strong>{{ i.key || 'No ticket' }}</strong> {{ i.title }}<template v-if="i.kind">{{ ' ' }}<span class="srow__kind">{{ i.kind }}</span></template><template v-if="i.needs">{{ ' ' }}<span class="srow__needs">{{ i.needs }}</span></template></li>
            </ul>
            <template v-else-if="queue.length"><strong>{{ queue[0].key || 'No ticket' }}</strong> {{ queue[0].title }}<template v-if="queue[0].kind">{{ ' ' }}<span class="srow__kind">{{ queue[0].kind }}</span></template><template v-if="queue[0].needs">{{ ' ' }}<span class="srow__needs">{{ queue[0].needs }}</span></template></template>
            <template v-else>{{ s.queueNote || (s.migrated ? 'Nothing queued.' : 'Not listed yet.') }}</template>
            <p v-if="s.queueNote && queue.length" class="srow__needs">{{ s.queueNote }}</p>
          </dd>
          <dt>About</dt>
          <dd>{{ s.description || 'No description.' }}</dd>
          <dt>Where it stands</dt>
          <dd v-html="md(s.stand || 'Nothing written yet.')" />
          <template v-if="s.done && s.done.length">
            <dt>Done lately</dt>
            <dd><ul class="srow__list"><li v-for="(l, i) in s.done" :key="i">{{ l.replace(/^Done /, '') }}</li></ul></dd>
          </template>
          <dt>Ticket order</dt>
          <dd v-html="md(s.tickets || 'None listed.')" />
          <dt>Lead</dt>
          <dd>{{ lead }}</dd>
        </dl>
        <div class="send-row">
          <dt-button importance="outlined" size="100" :data-sshow="s.id" @click="emit('show', s.id)">Show {{ counts.open }} open cards</dt-button>
          <dt-button importance="outlined" size="100" :data-schat="s.id" @click="emit('chat', s.id, $event.currentTarget)">Message the lead</dt-button>
        </div>
      </div>
    </td>
  </tr>
</template>
