<script setup>
// The Efforts table: one row per effort (or per item), a checkbox on each row, a select-all, and a bar that appears when rows are selected.
// The bar's actions are the existing operations run as one batch: one transaction, one toast, one Undo that reverses the whole batch (lib/model.js runBatch).
// It is also the keyboard way to merge and move cards: tick rows, then act. A refusal changes nothing and says which row failed.
import { computed, reactive, ref, watch } from 'vue';
import { DtButton, DtCheckbox, DtInput, DtSelectMenu } from '@dialpad/dialtone-vue';
import { DtIconArrowDown, DtIconArrowUp } from '@dialpad/dialtone-icons/vue';
import { activeCards, effortCardById, prsOf, stages } from '../../store.js';
import { isOpenPr } from '../../lib/effortcards.js';
import { modelEfforts, runBatch } from '../../lib/model.js';
import { toast } from '../../lib/drawer.js';
import { ariaSort, applyControls, filterOptions, nextSort } from '../../lib/tablecontrols.js';
import PickModal from '../menu/PickModal.vue';
import TextModal from '../menu/TextModal.vue';
import ConfirmModal from '../menu/ConfirmModal.vue';

const props = defineProps({ scope: { type: String, default: 'efforts' } }); // efforts | items
const emit = defineEmits(['open']);
const q = ref(''), showArchived = ref(false); // archived efforts (and closed ones, which count as archived) are off by default
const picked = reactive({});
const modal = ref(''), busy = ref(false), error = ref(''), pending = ref(null);

const stageName = col => (stages.value.find(s => s.id === col) || {}).title || col;
const count = computed(() => { const m = {}; for (const c of activeCards.value) if (c.effortId) m[c.effortId] = (m[c.effortId] || 0) + (c.col === 'done' ? 0 : 1); return m; });
// Empty: an open or parked effort with nothing live in it (the server's roll-up flag). It has no card on the board; it is listed here, tagged Empty.
// A sub-effort of an empty effort is empty too (the parent counts its sections' items), so it is tagged and archived with it, not left behind as a new empty card.
const emptyKids = computed(() => new Set(Object.values(effortCardById.value).filter(ec => ec.empty).flatMap(ec => (ec.sections || []).map(x => x.id))));
const isEmpty = id => !!(effortCardById.value[id] && effortCardById.value[id].empty) || emptyKids.value.has(id);
const emptyIds = computed(() => modelEfforts.value.filter(e => ['open', 'parked'].includes(e.state) && isEmpty(e.id)).map(e => e.id));
const effortTitle = id => (modelEfforts.value.find(e => e.id === id) || {}).title || '';
const match = (hay) => { const ts = q.value.toLowerCase().split(/\s+/).filter(Boolean); const h = hay.join(' ').toLowerCase(); return ts.every(t => h.includes(t)); };

// Columns: every one sorts; the ones with `filter` (its "all" label) also get a select in the second header row. Tags (a list) filter by one entry.
const COLUMNS = {
  efforts: [{ key: 'title', label: 'Effort' }, { key: 'state', label: 'State', filter: 'All states' }, { key: 'area', label: 'Area', filter: 'All areas' }, { key: 'tags', label: 'Tags', filter: 'All tags' }, { key: 'open', label: 'Open items', num: true }],
  items: [{ key: 'title', label: 'Item' }, { key: 'effort', label: 'Effort', filter: 'All efforts' }, { key: 'where', label: 'Column', filter: 'All columns' }],
};
const TYPES = { tags: { type: 'list' }, open: { type: 'number' } };
const columns = computed(() => COLUMNS[props.scope] || COLUMNS.efforts);
const sort = ref(null);
const filters = reactive({});

// `hay` is what the text filter searches; it stays off the displayed fields.
const poolAll = computed(() => (props.scope === 'items'
  ? activeCards.value.map(c => ({ id: c.id, title: c.title, effort: effortTitle(c.effortId) || 'No effort', where: stageName(c.col), code: c.code || '', prs: prsOf(c).filter(isOpenPr).map(p => p.n), hay: [c.title, c.id, c.code, c.ref, effortTitle(c.effortId)] }))
  : modelEfforts.value.map(e => ({ id: e.id, title: e.title, state: e.state === 'done' ? 'archived' : e.state, area: e.area || '', tags: e.tags, open: count.value[e.id] || 0, empty: isEmpty(e.id), hay: [e.title, e.id, e.area, ...e.tags] }))));
