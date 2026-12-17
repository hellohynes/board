<script setup>
// Organize: the efforts sorted into areas (GET /api/organize), with the changes a person can make from this page: an effort's area and tags, merging two
// efforts, putting a loose card in an effort, and Keep, Park or Close on a quiet one. Every change is a logged operation with an Undo (lib/organizeApi.js);
// the page reads again whenever the board's operation count moves, which includes Undo.
import { computed, onMounted, ref, watch } from 'vue';
import { ui } from '../../store.js';
import { loadOrganize } from '../../lib/organizeApi.js';
import { SAVED_NOTE, targetsOf } from '../../lib/organize.js';
import OrganizeCard from './OrganizeCard.vue';
import OrganizeRow from './OrganizeRow.vue';
import './organize.css';

const data = ref(null);
const failed = ref('');

async function load() {
  try {
    const j = await loadOrganize();
    if (j.ok) { data.value = j; failed.value = ''; } else failed.value = j.error || 'The board could not build the sorting.';
  } catch { failed.value = 'Could not reach the board server.'; }
}
onMounted(load);
watch(() => ui.opsRev, load);

const areaChoices = computed(() => (data.value ? data.value.areas.map(a => ({ value: a.id, label: a.name })) : []));
const targets = computed(() => (data.value ? targetsOf(data.value.areas) : []));
</script>

<template>
  <main id="organize" class="organize" aria-label="Organize">
    <p class="organize__note">{{ SAVED_NOTE }}</p>
    <p v-if="failed" class="organize__warn" role="alert">{{ failed }}</p>
    <p v-else-if="!data" class="empty">Loading...</p>
    <template v-else>
      <ul class="ocounts" aria-label="Counts">
        <li><b>{{ data.counts.efforts }}</b> efforts</li>
        <li><b>{{ data.counts.noLiveCard }}</b> with no live card</li>
        <li><b>{{ data.counts.quiet }}</b> quiet</li>
        <li><b>{{ data.counts.unplacedCards }}</b> unplaced cards</li>
        <li><b>{{ data.counts.cardsNoStream }}</b> cards with no stream</li>
      </ul>

      <section v-for="a in data.areas" :key="a.id" class="oarea" :data-oarea="a.id" :aria-label="a.name">
        <h2 class="oarea__head">{{ a.name }} <span class="count">{{ a.efforts.length }}</span></h2>
        <p v-if="!a.efforts.length" class="empty empty--small">No efforts here today.</p>
        <ul v-else class="orows">
          <organize-row v-for="e in a.efforts" :key="e.id" :effort="e" :areas="areaChoices" :targets="targets" :quiet-days="data.quietDays" :keep-days="data.keepDays" />
        </ul>
      </section>

      <section class="oarea" data-oarea="nostream" aria-label="No effort and no stream">
        <h2 class="oarea__head">No effort and no stream <span class="count">{{ data.noEffortNoStream.length }}</span></h2>
        <p v-if="!data.noEffortNoStream.length" class="empty empty--small">None.</p>
        <ul v-else class="ocards">
          <organize-card v-for="c in data.noEffortNoStream" :key="c.id" :card="c" :targets="targets" />
        </ul>
      </section>
      <section v-if="data.streamWithoutEffort.length" class="oarea" data-oarea="nomatch" aria-label="Named stream has no effort">
        <h2 class="oarea__head">Names a stream that has no effort <span class="count">{{ data.streamWithoutEffort.length }}</span></h2>
        <ul class="ocards">
          <organize-card v-for="c in data.streamWithoutEffort" :key="c.id" :card="c" :targets="targets" :note="c.stream" />
        </ul>
      </section>
    </template>
  </main>
</template>
