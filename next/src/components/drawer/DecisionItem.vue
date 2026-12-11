<script setup>
// One question of a decision card: choice (radio), multi (checkboxes), toggle (Yes or No) or text, with its blocks and an optional note.
// The board adds "None of these / I don't get this" and "Other" to every choice and multi-select (lib/escape.js); neither is ever preselected.
// Every answer is a draft (lib/draftsSync.js, also in localStorage), so a state push or a reload never clears it. A type this board cannot answer says so and points to the comment box.
import { computed, nextTick, ref, watch } from 'vue';
import { DtBadge, DtButton, DtCheckbox, DtCheckboxGroup, DtInput, DtRadio, DtRadioGroup, DtStack } from '@dialpad/dialtone-vue';
import { decDraft, decUi, infoPick, keepAnswer } from '../../lib/forms.js';
import { ESC, ESC_LABEL, isEscape } from '../../lib/escape.js';
import Markdown from './Markdown.vue';
import DecisionBlock from './DecisionBlock.vue';
import Hl from '../Hl.vue';

const props = defineProps({ card: { type: Object, required: true }, item: { type: Object, required: true } });
const it = computed(() => props.item);
const d = computed(() => decDraft(props.card.id, props.item.id));
const name = computed(() => `dec-${props.item.id}`);
// The note folds behind "Add note". It is open when it holds text, when "I need more information" is picked (and stays open once opened), or when opened by hand.
// The field stays in the form (v-show), so the draft and the payload are the same as before.
const noteKey = computed(() => `${props.card.id}/${props.item.id}`);
const hasNote = computed(() => !!(d.value.note && d.value.note.trim()));
const noteOpen = computed(() => hasNote.value || !!decUi.note[noteKey.value]);
const noteBox = ref(null);
watch(() => d.value.pick, p => { if (infoPick(it.value, p)) decUi.note[noteKey.value] = true; }, { immediate: true });
function toggleNote() {
  decUi.note[noteKey.value] = !decUi.note[noteKey.value];
  if (decUi.note[noteKey.value]) nextTick(() => { const t = noteBox.value && noteBox.value.querySelector('textarea'); if (t) t.focus(); });
}
const rounds = computed(() => props.card.decision.rounds || { fresh: [], current: {} });
const fresh = computed(() => rounds.value.fresh.includes(it.value.id));
// reopened with "Change this answer": the earlier answer stays visible here until a new one is sent or you keep it
const earlier = computed(() => (decUi.reopen[noteKey.value] ? rounds.value.current[it.value.id] || null : null));
const escaping = computed(() => isEscape(d.value.pick) || d.value.picks.some(isEscape));
// "None of these" and "Other" answer the whole question, so picking one clears the rest, and picking an option clears them.
watch(() => d.value.picks.slice(), (now, was) => {
  if (!now.some(isEscape)) return;
  const added = now.filter(x => !was.includes(x)), esc = added.find(isEscape);
  d.value.picks = esc ? [esc] : now.filter(x => !isEscape(x));
});
const pick = computed(() => (it.value.min === it.value.max ? String(it.value.min) : `${it.value.min} to ${it.value.max}`));
</script>