// Picking a state is a decision about archived efforts, so it overrides the Archived box rather than showing nothing.
const pool = computed(() => (props.scope === 'efforts' && !showArchived.value && !filters.state ? poolAll.value.filter(r => ['open', 'parked'].includes(r.state)) : poolAll.value));
const options = computed(() => Object.fromEntries(columns.value.filter(c => c.filter).map(c => [c.key, [{ value: '', label: c.filter }, ...filterOptions(c.key === 'state' ? poolAll.value : pool.value, c.key, TYPES)]])));
const rows = computed(() => applyControls(pool.value.filter(r => match(r.hay)), { filters, sort: sort.value, cols: TYPES }));
const filtered = computed(() => Object.values(filters).some(Boolean));
const sortBy = key => { sort.value = nextSort(sort.value, key); };
const clearFilters = () => { for (const k of Object.keys(filters)) delete filters[k]; };
// A choice that is no longer on offer (its rows were archived or renamed) is dropped, not left selecting nothing.
watch(options, o => { for (const k of Object.keys(filters)) if (filters[k] && !(o[k] || []).some(x => x.value === filters[k])) delete filters[k]; });
const ids = computed(() => rows.value.map(r => r.id));
const chosen = computed(() => ids.value.filter(id => picked[id]));
const all = computed(() => !!ids.value.length && chosen.value.length === ids.value.length);
const some = computed(() => chosen.value.length > 0 && !all.value);
const tickAll = on => { for (const id of ids.value) { if (on) picked[id] = true; else delete picked[id]; } };
// A selection never outlives its rows: a filter or a scope change drops the ticks that are no longer shown.
watch([() => props.scope, q, showArchived, filters], () => { for (const k of Object.keys(picked)) if (!ids.value.includes(k)) delete picked[k]; });
watch(() => props.scope, () => { sort.value = null; clearFilters(); });
const stateOf = id => (modelEfforts.value.find(e => e.id === id) || {}).state;
const parkable = computed(() => chosen.value.filter(id => stateOf(id) === 'open'));
const archivable = computed(() => chosen.value.filter(id => ['open', 'parked'].includes(stateOf(id))));
const restorable = computed(() => chosen.value.filter(id => ['archived', 'done'].includes(stateOf(id))));

const targets = computed(() => (props.scope === 'items'
  ? (modal.value === 'merge'
    ? activeCards.value.filter(c => !chosen.value.includes(c.id)).map(c => ({ id: c.id, label: c.title, sub: c.code || effortTitle(c.effortId) }))
    : modelEfforts.value.filter(e => ['open', 'parked'].includes(e.state)).map(e => ({ id: e.id, label: e.title, sub: e.state === 'open' ? e.tags.join(', ') : e.state })))
  : modelEfforts.value.filter(e => !chosen.value.includes(e.id) && ['open', 'parked'].includes(e.state)).map(e => ({ id: e.id, label: e.title, sub: e.state === 'open' ? e.tags.join(', ') : e.state }))));

