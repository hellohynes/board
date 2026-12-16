<script setup>
// One contribution grid for an org: 14 days, one column per week (Monday on top), five shades from the day's PRs plus tickets.
// A list of cells, so a screen reader gets the date and both numbers for each day; days outside the two weeks are empty cells.
import { computed } from 'vue';
import { DtText } from '@dialpad/dialtone-vue';
import { cellTitle, gridWeeks, yearCells, yearCellTitle } from '../../lib/briefing.js';

// Either one org's 14 days (`org`) or the work account's past year (`year`: 53 week columns, Sunday on top).
const props = defineProps({ org: { type: Object, default: null }, year: { type: Object, default: null } });
const grid = computed(() => gridWeeks(props.org ? props.org.days : []));
const yearWeeks = computed(() => yearCells(props.year));
const total = computed(() => (props.year ? `${props.year.total.toLocaleString('en-US')} contributions in the past year` : ''));
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
</script>

<template>
  <figure v-if="year" class="bgrid bgrid--year" data-chart="year">
    <dt-text as="figcaption" variant="body-md" tone="secondary" class="bgrid__label">Past year</dt-text>
    <ol class="bgrid__cells" aria-label="GitHub contributions by day, past year">
      <template v-for="(week, w) in yearWeeks" :key="w">
        <li v-for="(cell, r) in week" :key="r" class="bgrid__cell" :class="{ 'bgrid__cell--out': !cell }" :data-level="cell ? cell.level : undefined" :data-date="cell ? cell.date : undefined" :title="cell ? yearCellTitle(cell) : undefined" :aria-hidden="cell ? undefined : 'true'">
          <span v-if="cell" class="sr-only">{{ yearCellTitle(cell) }}</span>
        </li>
      </template>
    </ol>
    <dt-text as="p" variant="body-md" tone="secondary" class="bgrid__total">{{ total }}</dt-text>
  </figure>
  <figure v-else class="bgrid" :data-org="org.org">
    <dt-text as="figcaption" variant="body-md" tone="secondary" class="bgrid__label">{{ org.label }}</dt-text>
    <div class="bgrid__body">
      <div class="bgrid__dows" aria-hidden="true">
        <span v-for="(name, r) in WEEKDAYS" :key="name" class="bgrid__dow">{{ r % 2 === 0 ? name : '' }}</span>
      </div>
      <ol class="bgrid__cells" :aria-label="`${org.label}: pull requests merged and tickets closed, by day, last two weeks`">
        <template v-for="(week, w) in grid.weeks" :key="w">
          <li v-for="(cell, r) in week" :key="r" class="bgrid__cell" :class="{ 'bgrid__cell--out': !cell }" :data-level="cell ? cell.level : undefined" :data-date="cell ? cell.date : undefined" :title="cell ? cellTitle(cell) : undefined" :aria-hidden="cell ? undefined : 'true'">
            <span v-if="cell" class="sr-only">{{ cellTitle(cell) }}</span>
          </li>
        </template>
      </ol>
    </div>
    <dt-text as="p" variant="body-md" tone="secondary" class="bgrid__total">{{ org.totalLine }}</dt-text>
  </figure>
</template>
