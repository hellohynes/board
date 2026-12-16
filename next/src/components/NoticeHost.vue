<script setup>
// Notices as toasts at the bottom left: the board server is unreachable, the connection was lost, the board data could not be read.
// (Background failures such as a card-writer error or an unreadable board file are not toasts: they go to board health, lib/health.js.)
// Icon + text, "Details" for the raw message, Dismiss, and Retry where one helps. A failing Now-panel source (one notice per source) offers Reconnect
// (the terminal command that stores a new login, shown here but never typed here) and Refresh (recheck every source).
// They never take focus and never time out. Rules and wording are in lib/notices.js (ported from the current page).
import { DtButton, DtCollapsible, DtToast } from '@dialpad/dialtone-vue';
import { DtIconAlertCircle, DtIconChevronDown, DtIconChevronRight, DtIconClose, DtIconRefresh, DtIconWifiOff } from '@dialpad/dialtone-icons/vue';
import { ui } from '../store.js';
import { detailsOpen, dismiss, notices, reconnectOpen, retry } from '../lib/notices.js';
import { briefing, refreshBriefing } from '../lib/briefingStore.js';
import { copyToClipboard } from '../lib/copy.js';
import '../styles/notices.css';

// After a dismiss from the keyboard the focus moves to the next notice's first button, as on the current page; with none left it stays on the page.
function onDismiss(n, e) {
  const host = e.currentTarget.closest('.notices');
  const hadFocus = host && host.contains(document.activeElement);
  dismiss(n);
  if (hadFocus) requestAnimationFrame(() => { const b = document.querySelector('.notices [data-notice-act]'); if (b) b.focus({ preventScroll: true }); });
}
</script>

<template>
  <div v-if="notices.length" id="notices" class="notices" aria-label="Notices">
    <dt-toast v-for="n in notices" :key="n.key" open class="notice" :class="{ 'notice--source': n.source }" :data-notice-key="n.key" :kind="n.kind" :role="n.alert ? 'alert' : 'status'" :header-text="n.title" :show-close="false">
      <template #icon><dt-icon-wifi-off v-if="n.key === 'conn' && ui.loaded" size="300" /><dt-icon-alert-circle v-else size="300" /></template>
      {{ n.message }}
      <dt-collapsible v-if="n.details && n.details.length" class="notice__details" element-type="span" content-element-type="span" :open="!!detailsOpen[n.key]">
        <template #anchor="{ attrs }">
          <dt-button v-bind="attrs" importance="clear" kind="muted" size="100" @click="detailsOpen[n.key] = !detailsOpen[n.key]">
            <template #startIcon><dt-icon-chevron-down v-if="detailsOpen[n.key]" size="200" /><dt-icon-chevron-right v-else size="200" /></template>Details
          </dt-button>
        </template>
        <template #content><span v-for="(d, i) in n.details" :key="i" class="notice__detail">{{ d }}</span></template>
      </dt-collapsible>
      <div v-if="n.reconnect && reconnectOpen[n.key]" class="notice__reconnect">
        <span class="notice__hint">Run this in a terminal. {{ n.reconnect.hint }} The token never goes through this page.</span>
        <code class="notice__cmd">{{ n.reconnect.command }}</code>
        <span class="notice__reconnect-acts">
          <dt-button importance="outlined" kind="muted" size="100" @click="copyToClipboard(n.reconnect.command)">Copy command</dt-button>
          <dt-button importance="outlined" size="100" :disabled="briefing.forcing" :data-notice-act="'check'" @click="refreshBriefing(n.source)">Retry</dt-button>
        </span>
      </div>
      <template #action>
        <template v-if="n.source">
          <dt-button v-if="n.reconnect" importance="outlined" size="100" :data-notice-act="'reconnect'" :aria-expanded="String(!!reconnectOpen[n.key])" @click="reconnectOpen[n.key] = !reconnectOpen[n.key]">Reconnect</dt-button>
          <dt-button importance="outlined" size="100" :disabled="briefing.forcing" :data-notice-act="'refresh'" @click="refreshBriefing()">
            <template #startIcon><dt-icon-refresh size="200" /></template>Refresh
          </dt-button>
        </template>
        <dt-button v-if="n.retry && !n.source" importance="outlined" size="100" :data-notice-act="'retry'" @click="retry(n)">
          <template #startIcon><dt-icon-refresh size="200" /></template>{{ n.retry === 'conn' ? 'Retry now' : 'Retry' }}
        </dt-button>
        <dt-button importance="clear" kind="muted" size="100" aria-label="Dismiss" title="Dismiss" :data-notice-act="'dismiss'" @click="onDismiss(n, $event)">
          <template #startIcon><dt-icon-close size="200" /></template>
        </dt-button>
      </template>
    </dt-toast>
  </div>
</template>
