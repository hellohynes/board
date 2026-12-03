<script setup>
// The answer form of a plain waiting card: one option (radio), optional notes, files, Send answer. Then your last answer and how it was delivered.
// The pick and the notes are drafts (lib/draftsSync.js, also in localStorage), so a state push or a reload never clears them. Payload: see sendOption in lib/forms.js.
import { computed, ref, watch } from 'vue';
import { DtBadge, DtButton, DtInput, DtRadio, DtRadioGroup, DtStack } from '@dialpad/dialtone-vue';
import { inboxAll } from '../../store.js';
import { draftOf, retry, sendOption, targetLabel } from '../../lib/forms.js';
import { draftLine } from '../../lib/draftsSync.js';
import { dropKey } from '../../lib/attachments.js';
import { stamp } from '../../lib/clock.js';
import Markdown from './Markdown.vue';
import AttachExtras from './AttachExtras.vue';
import AttItems from './AttItems.vue';
import SendLine from './SendLine.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true } });
const dr = computed(() => draftOf(props.card.id));
const zone = computed(() => `answer:${props.card.id}`);
const last = computed(() => { const all = inboxAll('answer').filter(r => r.cardId === props.card.id); return all[all.length - 1] || null; });
const status = ref(''), warn = ref(false);
watch(() => [dr.value.opt, dr.value.note], () => { status.value = ''; warn.value = false; });
const line = draftLine(computed(() => !!dr.value.opt || !!dr.value.note.trim()), status, warn);
function submit() { const w = sendOption(props.card); warn.value = !!w; status.value = w || ''; }
</script>

<template>
  <form id="answer-form" :data-att-zone="zone" :class="{ 'is-drop': dropKey === zone }" novalidate @submit.prevent="submit">
    <dt-radio-group v-model="dr.opt" name="opt" legend="Your answer">
      <div v-for="o in card.drawer.options" :key="o.id" class="opt">
        <dt-radio :value="o.id" name="opt">
          <dt-stack direction="row" align="center" gap="100" as="span"><hl :text="o.label" /><dt-badge v-if="card.drawer.recommended === o.id">Recommended</dt-badge></dt-stack>
          <template #description><markdown :text="o.detail" /></template>
        </dt-radio>
      </div>
    </dt-radio-group>
    <dt-input v-model="dr.note" type="textarea" rows="3" label="Notes (optional)" placeholder="Anything the agent should know" />
    <attach-extras :zone-key="zone" />
    <p v-if="card.route" class="muted route-note">{{ card.route.note }}</p>
    <div class="send-row"><dt-button type="submit">Send answer</dt-button><send-line :text="line.text" :warn="line.warn" /></div>
    <div v-if="last" id="answer-last" class="att-sent">
      <span class="att-sent__label">Your last answer · {{ stamp(last.at) }}</span>
      <div class="answer-last__body">
        <strong v-if="last.option">{{ last.option.label }}</strong>
        <markdown v-if="last.text" :text="last.text" />
        <att-items v-if="last.files.length" :files="last.files" />
      </div>
      <div class="send-row">
        <span v-if="last.status === 'sent'" class="send-status">Sent to {{ targetLabel(last) }}</span>
        <span v-else-if="last.status === 'sending'" class="send-status">Sending…</span>
        <template v-else>
          <span class="send-status send-status--warn">Failed to send. {{ last.error || '' }} Saved in the inbox.</span>
          <dt-button importance="outlined" size="100" type="button" :data-retry="last.clientId" @click="retry(last.clientId)">Retry</dt-button>
        </template>
      </div>
    </div>
  </form>
</template>
