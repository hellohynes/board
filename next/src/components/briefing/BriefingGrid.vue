<script setup>
// One contribution grid for an org: 14 days in week columns, five shades from the day's PRs plus tickets.
// A real table, so a screen reader gets the date and both numbers for each day.
import { computed } from 'vue';
import { DtText } from '@dialpad/dialtone-vue';
import { cellTitle, gridWeeks } from '../../lib/briefing.js';

const props = defineProps({ org: { type: Object, required: true } });
const grid = computed(() => gridWeeks(props.org.days));
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
</script>

<template>
  <figure class="bgrid" :data-org="org.org">
    <dt-text as="figcaption" variant="body-md" tone="secondary" class="bgrid__label">{{ org.label }}</dt-text>
    <table class="bgrid__table">
      <caption class="sr-only">{{ org.label }}: pull requests merged and tickets closed, by day, last two weeks</caption>
      <tbody>
        <tr v-for="(name, r) in WEEKDAYS" :key="name">
          <th scope="row" class="bgrid__dow"><span class="sr-only">{{ name }}</span><span aria-hidden="true">{{ r % 2 ? name.slice(0, 3) : '' }}</span></th>
          <template v-for="(week, w) in grid.weeks" :key="w">
            <td v-if="week[r]" class="bgrid__cell" :data-level="week[r].level" :title="cellTitle(week[r])"><span class="sr-only">{{ cellTitle(week[r]) }}</span></td>
            <td v-else class="bgrid__cell bgrid__cell--out" />
          </template>
        </tr>
      </tbody>
    </table>
    <dt-text as="p" variant="body-md" tone="secondary" class="bgrid__total">{{ org.totalLine }}</dt-text>
  </figure>
</template>
