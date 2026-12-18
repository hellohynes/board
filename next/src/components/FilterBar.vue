<script setup>
// The filters that are on, one removable chip each, in a slim bar attached under the header row (the header stays one row at 1440). Clear returns the whole board.
import { DtIconClose } from '@dialpad/dialtone-icons/vue';
import { chipFilters, clearChipFilter, clearChipFilters } from '../store.js';
</script>

<template>
  <div v-if="chipFilters.length" class="filterbar" role="region" aria-label="Active filters">
    <span class="filterbar__l">Showing only</span>
    <ul class="chipf__on">
      <li v-for="f in chipFilters" :key="f.kind">
        <button type="button" class="chip chip--on" :data-chip-filter="f.kind" :aria-label="`Remove the ${f.title.toLowerCase()} filter: ${f.label}`" :title="`Remove the ${f.title.toLowerCase()} filter`" @click="clearChipFilter(f.kind)">
          <span class="chip__t">{{ f.title }}: {{ f.label }}</span><dt-icon-close size="100" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <button type="button" class="chipf__clear" data-chip-clear @click="clearChipFilters">Clear {{ chipFilters.length > 1 ? 'all' : 'filter' }}</button>
  </div>
</template>
