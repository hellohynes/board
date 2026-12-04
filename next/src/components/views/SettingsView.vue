<script setup>
// Settings drawer: Mode (System, Light, Dark), Panel (Beside, Over) and the color theme list. Same keys, names and swatches as Beacon and the current page ("theme", "colorTheme").
// Fills the drawer's default slot, like the card view.
import { DtButton, DtButtonGroup, DtCheckbox } from '@dialpad/dialtone-vue';
import { DtIconCheckCircleFilled, DtIconMonitor, DtIconMoon, DtIconSun } from '@dialpad/dialtone-icons/vue';
import { persist, setColAsk, ui } from '../../store.js';
import { setColor, setMode, themeList } from '../../lib/theme.js';
import { themeNow } from '../../lib/views/theme-state.js';
import DrawerHead from '../drawer/DrawerHead.vue';
import ThemeChip from './ThemeChip.vue';

const PANELS = [['push', 'Beside'], ['overlay', 'Over']];
const setPanel = m => { ui.mode = m; persist(); }; // same saved key as before (board.layout, mode)
const MODES = [['system', 'System', DtIconMonitor], ['light', 'Light', DtIconSun], ['dark', 'Dark', DtIconMoon]];

// arrow keys move focus between the cards (a row is 3 wide); Enter or Space picks the focused one
function keys(e) {
  const chip = e.target.closest && e.target.closest('.tchip');
  if (!chip || !['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const all = [...e.currentTarget.querySelectorAll('.tchip')], i = all.indexOf(chip);
  let n = i;
  if (e.key === 'ArrowRight') n = i + 1; else if (e.key === 'ArrowLeft') n = i - 1; else if (e.key === 'ArrowDown') n = i + 3; else if (e.key === 'ArrowUp') n = i - 3; else if (e.key === 'Home') n = 0; else n = all.length - 1;
  n = Math.max(0, Math.min(all.length - 1, n));
  e.preventDefault(); all[n].focus();
}
</script>

<template>
  <drawer-head title="Settings" sub="Look and feel for this board" close-label="Close settings" />
  <section>
    <h3>Mode</h3>
    <dt-button-group role="group" aria-label="Color mode">
      <dt-button v-for="[id, name, icon] in MODES" :key="id" importance="outlined" size="200" :data-theme-mode="id" :aria-pressed="String(themeNow.mode === id)" :active="themeNow.mode === id" @click="setMode(id)">
        <template #startIcon><component :is="icon" size="200" /><dt-icon-check-circle-filled v-if="themeNow.mode === id" size="200" class="panel-mode__check" /></template>{{ name }}
      </dt-button>
    </dt-button-group>
    <p class="settings-note">System follows your device. Showing {{ themeNow.shown }} now.</p>
  </section>
  <section class="panel-mode">
    <h3>Panel</h3>
    <dt-button-group role="group" aria-label="Panel: Beside / Over">
      <dt-button v-for="[id, name] in PANELS" :key="id" importance="outlined" size="200" :data-mode="id" :aria-pressed="String(ui.mode === id)" :active="ui.mode === id" @click="setPanel(id)">
        <!-- the check says "on" along with the fill: never color alone -->
        <template #startIcon><dt-icon-check-circle-filled v-if="ui.mode === id" size="200" class="panel-mode__check" /></template>{{ name }}
      </dt-button>
    </dt-button-group>
    <p class="settings-note">Beside opens cards next to the board. Over opens them over the board.</p>
  </section>
  <section>
    <h3>Board</h3>
    <dt-checkbox :model-value="ui.colAsk" label="Ask before applying a column width to every column" @update:model-value="setColAsk" />
    <p class="settings-note">The question shown after you resize a column. Turn it back on here if you chose "Don't ask me again".</p>
  </section>
  <section>
    <h3>Color theme</h3>
    <div class="themes" role="radiogroup" aria-label="Color theme" @keydown="keys">
      <theme-chip v-for="t in themeList" :key="t.name" :theme="t" :on="themeNow.color === t.name" :mode="themeNow.shown" @pick="setColor" />
    </div>
  </section>
  <p class="settings-note">Saved in this browser.</p>
</template>
