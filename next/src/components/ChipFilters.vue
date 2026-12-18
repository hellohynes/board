<script setup>
// The Area menu in the header: the eight areas and Unplaced (tasks whose effort has none). A chip on a card sets the same filters; the filter bar under the header lists the ones
// that are on. Nothing here changes the page or the tab.
import { DtButton, DtDropdown, DtListItem } from '@dialpad/dialtone-vue';
import { DtIconTag } from '@dialpad/dialtone-icons/vue';
import { areaOptions, setChipFilter, ui } from '../store.js';
</script>

<template>
  <div class="chipf">
    <dt-dropdown navigation-type="arrow-keys" placement="bottom-start">
      <template #anchor="a">
        <dt-button id="area-btn" kind="muted" importance="clear" size="200" aria-label="Filter by area" title="Filter by area" :aria-expanded="a['aria-expanded']" :aria-controls="a['aria-controls']" :aria-haspopup="a['aria-haspopup']">
          <template #startIcon><dt-icon-tag size="200" /></template>
        </dt-button>
      </template>
      <template #list="{ close }">
        <dt-list-item v-for="o in areaOptions" :key="o.id" role="menuitemradio" navigation-type="arrow-keys" :data-area-option="o.id" :aria-checked="String(ui.fArea === o.id)" @click="setChipFilter('area', o.id); close()">{{ o.name }}</dt-list-item>
      </template>
    </dt-dropdown>
  </div>
</template>