<template>
  <fieldset :id="'q-' + it.id" class="dec" :data-dec="it.id" :data-type="it.type">
    <legend><hl :text="it.title" /><dt-badge v-if="fresh" class="dec-new">New question</dt-badge></legend>
    <p v-if="earlier" class="dec-earlier">
      <span>Your earlier answer: <strong><hl :text="earlier.text" /></strong><template v-if="earlier.note"> (note: <hl :text="earlier.note" />)</template>.</span>
      <dt-button link type="button" @click="keepAnswer(card, it.id)">Keep this answer</dt-button>
    </p>
    <markdown :text="it.question" />
    <decision-block v-for="(b, k) in it.blocks" :key="k" :block="b" />
    <template v-if="!it.supported">
      <p class="muted">This board cannot answer a {{ it.type }} decision yet. Say your answer in a comment below, or open the decision page.</p>
      <ul v-if="it.options" class="dec-list"><li v-for="o in it.options" :key="o.id"><hl :text="o.label" /></li></ul>
    </template>
    <template v-else>
      <dt-radio-group v-if="it.type === 'choice'" v-model="d.pick" :name="name">
        <div v-for="o in it.options" :key="o.id" class="opt">
          <dt-radio :value="o.id" :name="name">
            <dt-stack direction="row" align="center" gap="100" as="span"><hl :text="o.label" /><dt-badge v-if="it.recommended === o.id">Recommended</dt-badge></dt-stack>
            <template v-if="o.detail || o.pros.length || o.cons.length" #description>
              <markdown v-if="o.detail" :text="o.detail" />
              <ul v-if="o.pros.length || o.cons.length" class="dec-pc">
                <li v-for="x in o.pros" :key="'p' + x"><span aria-hidden="true">✓</span><span class="sr-only">Pro: </span> <hl :text="x" /></li>
                <li v-for="x in o.cons" :key="'c' + x"><span aria-hidden="true">✗</span><span class="sr-only">Con: </span> <hl :text="x" /></li>
              </ul>
            </template>
          </dt-radio>
        </div>
        <div class="opt opt--escape"><dt-radio :value="ESC.none" :name="name">{{ ESC_LABEL.none }}</dt-radio></div>
        <dt-input v-if="d.pick === ESC.none" v-model="d.note" class="dec-escape" type="textarea" rows="2" maxlength="4000" label="What is unclear? (optional)" placeholder="Tell the agent what you did not get or what is missing" />
        <div class="opt opt--escape"><dt-radio :value="ESC.other" :name="name">{{ ESC_LABEL.other }}</dt-radio></div>
        <dt-input v-if="d.pick === ESC.other" v-model="d.text" class="dec-escape" type="textarea" rows="2" maxlength="4000" label="Your answer" placeholder="Say it in your own words" />
      </dt-radio-group>
      <template v-else-if="it.type === 'multi'">
        <p class="muted">Pick {{ pick }}.</p>
        <dt-checkbox-group v-model="d.picks" :name="name">
          <div v-for="o in it.options" :key="o.id" class="opt">
            <dt-checkbox :value="o.id" :name="name">
              <hl :text="o.label" />
              <template v-if="o.detail" #description><markdown :text="o.detail" /></template>
            </dt-checkbox>
          </div>
          <div class="opt opt--escape"><dt-checkbox :value="ESC.none" :name="name">{{ ESC_LABEL.none }}</dt-checkbox></div>
          <dt-input v-if="d.picks.includes(ESC.none)" v-model="d.note" class="dec-escape" type="textarea" rows="2" maxlength="4000" label="What is unclear? (optional)" placeholder="Tell the agent what you did not get or what is missing" />
          <div class="opt opt--escape"><dt-checkbox :value="ESC.other" :name="name">{{ ESC_LABEL.other }}</dt-checkbox></div>
          <dt-input v-if="d.picks.includes(ESC.other)" v-model="d.text" class="dec-escape" type="textarea" rows="2" maxlength="4000" label="Your answer" placeholder="Say it in your own words" />
        </dt-checkbox-group>
      </template>
      <template v-else-if="it.type === 'toggle'">
        <p v-if="it.detail" class="muted"><hl :text="it.detail" /></p>
        <dt-radio-group v-model="d.pick" :name="name">
          <div class="opt"><dt-radio value="true" :name="name">Yes</dt-radio></div>
          <div class="opt"><dt-radio value="false" :name="name">No</dt-radio></div>
        </dt-radio-group>
      </template>
      <dt-input v-else-if="it.type === 'text'" v-model="d.text" type="textarea" rows="4" :maxlength="it.maxLength" :label="it.title" :show-label="false" :placeholder="it.placeholder || 'Your answer'" />
      <div v-if="it.type !== 'text'" v-show="!escaping" class="dec-note">
        <dt-button v-show="!hasNote" :id="'add-note-' + it.id" link type="button" class="dec-note__add" :aria-expanded="String(noteOpen)" :aria-controls="'note-wrap-' + it.id" @click="toggleNote">Add note</dt-button>
        <div v-show="noteOpen" :id="'note-wrap-' + it.id" ref="noteBox" class="dec-note__field">
          <dt-input v-model="d.note" type="textarea" rows="2" maxlength="4000" label="Notes (optional)" placeholder="Anything the agent should know" />
        </div>
      </div>
    </template>
  </fieldset>
</template>
