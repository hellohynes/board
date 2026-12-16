<script setup>
// One line of the briefing. Four shapes: a Queue row (the effort's name and a count; the whole row opens its card), a meeting
// (its time in a left column, its title; the Potential agenda, up to four cited bullets, opens on click), a person (avatar, name, source, place and time, what they wrote, Mark as read)
// and the plain line of the sections that are switched off for now. Nothing here sends anything: a drafted reply is only shown and copied,
// and a link only opens its target.
import { computed, ref } from 'vue';
import { DtButton, DtLink, DtText } from '@dialpad/dialtone-vue';
import { DtIconChevronDown } from '@dialpad/dialtone-icons/vue';
import { agendaBullets, agoText, capFirst, cardIdFromHref, dateLine, isLong, meetingWhen } from '../../lib/briefing.js';
import { copyToClipboard } from '../../lib/copy.js';
import { rowFreshness } from '../../lib/sourceHealth.js';
import BriefingAvatar from './BriefingAvatar.vue';

const props = defineProps({
  row: { type: Object, required: true },
  sectionId: { type: String, required: true },
  now: { type: String, default: '' }, // the briefing's own time: day words for meetings follow it
  tz: { type: String, default: 'America/New_York' },
  limit: { type: Number, default: 4 },
});
const emit = defineEmits(['open', 'done', 'read']);

const origin = window.location.origin;
const open = ref(false), draftOpen = ref(false), copied = ref(false), saidOpen = ref(false), moreText = ref(false);
const detailId = computed(() => `brow-detail-${props.row.id.replace(/[^\w-]/g, '_')}`);
const person = computed(() => props.row.person || null);
const meeting = computed(() => props.row.meeting || null);
const when = computed(() => (meeting.value ? meetingWhen(meeting.value, props.now, props.tz) : null));
const bullets = computed(() => (meeting.value ? agendaBullets(props.row, props.limit) : []));
const isNeed = computed(() => props.sectionId === 'needs_you');
const detail = computed(() => (meeting.value ? null : props.row.detail));
const hasDetail = computed(() => !!detail.value && !!(detail.value.summary || (detail.value.items || []).length));
// A plain line with a link is a link; a plain line with detail and no link is opened by clicking its text. The caret works on either.
const textOpens = computed(() => hasDetail.value && !props.row.href);
const subject = computed(() => (isNeed.value || props.sectionId === 'milestones' ? capFirst(props.row.subject) : props.row.subject));
const cardOf = href => cardIdFromHref(href, origin);
const draft = computed(() => (props.row.action && props.row.action.kind === 'draft_reply' ? props.row.action.draft : null));
// What the person wrote: the newest message whole (clamped to a few lines until "Show more"), and the earlier ones behind "Earlier messages".
const message = computed(() => props.row.message || props.row.rest);
const clamped = computed(() => isLong(message.value));
const earlier = computed(() => (person.value && props.row.detail ? (props.row.detail.items || []).filter(it => it.quote).slice(1) : []));
const ago = computed(() => (props.row.latestAt && props.now ? agoText(props.row.latestAt, props.now) : ''));
// The app link (Slack, Linear) opens the desktop app; the web link stays as "Open in browser". No target: a custom scheme in a new tab leaves a blank one.
const appHref = computed(() => props.row.appHref || null);
const saidWhen = at => (at ? dateLine(Date.parse(at), props.tz) : '');
// How fresh the row's sources are: a small "as of 10:02 AM", or, when a source could not be checked, the row is dimmed and says so.
const freshness = computed(() => rowFreshness(props.row.fresh, props.tz, props.now ? Date.parse(props.now) : Date.now()));
const openLabel = computed(() => (props.row.action && props.row.action.kind === 'open' && props.row.action.label) || 'Open');

// Board cards open in this page's drawer; every other link opens in a new tab.
function follow(e, href) {
  const id = cardOf(href);
  if (!id) return;
  e.preventDefault(); emit('open', id);
}
const ext = href => (cardOf(href) ? {} : { target: '_blank', rel: 'noopener noreferrer' });
function copy() {
  copyToClipboard(draft.value).then(() => { copied.value = true; setTimeout(() => { copied.value = false; }, 1600); });
}
</script>

