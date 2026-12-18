<script setup>
// The Columns menu: one row per column with its card count and how it is drawn. Show (the default) keeps the column open at full width even when it is empty, Auto opens it
// at page load only if it has cards, Hide leaves it out. The button says how many are hidden, so a hidden column never loses cards silently.
import { computed, nextTick } from 'vue';
import { DtButton, DtButtonGroup, DtPopover } from '@dialpad/dialtone-vue';
import { DtIconLayout } from '@dialpad/dialtone-icons/vue';
import { boardStages, colMode, colTotal, hiddenStages, setColMode } from '../store.js';

// Esc closes the popover; focus goes back to the button (the popover leaves it on the page body).
const onKey = e => { if (e.key === 'Escape') nextTick(() => document.getElementById('columns-btn')?.focus({ preventScroll: true })); };
const MODES = [['auto', 'Auto'], ['show', 'Show'], ['hide', 'Hide']];
const hiddenCards = computed(() => hiddenStages.value.reduce((n, c) => n + (colTotal(c.id) || 0), 0));
const label = computed(() => (hiddenStages.value.length ? `Columns, ${hiddenStages.value.length} hidden, ${hiddenCards.value} ${hiddenCards.value === 1 ? 'card' : 'cards'} in them` : 'Columns'));
</script>

<template>
  <div class="cols-menu">
    <dt-popover placement="bottom-start" padding="none" :modal="false" initial-focus-element="first" content-class="cols-pop" aria-label="Columns">
      <template #anchor>
        <dt-button id="columns-btn" kind="muted" importance="clear" size="200" :aria-label="label" :title="label">
          <template #startIcon><dt-icon-layout size="200" /></template>
          <span v-if="hiddenStages.length" class="cols-menu__hidden" data-hidden-chip>{{ hiddenStages.length }} hidden</span>
        </dt-button>
      </template>
      <template #content>
        <div @keydown="onKey">
        <div class="cols-pop__head">Columns</div>
        <ul class="cols-list">
          <li v-for="c in boardStages" :key="c.id" class="cols-row" :data-cols-row="c.id">
            <span class="col__mark" :style="{ background: c.color }" aria-hidden="true" />
            <span class="cols-row__name">{{ c.title }}</span>
            <span class="cols-row__n">{{ colTotal(c.id) || 0 }}<span class="sr-only"> {{ colTotal(c.id) === 1 ? 'card' : 'cards' }}</span></span>
            <dt-button-group role="group" :aria-label="`${c.title} column`">
              <dt-button v-for="[m, name] in MODES" :key="m" importance="outlined" size="100" :data-col-mode="m" :aria-pressed="String(colMode(c.id) === m)" :active="colMode(c.id) === m" @click="setColMode(c.id, m)">{{ name }}</dt-button>
            </dt-button-group>
          </li>
        </ul>
        <p class="cols-pop__note">Show keeps a column open even when it is empty. Auto opens it at page load only if it has cards. Hide leaves it out. A card arriving never moves the columns.</p>
        </div>
      </template>
    </dt-popover>
  </div>
</template>
