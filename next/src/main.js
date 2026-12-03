import { createApp } from 'vue';
import { DtFocusgroupDirective, DtFocustrapDirective, DtScrollbarDirective, DtTooltipDirective } from '@dialpad/dialtone-vue';
import '@dialpad/dialtone/css';
import '@dialpad/dialtone/tokens/layered/tokens-core.css';
import '@dialpad/dialtone/tokens/layered/tokens-base-colors.css';
import '@dialpad/dialtone/tokens/layered/tokens-dp-colors.css';
import './styles/board.css';
import { ready } from './lib/theme.js';
import App from './App.vue';

// Dialtone components (DtBox, DtPopover, DtSplitButton) use these directives, so they are registered once here.
const app = createApp(App).use(DtScrollbarDirective).use(DtTooltipDirective).use(DtFocustrapDirective).use(DtFocusgroupDirective);
ready.then(() => app.mount('#app')); // the saved theme is on the page before the first paint
