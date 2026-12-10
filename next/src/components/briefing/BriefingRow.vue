<script setup>
// One line of the briefing, written as a sentence: the subject in bold, then the rest. Nothing here sends anything:
// a drafted reply is only shown and copied, and a link only opens its target.
import { computed, ref } from 'vue';
import { DtButton, DtLink, DtText } from '@dialpad/dialtone-vue';
import { DtIconChevronDown } from '@dialpad/dialtone-icons/vue';
import { agendaBullets, cardIdFromHref, subjectLine } from '../../lib/briefing.js';
import { copyToClipboard } from '../../lib/copy.js';
import BriefingAvatar from './BriefingAvatar.vue';

const props = defineProps({
  row: { type: Object, required: true },
  sectionId: { type: String, required: true },
  now: { type: String, default: '' }, // the briefing's own time: day words for meetings follow it
  tz: { type: String, default: 'America/New_York' },
  limit: { type: Number, default: 4 },
});
const emit = defineEmits(['open', 'done']);

const origin = window.location.origin;
const open = ref(false), draftOpen = ref(false), copied = ref(false);
const detailId = computed(() => `brow-detail-${props.row.id.replace(/[^\w-]/g, '_')}`);
const person = computed(() => props.row.person || null);
const bullets = computed(() => (props.row.meeting ? agendaBullets(props.row, props.limit) : []));
const detail = computed(() => (props.row.meeting ? null : props.row.detail));
const hasDetail = computed(() => !!detail.value && !!(detail.value.summary || (detail.value.items || []).length));
// A row with a link is a link; a row with detail and no link is opened by clicking its text. The caret works on either.
const textOpens = computed(() => hasDetail.value && !props.row.href && !person.value);
const subject = computed(() => (person.value ? person.value.name : subjectLine(props.row, props.now, props.tz)));
const cardOf = href => cardIdFromHref(href, origin);
const draft = computed(() => (props.row.action && props.row.action.kind === 'draft_reply' ? props.row.action.draft : null));
const openLabel = computed(() => (props.row.action && props.row.action.kind === 'open' && props.row.action.label) || 'Open link');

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
  <li class="brow" :data-row="row.id" :data-org="row.org || undefined" :class="{ 'brow--person': person }">
    <div class="brow__line">
      <button v-if="hasDetail" type="button" class="brow__caret" :aria-expanded="String(open)" :aria-controls="detailId" :aria-label="open ? 'Hide detail' : 'Show detail'" @click="open = !open">
        <dt-icon-chevron-down size="200" class="brow__chev" :class="{ 'brow__chev--closed': !open }" />
      </button>
      <span v-else class="brow__caret" aria-hidden="true" />
      <briefing-avatar v-if="person" class="brow__avatar" :name="person.name" :src="person.avatar" />
      <div class="brow__main">
        <dt-text as="p" variant="body-md" class="brow__text">
          <template v-if="person">
            <strong class="brow__subject">{{ subject }}</strong>
            <span class="brow__where">{{ ' ' + person.where }}</span>
            <span>{{ ' ' + row.rest.trim() }}</span>
          </template>
          <button v-else-if="textOpens" type="button" class="brow__link" :aria-expanded="String(open)" :aria-controls="detailId" @click="open = !open"><strong class="brow__subject">{{ subject }}</strong>{{ row.rest }}</button>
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

        <ul v-if="bullets.length" class="brow__agenda" :aria-label="`Agenda for ${row.subject}`">
          <li v-for="(b, i) in bullets" :key="i">
            <dt-link v-if="b.url" :href="b.url" v-bind="ext(b.url)" @click="follow($event, b.url)">{{ b.text }}</dt-link>
            <template v-else>{{ b.text }}</template>
          </li>
        </ul>

        <div v-if="person || sectionId === 'holding'" class="brow__actions">
          <template v-if="person">
            <dt-button v-if="draft" importance="outlined" kind="muted" size="100" :aria-expanded="String(draftOpen)" :aria-controls="`${detailId}-draft`" @click="draftOpen = !draftOpen">{{ draftOpen ? 'Hide the draft' : 'Draft a reply' }}</dt-button>
            <dt-link v-if="row.href && (draft || openLabel)" :tone="draft ? 'muted' : null" :href="row.href" v-bind="ext(row.href)" @click="follow($event, row.href)">{{ draft ? 'Open' : openLabel }}</dt-link>
            <dt-text v-if="person.noReplyNeeded" as="span" variant="body-sm" tone="secondary">No reply needed</dt-text>
          </template>
          <dt-button v-if="sectionId === 'holding'" importance="outlined" kind="muted" size="100" :aria-label="`Done: ${row.subject}`" @click="emit('done', row)">Done</dt-button>
        </div>

        <div v-if="draft && draftOpen" :id="`${detailId}-draft`" class="brow__draft">
          <p class="brow__draft-text">{{ draft }}</p>
          <dt-button importance="outlined" kind="muted" size="100" @click="copy">{{ copied ? 'Copied' : 'Copy' }}</dt-button>
          <dt-text as="span" variant="body-sm" tone="secondary">A draft only. Nothing is sent.</dt-text>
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
