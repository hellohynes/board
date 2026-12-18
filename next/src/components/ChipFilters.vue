<script setup>
// The chip filters in the header: an Area menu (the eight areas and Unplaced, for tasks whose effort has none), then one removable chip for each filter that is on.
// A chip on a card sets the same filters; clearing returns the whole board. Nothing here changes the page or the tab.
import { DtButton, DtDropdown, DtListItem } from '@dialpad/dialtone-vue';
import { DtIconClose, DtIconTag } from '@dialpad/dialtone-icons/vue';
import { areaOptions, chipFilters, clearChipFilter, clearChipFilters, setChipFilter, ui } from '../store.js';
</script>

<template>
  <div class="chipf">
    <dt-dropdown navigation-type="arrow-keys" placement="bottom-start">
      <template #anchor="a">
        <dt-button id="area-btn" kind="muted" importance="clear" size="200" aria-label="Filter by area" title="Filter by area" :aria-expanded="a['aria-expanded']" :aria-controls="a['aria-controls']" :aria-haspopup="a['aria-haspopup']">
          <template #startIcon><dt-icon-tag size="200" /></template><span class="task-label">Area</span>
        </dt-button>
      </template>
      <template #list="{ close }">
        <dt-list-item v-for="o in areaOptions" :key="o.id" role="menuitemradio" navigation-type="arrow-keys" :data-area-option="o.id" :aria-checked="String(ui.fArea === o.id)" @click="setChipFilter('area', o.id); close()">{{ o.name }}</dt-list-item>
      </template>
    </dt-dropdown>
    <ul v-if="chipFilters.length" class="chipf__on" aria-label="Active filters">
      <li v-for="f in chipFilters" :key="f.kind">
        <button type="button" class="chip chip--on" :data-chip-filter="f.kind" :aria-label="`Remove the ${f.title.toLowerCase()} filter: ${f.label}`" :title="`Remove the ${f.title.toLowerCase()} filter`" @click="clearChipFilter(f.kind)">
          <span class="chip__t">{{ f.title }}: {{ f.label }}</span><dt-icon-close size="100" aria-hidden="true" />
        </button>
      </li>
      <li v-if="chipFilters.length > 1"><button type="button" class="chipf__clear" data-chip-clear @click="clearChipFilters">Clear</button></li>
    </ul>
  </div>
</template>
