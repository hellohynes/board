<script setup>
// The menu on a card (the ⋯ on the card face and in its drawer). One menu, two groups: what this card (an item) can do, and what its effort can do.
// Every choice runs an operation through the server as a person (lib/model.js runOp); the server may still answer "choose" or "confirm", which shows here.
// Steps inside the menu: a list to search and pick from, a line of text (a tag, a reason), or a confirm.
import { computed, nextTick, ref } from 'vue';
import { DtButton, DtDropdown, DtDropdownSeparator, DtInput, DtListItem, DtText } from '@dialpad/dialtone-vue';
import { DtIconMoreHorizontal } from '@dialpad/dialtone-icons/vue';
import { allTags, effortOfCard, mergeCardTargets, mergeTargets, relatedTargets, moveTargets, runOp } from '../../lib/model.js';
import { toast } from '../../lib/drawer.js';

// effortOnly: the menu of an effort card, which has no item of its own (so no merge or move of an item).
const props = defineProps({ card: { type: Object, required: true }, effortOnly: { type: Boolean, default: false } });
const emit = defineEmits(['history']);
const effort = computed(() => effortOfCard(props.card));
const step = ref('menu'); // menu | merge-item | move | merge-effort | related | tag | untag | park | archive | confirm
const text = ref(''), error = ref(''), busy = ref(false), confirmOp = ref(null);

const picks = computed(() => {
  if (step.value === 'merge-item') return mergeCardTargets(props.card, text.value).map(c => ({ id: c.id, label: c.title, sub: c.code || c.id }));
  const list = step.value === 'move' ? moveTargets(props.card, text.value)
    : step.value === 'merge-effort' ? mergeTargets(effort.value, text.value)
    : step.value === 'related' ? relatedTargets(effort.value, text.value) : [];
  return list.slice(0, 30).map(e => ({ id: e.id, label: e.title, sub: e.state === 'open' ? (e.tags || []).join(', ') : e.state }));
});
const suggestedTags = computed(() => allTags.value.filter(t => !(effort.value?.tags || []).includes(t) && t.includes(text.value.trim().toLowerCase())).slice(0, 6));
const prompts = { 'merge-item': 'Merge into which card?', move: 'Move to which effort?', 'merge-effort': 'Merge this effort into which one?', related: 'Related to which effort? (archived ones are listed)' };

function go(next) { step.value = next; text.value = ''; error.value = ''; confirmOp.value = null; }
function reset() { go('menu'); }

async function run(op, args, close, done) {
  busy.value = true; error.value = '';
  const r = await runOp(op, args);
  busy.value = false;
  if (r.ok) { close(); reset(); toast(done); return; }
  if (r.code === 'confirm') { confirmOp.value = { op, args, message: r.error }; step.value = 'confirm'; return; }
  error.value = r.error || 'That did not work.';
}
const id = () => props.card.id, eid = () => props.card.effortId;
const pick = (p, close) => ({
  'merge-item': () => run('merge_items', { item: id(), into: p.id }, close, `Merged into ${p.label}. Undo it from History.`),
  move: () => run('move_item', { item: id(), to: p.id }, close, `Moved to ${p.label}. Undo it from History.`),
  'merge-effort': () => run('merge_efforts', { effort: eid(), into: p.id }, close, `${effort.value.title} merged into ${p.label}. Undo it from History.`),
  related: () => run('link_related', { effort: eid(), other: p.id }, close, `Now related to ${p.label}.`),
}[step.value])();
const addTag = (close, tag = text.value) => tag.trim() && run('add_tag', { effort: eid(), tag }, close, `Tag ${tag.trim().toLowerCase()} added.`);
const submitText = close => (step.value === 'tag' ? addTag(close)
  : step.value === 'park' ? run('park_effort', { effort: eid(), reason: text.value }, close, `${effort.value.title} parked. Undo it from History.`)
  : step.value === 'archive' ? run('archive_effort', { effort: eid(), reason: text.value }, close, `${effort.value.title} archived. Undo it from History.`) : null);