<template>
  <li v-if="isNeed" class="brow brow--queue" :data-row="row.id" :data-org="row.org || undefined">
    <!-- a Queue row: the effort's name, a count on the right; the whole row opens its card (or its source, when there is no card) -->
    <component :is="row.href ? 'a' : 'div'" class="brow__queue" :href="row.href || undefined" v-bind="row.href ? ext(row.href) : {}" @click="row.href && follow($event, row.href)">
      <dt-text as="span" variant="body-md" class="brow__queue-name"><strong class="brow__subject">{{ subject }}</strong></dt-text>
      <dt-text v-if="row.count" as="span" variant="body-sm" tone="secondary" class="brow__queue-count">{{ row.count }}</dt-text>
    </component>
  </li>

  <li v-else-if="meeting" class="brow brow--meeting" :class="{ 'brow--open': open }" :data-row="row.id" :data-org="row.org || undefined">
    <!-- a meeting: the time in its own column, then one small row: the org square (a chevron on hover), the title. Clicking the row opens its Potential agenda. -->
    <div class="brow__when"><span class="brow__time">{{ when.time }}</span><span v-if="when.day" class="brow__day">{{ when.day }}</span></div>
    <div class="brow__what">
      <div class="brow__mhead" @click="open = !open">
        <button type="button" class="brow__mark" :aria-expanded="String(open)" :aria-controls="detailId" :aria-label="`${open ? 'Hide' : 'Show'} the potential agenda for ${row.subject}`" @click.stop="open = !open">
          <span class="brow__square" aria-hidden="true" />
          <dt-icon-chevron-down size="200" class="brow__chev" :class="{ 'brow__chev--closed': !open }" />
        </button>
        <dt-text as="p" variant="body-md" class="brow__title">
          <a v-if="row.href" class="brow__link" :href="row.href" v-bind="ext(row.href)" @click.stop="follow($event, row.href)"><strong class="brow__subject">{{ row.subject }}</strong></a>
          <strong v-else class="brow__subject">{{ row.subject }}</strong>
        </dt-text>
      </div>
      <div v-show="open" :id="detailId" class="brow__potential">
        <p class="brow__potential-h">Potential agenda</p>
        <ul v-if="bullets.length" class="brow__agenda" :aria-label="`Agenda for ${row.subject}`">
          <li v-for="(b, i) in bullets" :key="i">
            {{ b.text }}
            <span v-if="b.source" class="brow__cite">
              <dt-link v-if="b.url" tone="muted" :href="b.url" v-bind="ext(b.url)" @click="follow($event, b.url)">{{ b.source }}</dt-link>
              <template v-else>{{ b.source }}</template>
            </span>
          </li>
        </ul>
        <dt-text v-else as="p" variant="body-md" tone="secondary" class="brow__none">Nothing to prepare</dt-text>
      </div>
    </div>
  </li>

  <li v-else-if="person" class="brow brow--person" :class="{ 'brow--unchecked': freshness && freshness.dim }" :data-row="row.id" :data-org="row.org || undefined">
    <!-- a person: who and where and when, what they wrote, then what the reader can do -->
    <briefing-avatar class="brow__avatar" :name="person.name" :src="person.avatar" />
    <div class="brow__what">
      <p class="brow__who"><strong class="brow__subject">{{ person.name }}</strong> <span class="brow__where">{{ person.where }}<template v-if="ago"> · {{ ago }}</template></span></p>
      <dt-text as="p" variant="body-md" class="brow__says" :class="{ 'brow__says--clamped': clamped && !moreText }">{{ message }}</dt-text>
      <p v-if="freshness && freshness.text" class="brow__fresh" :class="{ 'brow__fresh--warn': freshness.warn }" :role="freshness.warn ? 'status' : undefined">{{ freshness.text }}</p>
      <button v-if="clamped" type="button" class="brow__act brow__more" :aria-expanded="String(moreText)" @click="moreText = !moreText">{{ moreText ? 'Show less' : 'Show more' }}</button>
      <div class="brow__actions">
        <dt-button importance="outlined" kind="muted" size="100" :aria-label="`Mark as read: ${person.name}`" @click="emit('read', row)">Mark as read</dt-button>
        <button v-if="draft" type="button" class="brow__act" :aria-expanded="String(draftOpen)" :aria-controls="`${detailId}-draft`" @click="draftOpen = !draftOpen">{{ draftOpen ? 'Hide the draft' : 'Draft a reply' }}</button>
        <button v-if="earlier.length" type="button" class="brow__act" :aria-expanded="String(saidOpen)" :aria-controls="`${detailId}-said`" @click="saidOpen = !saidOpen">{{ saidOpen ? 'Hide earlier messages' : `Earlier messages (${earlier.length})` }}</button>
        <dt-link v-if="appHref" :tone="draft ? 'muted' : null" :href="appHref">{{ draft ? 'Open' : openLabel }}</dt-link>
        <dt-link v-if="row.href" :tone="draft || appHref ? 'muted' : null" :href="row.href" v-bind="ext(row.href)" @click="follow($event, row.href)">{{ appHref ? 'Open in browser' : draft ? 'Open' : openLabel }}</dt-link>
        <dt-text v-if="person.noReplyNeeded" as="span" variant="body-sm" tone="secondary">No reply needed</dt-text>
      </div>
      <div v-if="earlier.length && saidOpen" :id="`${detailId}-said`" class="brow__said">
        <figure v-for="(it, i) in earlier" :key="i" class="brow__quote">
          <figcaption class="brow__quote-head">{{ it.who }} · {{ it.where }}<template v-if="it.at"> · {{ saidWhen(it.at) }}</template></figcaption>
          <blockquote class="brow__quote-text">{{ it.quote }}</blockquote>
        </figure>
      </div>
      <div v-if="draft && draftOpen" :id="`${detailId}-draft`" class="brow__draft">
        <p class="brow__draft-text">{{ draft }}</p>
        <dt-button importance="outlined" kind="muted" size="100" @click="copy">{{ copied ? 'Copied' : 'Copy' }}</dt-button>
        <dt-text as="span" variant="body-sm" tone="secondary">A draft only. Nothing is sent.</dt-text>
      </div>
    </div>
  </li>

  <li v-else class="brow" :data-row="row.id" :data-org="row.org || undefined">
    <!-- the plain line: milestones, what I am pushing on, Holding -->
    <div class="brow__line">
      <button v-if="hasDetail" type="button" class="brow__caret" :aria-expanded="String(open)" :aria-controls="detailId" :aria-label="open ? 'Hide detail' : 'Show detail'" @click="open = !open">
        <dt-icon-chevron-down size="200" class="brow__chev" :class="{ 'brow__chev--closed': !open }" />
      </button>
      <span v-else class="brow__caret" aria-hidden="true" />
      <div class="brow__what">
        <dt-text as="p" variant="body-md" class="brow__text">
          <button v-if="textOpens" type="button" class="brow__link" :aria-expanded="String(open)" :aria-controls="detailId" @click="open = !open"><strong class="brow__subject">{{ subject }}</strong>{{ row.rest }}</button>
          <a v-else-if="row.href" class="brow__link" :href="row.href" v-bind="ext(row.href)" @click="follow($event, row.href)"><strong class="brow__subject">{{ subject }}</strong>{{ row.rest }}</a>
          <template v-else><strong class="brow__subject">{{ subject }}</strong>{{ row.rest }}</template>
          <span v-if="sectionId === 'milestones' && row.mine" class="brow__mine"> · yours</span>
          <span v-if="(row.refs || []).length" class="brow__refs">
            <template v-for="ref_ in row.refs" :key="ref_.label">
              <dt-link v-if="ref_.url" tone="muted" class="brow__ref" :href="ref_.url" v-bind="ext(ref_.url)" @click="follow($event, ref_.url)">{{ ref_.label }}</dt-link>
              <span v-else class="brow__ref">{{ ref_.label }}</span>
            </template>
          </span>
        </dt-text>
        <div v-if="sectionId === 'holding'" class="brow__actions">
          <dt-button importance="outlined" kind="muted" size="100" :aria-label="`Done: ${row.subject}`" @click="emit('done', row)">Done</dt-button>
        </div>
        <div v-if="hasDetail" v-show="open" :id="detailId" class="brow__detail">
          <p v-if="detail.summary" class="brow__summary">{{ detail.summary }}</p>
          <ul v-if="(detail.items || []).length" class="brow__items">
            <li v-for="(it, i) in detail.items" :key="i">
              <dt-link v-if="it.url" :href="it.url" v-bind="ext(it.url)" @click="follow($event, it.url)">{{ it.text }}</dt-link>
              <template v-else>{{ it.text }}</template>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </li>
</template>
