<script setup>
// Organize, slice 1: the efforts sorted into the draft areas (organize/draft-areas.json on the server), with card counts and the live cards that
// sit in no effort. Read only: nothing here is saved and no button changes data. GET /api/organize answers in one call.
import { onMounted, reactive, ref } from 'vue';
import { loadOrganize } from '../../lib/organizeApi.js';
import { cardsText, dayText, unplacedText } from '../../lib/organize.js';
import './organize.css';

const data = ref(null);
const failed = ref('');
const open = reactive({}); // effort id -> its unplaced cards are showing

async function load() {
  try {
    const j = await loadOrganize();
    if (j.ok) { data.value = j; failed.value = ''; } else failed.value = j.error || 'The board could not build the sorting.';
  } catch { failed.value = 'Could not reach the board server.'; }
}
onMounted(load);
</script>

<template>
  <main id="organize" class="organize" aria-label="Organize">
    <p class="organize__note">Suggested sorting. Nothing here is saved.</p>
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
          <li v-for="e in a.efforts" :key="e.id" class="orow" :data-oeffort="e.id">
            <div class="orow__line">
              <span class="orow__title">{{ e.title }}</span>
              <span class="orow__id">{{ e.id }}</span>
              <span v-for="t in e.tags" :key="t" class="otag">{{ t }}</span>
              <span v-if="e.state !== 'open'" class="otag otag--state">{{ e.state }}</span>
              <span v-if="e.quiet" class="oquiet" :title="`No card activity for ${data.quietDays} days`">quiet</span>
              <span class="orow__facts">
                <span>{{ cardsText(e) }} cards</span>
                <span>last activity {{ dayText(e.lastActivity) }}</span>
              </span>
              <button v-if="e.unplaced.length" type="button" class="orow__more" :aria-expanded="String(!!open[e.id])" :aria-controls="`oun-${e.id}`" @click="open[e.id] = !open[e.id]">{{ unplacedText(e.unplaced.length) }}</button>
            </div>
            <ol v-if="e.milestones.length" class="omiles" :aria-label="`${e.title} milestones`">
              <li v-for="m in e.milestones" :key="m.id" class="omile">
                <span class="omile__title">{{ m.title }}</span>
                <span class="orow__id">{{ m.id }}</span>
                <span v-if="m.state !== 'open'" class="otag otag--state">{{ m.state }}</span>
                <span class="orow__facts"><span>{{ cardsText(m) }} cards</span></span>
              </li>
            </ol>
            <ul v-if="e.unplaced.length && open[e.id]" :id="`oun-${e.id}`" class="ocards">
              <li v-for="c in e.unplaced" :key="c.id" class="ocard"><span>{{ c.title }}</span><span class="orow__id">{{ c.kind }}</span></li>
            </ul>
          </li>
        </ul>
      </section>

      <section class="oarea" data-oarea="nostream" aria-label="No effort and no stream">
        <h2 class="oarea__head">No effort and no stream <span class="count">{{ data.noEffortNoStream.length }}</span></h2>
        <p v-if="!data.noEffortNoStream.length" class="empty empty--small">None.</p>
        <ul v-else class="ocards">
          <li v-for="c in data.noEffortNoStream" :key="c.id" class="ocard"><span>{{ c.title }}</span><span class="orow__id">{{ c.kind }}</span></li>
        </ul>
      </section>
      <section v-if="data.streamWithoutEffort.length" class="oarea" data-oarea="nomatch" aria-label="Named stream has no effort">
        <h2 class="oarea__head">Names a stream that has no effort <span class="count">{{ data.streamWithoutEffort.length }}</span></h2>
        <ul class="ocards">
          <li v-for="c in data.streamWithoutEffort" :key="c.id" class="ocard"><span>{{ c.title }}</span><span class="orow__id">{{ c.stream }} · {{ c.kind }}</span></li>
        </ul>
      </section>
    </template>
  </main>
</template>