const direct = (op, args, close, done) => run(op, args, close, done);
const history = close => { close(); emit('history'); };
async function focusInput() { await nextTick(); document.querySelector('.card-menu__step input')?.focus(); }
const open = (next) => { go(next); focusInput(); };
</script>

<template>
  <dt-dropdown :navigation-type="step === 'menu' ? 'arrow-keys' : 'tab'" placement="bottom-end" @opened="o => { if (!o) reset(); }">
    <template #anchor="a">
      <dt-button class="card-menu__btn" :data-card-menu="card.id" importance="clear" kind="muted" size="100" :aria-label="`Actions: ${card.title}`" title="Merge, move, tag, park, archive and History" :aria-expanded="a['aria-expanded']" :aria-controls="a['aria-controls']" :aria-haspopup="a['aria-haspopup']" @click.stop>
        <template #startIcon><dt-icon-more-horizontal size="200" /></template>
      </dt-button>
    </template>
    <template #list="{ close }">
      <div class="card-menu">
        <template v-if="step === 'menu'">
          <template v-if="!effortOnly">
            <dt-text as="span" variant="label-sm" tone="secondary" class="card-menu__head">This card</dt-text>
            <dt-list-item role="menuitem" navigation-type="arrow-keys" data-menu-item="merge-item" @click="open('merge-item')">Merge into…</dt-list-item>
            <dt-list-item role="menuitem" navigation-type="arrow-keys" data-menu-item="move" @click="open('move')">Move to effort…</dt-list-item>
            <dt-list-item role="menuitem" navigation-type="arrow-keys" data-menu-item="history" @click="history(close)">History</dt-list-item>
          </template>
          <template v-if="effort">
            <dt-dropdown-separator v-if="!effortOnly" />
            <dt-list-item v-if="effortOnly" role="menuitem" navigation-type="arrow-keys" data-menu-item="history" @click="history(close)">Items and History</dt-list-item>
            <dt-text as="span" variant="label-sm" tone="secondary" class="card-menu__head" :title="effort.title">Effort: {{ effort.title }}</dt-text>
            <dt-list-item role="menuitem" navigation-type="arrow-keys" data-menu-item="add-tag" @click="open('tag')">Add tag…</dt-list-item>
            <dt-list-item v-if="effort.tags.length" role="menuitem" navigation-type="arrow-keys" data-menu-item="remove-tag" @click="open('untag')">Remove tag…</dt-list-item>
            <dt-list-item v-if="effort.state === 'open'" role="menuitem" navigation-type="arrow-keys" data-menu-item="park" @click="open('park')">Park…</dt-list-item>
            <dt-list-item v-else-if="effort.state === 'parked'" role="menuitem" navigation-type="arrow-keys" data-menu-item="unpark" @click="direct('unpark_effort', { effort: eid() }, close, `${effort.title} is open again.`)">Unpark</dt-list-item>
            <dt-list-item v-if="['open', 'parked'].includes(effort.state)" role="menuitem" navigation-type="arrow-keys" data-menu-item="close-effort" @click="direct('close_effort', { effort: eid() }, close, `${effort.title} closed. Undo it from History.`)">Close effort</dt-list-item>
            <dt-list-item role="menuitem" navigation-type="arrow-keys" data-menu-item="archive" @click="open('archive')">Archive…</dt-list-item>
            <dt-list-item role="menuitem" navigation-type="arrow-keys" data-menu-item="merge-effort" @click="open('merge-effort')">Merge effort into…</dt-list-item>
            <dt-list-item role="menuitem" navigation-type="arrow-keys" data-menu-item="related" @click="open('related')">Related cards…</dt-list-item>
          </template>
        </template>

        <div v-else-if="['merge-item', 'move', 'merge-effort', 'related'].includes(step)" class="card-menu__step">
          <dt-input v-model="text" :label="prompts[step]" placeholder="Type to search" />
          <ul class="card-menu__picks" role="listbox">
            <li v-for="p in picks" :key="p.id"><button type="button" class="card-menu__pick" :data-pick="p.id" :disabled="busy" @click="pick(p, close)"><span>{{ p.label }}</span><small>{{ p.sub }}</small></button></li>
            <li v-if="!picks.length" class="card-menu__none">Nothing matches.</li>
          </ul>
          <ul v-if="step === 'related' && effort.related.length" class="card-menu__picks" aria-label="Related now">
            <li v-for="r in effort.related" :key="r.id" class="card-menu__rel"><span>{{ r.title }} <small>{{ r.state }}</small></span><dt-button size="100" importance="clear" kind="muted" :disabled="busy" @click="run('unlink_related', { effort: eid(), other: r.id }, close, `No longer related to ${r.title}.`)">Remove</dt-button></li>
          </ul>
          <p v-if="error" class="card-menu__error" role="alert">{{ error }}</p>
          <div class="card-menu__row"><dt-button type="button" importance="clear" kind="muted" size="300" @click="reset">Back</dt-button></div>
        </div>

        <form v-else-if="step === 'tag'" class="card-menu__step" @submit.prevent="submitText(close)">
          <dt-input v-model="text" label="Tag" description="Free-form, for example dialtone. Used to filter the board." />
          <div v-if="suggestedTags.length" class="card-menu__chips"><dt-button v-for="t in suggestedTags" :key="t" size="100" importance="outlined" kind="muted" type="button" @click="addTag(close, t)">{{ t }}</dt-button></div>
          <p v-if="error" class="card-menu__error" role="alert">{{ error }}</p>
          <div class="card-menu__row"><dt-button type="submit" size="300" :disabled="busy || !text.trim()">Add tag</dt-button><dt-button type="button" importance="clear" kind="muted" size="300" @click="reset">Back</dt-button></div>
        </form>

        <div v-else-if="step === 'untag'" class="card-menu__step">
          <dt-text as="span" variant="label-md">Remove which tag?</dt-text>
          <div class="card-menu__chips"><dt-button v-for="t in effort.tags" :key="t" size="200" importance="outlined" kind="muted" :disabled="busy" @click="run('remove_tag', { effort: eid(), tag: t }, close, `Tag ${t} removed.`)">{{ t }}</dt-button></div>
          <div class="card-menu__row"><dt-button type="button" importance="clear" kind="muted" size="300" @click="reset">Back</dt-button></div>
        </div>

        <form v-else-if="step === 'park' || step === 'archive'" class="card-menu__step" @submit.prevent="submitText(close)">
          <dt-input v-model="text" label="Reason (optional)" :description="step === 'park' ? 'Its cards sit in Parked until you unpark it.' : 'Off the board for good. New work gets a new effort related to this one.'" />
          <p v-if="error" class="card-menu__error" role="alert">{{ error }}</p>
          <div class="card-menu__row"><dt-button type="submit" size="300" :disabled="busy" :data-submit="step">{{ step === 'park' ? 'Park' : 'Archive' }}</dt-button><dt-button type="button" importance="clear" kind="muted" size="300" @click="reset">Back</dt-button></div>
        </form>

        <div v-else-if="step === 'confirm' && confirmOp" class="card-menu__step">
          <dt-text as="p" variant="body-md">{{ confirmOp.message }}</dt-text>
          <div class="card-menu__row"><dt-button size="300" :disabled="busy" data-submit="confirm" @click="run(confirmOp.op, { ...confirmOp.args, confirm: true }, close, 'Done. Undo it from History.')">Yes, go on</dt-button><dt-button importance="clear" kind="muted" size="300" @click="reset">Cancel</dt-button></div>
          <p v-if="error" class="card-menu__error" role="alert">{{ error }}</p>
        </div>
      </div>
    </template>
  </dt-dropdown>
</template>
