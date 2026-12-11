<script setup>
// What the rules did or noticed on this card: the "agent has not picked this up" flag, the one-click archive suggestion, the Cleanup tray
// (background jobs after a merge, with the guard's refusal reason and a Retry) and the lines that name who moved the card (Rule).
// The server sends these on the card (lib/rules.mjs, decorate); this component only draws them and posts the two actions.
import { computed } from 'vue';
import { DtBadge, DtButton } from '@dialpad/dialtone-vue';
import { postJson, reloadState } from '../../store.js';
import { setArchived, toast } from '../../lib/drawer.js';
import { stamp } from '../../lib/clock.js';

const props = defineProps({ card: { type: Object, required: true } });
const c = computed(() => props.card);
const jobs = computed(() => (c.value.cleanup && c.value.cleanup.jobs) || []);
const moves = computed(() => c.value.moves || []);
const KIND = { worktree: 'Remove worktree', branch: 'Delete branch', server: 'Stop review server' };
const CHIP = { queued: 'default', running: 'info', done: 'positive', refused: 'warning', error: 'critical' };
const retryable = j => j.status === 'refused' || j.status === 'error';

async function retry(j) {
  let r;
  try { r = await postJson(`/api/jobs/${j.id}/retry`, {}); } catch { toast('Could not reach the board server.'); return; }
  if (!r.ok) { toast('Could not retry the cleanup. ' + (r.error || 'Try again.')); return; }
  try { await reloadState(); } catch { toast('Could not reach the board server.'); }
}
const archiveNow = () => setArchived(c.value.id, true, c.value.archiveSuggested.reason);
</script>

<template>
  <section v-if="c.quietSince && !c.archived" class="rule-note" role="status" aria-label="Agent has not picked this up">
    <p><dt-badge type="warning" text="Quiet" /> Agent has not picked this up. You answered {{ stamp(c.quietSince) }} and nothing has come back.</p>
  </section>
  <section v-if="c.archiveSuggested && !c.archived" class="rule-note" role="status" aria-label="Suggest archive">
    <p><dt-badge text="Suggest archive" /> {{ c.archiveSuggested.reason }}</p>
    <p><dt-button importance="outlined" size="100" :data-suggest-archive="c.id" @click="archiveNow">Archive it</dt-button></p>
  </section>
  <section v-if="jobs.length" class="rule-note" aria-label="Cleanup">
    <h3 class="rule-note__head">Cleanup</h3>
    <ul class="rule-note__jobs">
      <li v-for="j in jobs" :key="j.id" :data-job="j.id">
        <dt-badge :type="CHIP[j.status]" :text="j.status" />
        <span class="rule-note__what"><strong>{{ KIND[j.kind] || j.kind }}</strong> <code>{{ j.target }}</code></span>
        <span v-if="j.detail" class="muted rule-note__why">{{ j.detail }}</span>
        <dt-button v-if="retryable(j)" importance="outlined" size="100" :data-retry-job="j.id" @click="retry(j)">Retry</dt-button>
      </li>
    </ul>
    <p v-if="jobs.some(j => j.status === 'refused' && j.kind === 'worktree')" class="muted">Nothing was removed and there is no force option. Push or commit the work, then retry.</p>
  </section>
  <section v-if="moves.length" class="rule-note" aria-label="Moved by rules">
    <h3 class="rule-note__head">Moved by</h3>
    <ul class="rule-note__moves">
      <li v-for="(m, i) in moves" :key="i">
        <dt-badge text="Rule" /> <span class="muted">{{ m.rule }}</span> <span class="muted">{{ stamp(m.at) }}</span>
        <span class="rule-note__why">{{ m.facts }}</span>
      </li>
    </ul>
  </section>
</template>
