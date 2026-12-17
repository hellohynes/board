<script setup>
// The live status of the workers linked to a card: name, state (a text label always, never color alone), how long, their note, and the card's newest board event under them.
// Draws nothing when no agent is linked. Presentational: the caller passes the server's entry for this card and the page clock.
import { computed } from 'vue';
import { workerStrip } from '../../lib/workerstatus.js';
import { clock } from '../../lib/clock.js';

const props = defineProps({ entry: { type: Object, default: null }, now: { type: Number, default: () => Date.now() } });
const strip = computed(() => workerStrip(props.entry, props.now));
</script>

<template>
  <section v-if="strip" class="worker-strip" aria-label="Workers on this card" data-worker-strip>
    <ul class="worker-strip__rows">
      <li v-for="r in strip.rows" :key="r.name" class="worker-strip__row" :class="`worker-strip__row--${r.state}`" :data-worker="r.name">
        <span class="worker-strip__dot" aria-hidden="true" />
        <strong class="worker-strip__name">{{ r.name }}</strong>
        <span class="worker-strip__state">{{ r.label }}</span>
        <span v-if="r.since" class="muted">since {{ r.since }}</span>
        <span v-if="r.quiet" class="muted">{{ r.quiet }}</span>
        <span v-if="r.note" class="worker-strip__note">{{ r.note }}</span>
      </li>
    </ul>
    <p v-if="strip.lastEvent" class="worker-strip__event muted" data-worker-event><span class="worker-strip__kind">{{ strip.lastEvent.kind }}</span> {{ strip.lastEvent.line }} <span>· {{ clock(strip.lastEvent.at) }}</span></p>
  </section>
</template>