const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
async function run(list, text, confirm = false) {
  busy.value = true; error.value = '';
  const r = await runBatch(list, text, confirm);
  busy.value = false;
  if (r.ok) { modal.value = ''; pending.value = null; for (const id of ids.value) delete picked[id]; return; }
  if (r.code === 'confirm') { pending.value = { list, text, message: r.error }; modal.value = 'confirm'; return; }
  if (modal.value && modal.value !== 'confirm') error.value = r.error || 'That did not work.'; else toast(r.error || 'That did not work.');
}
const open = which => { error.value = ''; modal.value = which; };
const park = () => run(parkable.value.map(effort => ({ op: 'park_effort', args: { effort } })), `${n(parkable.value.length, 'effort', 'efforts')} parked.`);
const archive = () => run(archivable.value.map(effort => ({ op: 'archive_effort', args: { effort, confirm: true } })), `${n(archivable.value.length, 'effort', 'efforts')} archived.`);
// Archive empty efforts: every empty one in one batch, so one Undo puts them all back. The tick selection is not needed.
const archiveEmpty = () => run(emptyIds.value.map(effort => ({ op: 'archive_effort', args: { effort, confirm: true } })), `${n(emptyIds.value.length, 'empty effort', 'empty efforts')} archived.`);
const restore = () => run(restorable.value.map(effort => ({ op: 'restore_effort', args: { effort } })), `${n(restorable.value.length, 'effort', 'efforts')} restored.`);
const mergeTo = o => run(chosen.value.map(id => (props.scope === 'items' ? { op: 'merge_items', args: { item: id, into: o.id } } : { op: 'merge_efforts', args: { effort: id, into: o.id } })), `${n(chosen.value.length, props.scope === 'items' ? 'item' : 'effort', props.scope === 'items' ? 'items' : 'efforts')} merged into ${o.label}.`);
// "New effort...": the title is asked for, the effort is created (a person always may create a new one; the sources are going away) and the chosen efforts
// merge into it, in one batch, so one Undo removes the new effort and brings the sources back. It takes the area the chosen efforts share.
const sharedArea = () => { const a = new Set(chosen.value.map(id => (modelEfforts.value.find(e => e.id === id) || {}).area || '')); return a.size === 1 ? [...a][0] : ''; };
const mergeToNew = title => run([
  { op: 'create_effort', args: { title, create_new: true, ...(sharedArea() ? { area: sharedArea() } : {}) } },
  ...chosen.value.map(id => ({ op: 'merge_efforts', args: { effort: id, into: '$1.effortId' } })),
], `${n(chosen.value.length, 'effort', 'efforts')} merged into the new effort ${title}.`);
const moveTo = o => run(chosen.value.map(item => ({ op: 'move_item', args: { item, to: o.id } })), `${n(chosen.value.length, 'item', 'items')} moved to ${o.label}.`);
const area = a => run(chosen.value.map(effort => ({ op: 'set_area', args: { effort, area: a } })), `Area ${a.toLowerCase()} set on ${n(chosen.value.length, 'effort', 'efforts')}.`);
const tag = t => run(chosen.value.map(effort => ({ op: 'add_tag', args: { effort, tag: t } })), `Tag ${t.toLowerCase()} added to ${n(chosen.value.length, 'effort', 'efforts')}.`);
</script>

