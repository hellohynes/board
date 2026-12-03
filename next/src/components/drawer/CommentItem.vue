<script setup>
// One entry in the card's conversation: who, when, how long the reply took, the delivery state of what you sent, the text and its files.
import { computed } from 'vue';
import Markdown from './Markdown.vue';
import AttItems from './AttItems.vue';
import SendState from './SendState.vue';
import Hl from '../Hl.vue';

const props = defineProps({ m: { type: Object, required: true } });
const cls = computed(() => (props.m.reply ? 'cmt--reply' : props.m.who === 'You' ? 'cmt--you' : ''));
</script>

<template>
  <li class="cmt" :class="cls">
    <div class="cmt__meta">
      <span class="cmt__who"><hl :text="m.who" /></span><span><hl :text="m.at" /></span>
      <span v-if="m.after" class="cmt__after"><hl :text="`replied after ${m.after}`" /></span>
      <send-state :m="m" />
    </div>
    <markdown v-if="m.text" :text="m.text" />
    <att-items v-if="m.files && m.files.length" :files="m.files" />
  </li>
</template>
