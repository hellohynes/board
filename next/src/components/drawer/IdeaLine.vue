<script setup>
// One idea as one line in the effort drawer: title (cut with an ellipsis), status badge, and its small action buttons (the `actions` slot).
// Clicking the title expands the row: the full title, the note, the chief's evaluation and the delivery line show only then.
import { ref } from 'vue';
import { DtBadge } from '@dialpad/dialtone-vue';
import { DtIconChevronDown, DtIconChevronRight } from '@dialpad/dialtone-icons/vue';
import Markdown from './Markdown.vue';

defineProps({
  idea: { type: Object, required: true },
  badge: { type: Object, required: true }, // { label, props } for the status badge
  delivery: { type: String, default: '' },
});
const open = ref(false);
</script>

<template>
  <li class="idea-line">
    <div class="idea-line__row">
      <button type="button" class="idea-line__toggle" :aria-expanded="open" :title="idea.title" data-idea-toggle @click="open = !open">
        <dt-icon-chevron-down v-if="open" size="200" class="idea-line__chev" />
        <dt-icon-chevron-right v-else size="200" class="idea-line__chev" />
        <span class="idea-line__title" :class="{ 'idea-line__title--wrap': open }">{{ idea.title }}</span>
      </button>
      <dt-badge v-bind="badge.props" data-idea-status>{{ badge.label }}</dt-badge>
      <span class="idea-line__actions" role="group" :aria-label="`Actions for ${idea.title}`"><slot name="actions" /></span>
    </div>
    <div v-if="open" class="idea-line__more" data-idea-more>
      <p v-if="idea.note" class="idea-line__note">{{ idea.note }}</p>
      <div v-if="idea.evaluation" class="idea-line__eval" data-idea-evaluation>
        <p class="idea-line__h muted">The chief's evaluation</p>
        <markdown :text="idea.evaluation" />
      </div>
      <p v-if="delivery" class="idea-line__h muted" data-idea-delivery>{{ delivery }}</p>
      <p v-if="!idea.note && !idea.evaluation && !delivery" class="idea-line__h muted">No note yet.</p>
    </div>
  </li>
</template>