<template>
  <section class="etable-wrap" :aria-label="scope === 'items' ? 'Items table' : 'Efforts table'">
    <div class="etable__tools">
      <dt-input v-model="q" class="etable__filter" label="Filter rows" :show-label="false" :placeholder="scope === 'items' ? 'Filter items by title, code or effort' : 'Filter efforts by title, tag or area'" />
      <dt-checkbox v-if="scope === 'efforts'" :model-value="showArchived" data-show-archived @update:model-value="showArchived = $event">Archived</dt-checkbox>
      <dt-button v-if="filtered" size="200" importance="clear" kind="muted" data-etable-clear-filters @click="clearFilters">Clear filters</dt-button>
      <dt-button v-if="scope === 'efforts' && emptyIds.length" size="200" importance="outlined" kind="muted" data-bulk="archive-empty" :disabled="busy" title="Archive every open or parked effort with nothing live in it. One Undo brings them all back." @click="archiveEmpty">Archive {{ emptyIds.length }} empty {{ emptyIds.length === 1 ? 'effort' : 'efforts' }}</dt-button>
    </div>
    <table class="etable" :data-scope="scope">
      <thead>
        <tr>
          <th scope="col" class="etable__check"><dt-checkbox :model-value="all" :indeterminate="some" data-etable-all @update:model-value="tickAll(!all)"><span class="sr-only">Select all {{ rows.length }} rows</span></dt-checkbox></th>
          <th v-for="c in columns" :key="c.key" scope="col" :class="{ etable__n: c.num }" :aria-sort="ariaSort(sort, c.key)" :data-col="c.key">
            <dt-button class="etable__sort" importance="clear" kind="muted" size="200" :data-etable-sort="c.key" @click="sortBy(c.key)">
              {{ c.label }}
              <template #endIcon="{ iconSize }">
                <span class="etable__arrow" aria-hidden="true">
                  <dt-icon-arrow-up v-if="sort && sort.key === c.key && sort.dir === 'asc'" :size="iconSize" />
                  <dt-icon-arrow-down v-else-if="sort && sort.key === c.key" :size="iconSize" />
                </span>
              </template>
            </dt-button>
          </th>
        </tr>
        <tr class="etable__filters">
          <td class="etable__check" />
          <td v-for="c in columns" :key="c.key">
            <dt-select-menu v-if="c.filter" :model-value="filters[c.key] || ''" class="etable__fsel" :options="options[c.key]" :label="`Filter by ${c.label.toLowerCase()}`" :show-label="false" size="100" :data-etable-filter="c.key" @update:model-value="v => { if (v) filters[c.key] = v; else delete filters[c.key]; }" />
          </td>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in rows" :key="r.id" :data-row="r.id" :class="{ 'etable__row--on': picked[r.id] }">
          <td class="etable__check"><dt-checkbox :model-value="!!picked[r.id]" :data-etable-tick="r.id" @update:model-value="v => { if (v) picked[r.id] = true; else delete picked[r.id]; }"><span class="sr-only">Select {{ r.title }}</span></dt-checkbox></td>
          <td class="etable__title"><button v-if="scope === 'items'" type="button" class="etask__open" @click="emit('open', r.id)">{{ r.title }}</button><span v-if="scope === 'items' && r.prs.length" class="etable__pr" data-row-pr>{{ r.prs.map(n => '#' + n).join(' ') }}</span><template v-else>{{ r.title }}<span v-if="r.empty" class="etable__empty" data-empty title="Nothing live in this effort, so it has no card on the board">Empty</span></template></td>
          <template v-if="scope === 'items'"><td>{{ r.effort }}</td><td>{{ r.where }}</td></template>
          <template v-else><td class="etable__state">{{ r.state }}</td><td>{{ r.area }}</td><td>{{ r.tags.join(', ') }}</td><td class="etable__n">{{ r.open }}</td></template>
        </tr>
        <tr v-if="!rows.length"><td :colspan="columns.length + 1" class="etable__none">Nothing matches.</td></tr>
      </tbody>
    </table>

    <div v-if="chosen.length" class="etable__bar" role="region" aria-label="Bulk actions" data-etable-bar>
      <span class="etable__count" data-etable-count>{{ chosen.length }} selected</span>
      <template v-if="scope === 'items'">
        <dt-button size="200" importance="outlined" data-bulk="move" :disabled="busy" @click="open('move')">Move to effort</dt-button>
        <dt-button size="200" importance="outlined" data-bulk="merge" :disabled="busy" @click="open('merge')">Merge into one item</dt-button>
      </template>
      <template v-else>
        <dt-button size="200" importance="outlined" data-bulk="merge" :disabled="busy" @click="open('merge')">Merge into one effort</dt-button>
        <dt-button size="200" importance="outlined" data-bulk="area" :disabled="busy" @click="open('area')">Set area</dt-button>
        <dt-button size="200" importance="outlined" data-bulk="tag" :disabled="busy" @click="open('tag')">Add tag</dt-button>
        <dt-button size="200" importance="outlined" data-bulk="park" :disabled="busy || !parkable.length" @click="park">Park{{ parkable.length ? ` ${parkable.length}` : '' }}</dt-button>
        <dt-button size="200" importance="outlined" data-bulk="archive" :disabled="busy || !archivable.length" @click="archive">Archive{{ archivable.length ? ` ${archivable.length}` : '' }}</dt-button>
        <dt-button v-if="restorable.length" size="200" importance="outlined" data-bulk="restore" :disabled="busy" @click="restore">Restore {{ restorable.length }}</dt-button>
      </template>
      <dt-button size="200" importance="clear" kind="muted" data-bulk="clear" @click="tickAll(false)">Clear</dt-button>
    </div>

    <pick-modal v-if="modal === 'merge'" open :title="scope === 'items' ? 'Merge into which item?' : 'Merge into which effort?'" label="Search" :options="targets" :new-label="scope === 'efforts' ? 'New effort…' : ''" :busy="busy" :error="error" @pick="mergeTo" @new="error = ''; modal = 'merge-new'" @close="modal = ''" />
    <text-modal v-if="modal === 'merge-new'" open title="Merge into a new effort" label="Title" description="The new effort takes every item, tag and link of the chosen efforts." action="Create and merge" :busy="busy" :error="error" @submit="mergeToNew" @close="modal = ''" />
    <pick-modal v-if="modal === 'move'" open title="Move to which effort?" label="Effort" :options="targets" :busy="busy" :error="error" @pick="moveTo" @close="modal = ''" />
    <text-modal v-if="modal === 'area'" open title="Set area" label="Area" description="One lowercase word, for example dialpad or ada." action="Set area" :busy="busy" :error="error" @submit="area" @close="modal = ''" />
    <text-modal v-if="modal === 'tag'" open title="Add tag" label="Tag" description="Free-form, for example dialtone." action="Add tag" :busy="busy" :error="error" @submit="tag" @close="modal = ''" />
    <confirm-modal v-if="modal === 'confirm' && pending" open title="Go on?" :message="pending ? pending.message : ''" action="Go on" :busy="busy" :error="error" @confirm="run(pending.list, pending.text, true)" @close="modal = ''; pending = null" />
  </section>
</template>
