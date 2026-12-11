<script setup>
// Archived: cards you chose not to move forward with. Not Done. A reply or update marks a card here with "New activity" but never brings it back; only Restore does.
import { computed } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { server, streamById, ui, visible } from '../../store.js';
import { stamp } from '../../lib/clock.js';
import { archivedNote } from '../../lib/archivedNote.js';

const emit = defineEmits(['open', 'restore']);

const all = computed(() => server.value.board.cards.filter(c => c.archived && !c.collapsedInto).sort((a, b) => (String(a.archived.at) === String(b.archived.at) ? (a.id < b.id ? -1 : 1) : String(b.archived.at) < String(a.archived.at) ? -1 : 1)));
const shown = computed(() => all.value.filter(visible));
const empty = computed(() => (all.value.length ? 'No matches' : 'Nothing archived.'));
const streamName = c => (streamById.value[c.stream] || { name: c.stream }).name;
</script>

<template>
  <main id="archived" class="archived" aria-label="Archived cards">
    <p class="archived__intro">Cards you chose not to move forward with. They are hidden from the board and do not count as Waiting or Done. A new reply or update marks a card here but never brings it back; only Restore does.</p>
    <article v-for="c in shown" :key="c.id" class="arow" :class="{ 'arow--selected': ui.sel === c.id }" :data-arow="c.id">
      <div class="arow__main">
        <h3 class="arow__title"><button type="button" class="arow__open" :data-open="c.id" :title="c.title" @click="emit('open', c.id, $event.currentTarget)">{{ c.title }}</button></h3>
        <p v-if="archivedNote(c.archived)" class="arow__note">{{ archivedNote(c.archived) }}</p>
        <div class="arow__meta">
          <span class="stream-tag">{{ streamName(c) }}</span>
          <span>Archived {{ stamp(c.archived.at) }}</span>
          <span v-if="c.archived.newActivity" class="newact" title="A reply or update arrived after you archived it. It stays archived until you restore it.">New activity</span>
        </div>
      </div>
      <dt-button importance="outlined" size="100" :data-restore="c.id" @click="emit('restore', c.id)">Restore</dt-button>
    </article>
    <p v-if="!shown.length" class="empty">{{ empty }}</p>
  </main>
</template>
