import { createApp } from 'vue';
import '@dialpad/dialtone/css';
import '@dialpad/dialtone/tokens/layered/tokens-core.css';
import '@dialpad/dialtone/tokens/layered/tokens-base-colors.css';
import '@dialpad/dialtone/tokens/layered/tokens-dp-colors.css';
// The board's own card chrome, so the playground shows the real card look (one source, no drift).
import '../../next/src/styles/board.css';
import './styles.css';
import App from './App.vue';

createApp(App).mount('#app');
