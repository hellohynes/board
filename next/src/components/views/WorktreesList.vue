<script setup>
// Worktrees and branches, on the Efforts tab. Read from the server's cached scan; "Scan now" asks for a fresh one. Every row has ONE button, Remove: it goes
// through the guard on the server (no force), a refusal shows the guard's reason on the row, and there is no select-all and no bulk remove.
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import { DtButton } from '@dialpad/dialtone-vue';
import { toast } from '../../lib/drawer.js';
import { checkedText, contentNote, countsText, groupWorktrees, linkText, linkWhy, rowFacts, rowName, rowWhere } from '../../lib/worktrees.js';
import { loadWorktrees, removeWorktreeItem, scanWorktrees } from '../../lib/worktreesApi.js';
import './worktrees.css';

const scan = ref(null);
const open = ref(false);
const kind = ref('worktree');
const scanning = ref(false);
const failed = ref('');
const busy = reactive({}); // item id -> true while its Remove runs
const refused = reactive({}); // item id -> the guard's reasons
const eventWarn = ref(''); // the last removal whose event could not be written
let poll = null;

const items = computed(() => (scan.value ? scan.value.items : []));
const groups = computed(() => groupWorktrees(items.value, kind.value));
const worktreeCount = computed(() => items.value.filter(i => i.kind === 'worktree').length);
const branchCount = computed(() => items.value.filter(i => i.kind === 'branch').length);
const badRepos = computed(() => (scan.value ? scan.value.repos.filter(r => !r.ok) : []));

async function refresh() {
  try { const j = await loadWorktrees(); if (j.ok && j.scan) scan.value = j.scan; failed.value = ''; return j; }
  catch { failed.value = 'Could not reach the board server.'; return null; }
}
async function scanNow() {
  if (scanning.value) return;
  scanning.value = true; failed.value = '';
  try { const j = await scanWorktrees(); if (j.ok && j.scan) scan.value = j.scan; else failed.value = j.error || 'The scan failed.'; }
  catch { failed.value = 'Could not reach the board server.'; }
  finally { scanning.value = false; }
}
async function remove(it) {
  if (busy[it.id]) return;
  busy[it.id] = true; delete refused[it.id];
  try {
    const j = await removeWorktreeItem(it.id);
    if (j.scan) scan.value = j.scan;
    eventWarn.value = j.eventError ? `The removal event for ${rowName(it)} was not written: ${j.eventError}` : '';
    if (j.ok) toast(`Removed ${rowName(it)}${j.deletedBranch ? ` and its merged branch` : ''}`);
    else refused[it.id] = j.reasons && j.reasons.length ? j.reasons : [j.error || 'The board could not remove it.'];
  } catch { refused[it.id] = ['Could not reach the board server.']; }
  finally { delete busy[it.id]; }
}
onMounted(async () => {
  const j = await refresh();
  if (j && j.ok && !j.scan && !j.running) scanNow();
  poll = setInterval(() => { if (!scanning.value) refresh(); }, 60e3); // picks up the server's own 10-minute scans
});
onUnmounted(() => clearInterval(poll));
</script>

