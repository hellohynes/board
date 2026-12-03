// The views that fill the work area besides the Board, and the drawer views (Settings, Chat with a lead, New effort). App.vue renders these.
import './components/views/views.css';
import StreamsView from './components/views/StreamsView.vue';
import ArchivedView from './components/views/ArchivedView.vue';
import SettingsView from './components/views/SettingsView.vue';
import ChatView from './components/views/ChatView.vue';
import EffortView from './components/views/EffortView.vue';

export { StreamsView, ArchivedView, SettingsView, ChatView, EffortView };
export const PAGE_VIEWS = { streams: StreamsView, archived: ArchivedView };
export const DRAWER_VIEWS = { settings: SettingsView, chat: ChatView, effort: EffortView };