<template>
  <section class="wtl" aria-label="Worktrees and branches" data-worktrees>
    <div class="wtl__head">
      <dt-button class="wtl__toggle" importance="clear" kind="muted" size="200" :aria-expanded="String(open)" aria-controls="wtl-body" data-wt-toggle @click="open = !open">Worktrees and branches</dt-button>
      <span class="wtl__counts" data-wt-counts>{{ scan ? countsText(scan.counts) : 'Scanning...' }}</span>
      <span class="wtl__checked" data-wt-checked>{{ checkedText(scan) }}</span>
      <dt-button size="100" importance="outlined" :disabled="scanning" data-wt-scan @click="scanNow">{{ scanning ? 'Scanning...' : 'Scan now' }}</dt-button>
    </div>
    <div v-show="open" id="wtl-body" class="wtl__body">
      <p v-if="failed" class="wtl__warn" role="alert">{{ failed }}</p>
      <p v-for="r in badRepos" :key="r.path" class="wtl__warn" data-wt-badrepo>Could not read {{ r.path.replace(/^\/Users\/[^/]+/, '~') }}: {{ r.error }}</p>
      <p v-if="eventWarn" class="wtl__warn" role="alert" data-wt-eventwarn>{{ eventWarn }}</p>
      <p v-if="scan && scan.processes && !scan.processes.ok" class="wtl__warn" data-wt-procwarn>The process check could not run ({{ scan.processes.error }}), so no worktree is marked safe.</p>
      <p v-if="scan && scan.terminals && !scan.terminals.ok" class="wtl__warn" data-wt-herdrwarn>Herdr is not answering, so its terminal list is skipped. Processes and board runs are still checked.</p>
      <p v-if="scan && scan.capped" class="wtl__warn">This scan stopped at its git call limit; some facts are unknown.</p>
      <div class="wtl__filter" role="group" aria-label="Show">
        <dt-button size="100" :importance="kind === 'worktree' ? 'outlined' : 'clear'" :aria-pressed="String(kind === 'worktree')" data-wt-kind="worktree" @click="kind = 'worktree'">Worktrees ({{ worktreeCount }})</dt-button>
        <dt-button size="100" :importance="kind === 'branch' ? 'outlined' : 'clear'" :aria-pressed="String(kind === 'branch')" data-wt-kind="branch" @click="kind = 'branch'">Branches ({{ branchCount }})</dt-button>
        <dt-button size="100" :importance="kind === 'all' ? 'outlined' : 'clear'" :aria-pressed="String(kind === 'all')" data-wt-kind="all" @click="kind = 'all'">All</dt-button>
      </div>
      <p v-if="scan && !groups.length" class="empty empty--small">Nothing here.</p>
      <div v-for="g in groups" :key="g.key" class="wtl__group" :data-wt-group="g.key">
        <h3 class="wtl__group-title">{{ g.title }}: {{ g.rows.length }} <span class="wtl__group-note">{{ g.note }}</span></h3>
        <ul class="wtl__list">
          <li v-for="it in g.rows" :key="it.id" class="wtl__row" :data-wt="it.id" :data-wt-class="it.class">
            <div class="wtl__main">
              <div class="wtl__line">
                <span class="wtl__name">{{ rowName(it) }}</span>
                <span class="wtl__repo">{{ it.repo }}</span>
                <span class="wtl__class" :class="'wtl__class--' + it.class.replace(/ /g, '-')">{{ it.class }}</span>
              </div>
              <div class="wtl__where">{{ rowWhere(it) }}<template v-if="it.kind === 'worktree' && it.branch"> · {{ it.branch }}</template></div>
              <div class="wtl__facts">{{ rowFacts(it).join(' · ') }}</div>
              <div v-if="it.reasons && it.reasons.length" class="wtl__why">{{ it.reasons.join('; ') }}</div>
              <div v-if="contentNote(it)" class="wtl__facts" data-wt-content>{{ contentNote(it) }}</div>
              <div class="wtl__link" :data-wt-link="it.link.state">
                <span class="wtl__effort">{{ linkText(it.link) }}</span>
                <span v-if="it.link.efforts.length" class="wtl__linkwhy">{{ linkWhy(it.link) }}</span>
              </div>
              <ul v-if="refused[it.id]" class="wtl__refused" role="alert" :data-wt-refused="it.id">
                <li v-for="(reason, i) in refused[it.id]" :key="i">Refused: {{ reason }}</li>
              </ul>
            </div>
            <dt-button size="100" importance="outlined" kind="danger" :disabled="busy[it.id]" :data-wt-remove="it.id" @click="remove(it)">{{ busy[it.id] ? 'Removing...' : 'Remove' }}</dt-button>
          </li>
        </ul>
      </div>
      <p class="osuggest__note">Nothing is removed until you press Remove on a row. The board checks it again first and refuses a dirty or unpushed one.</p>
    </div>
  </section>
</template>
