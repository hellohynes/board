// The views that fill the work area besides the Board, and the drawer views (Settings, Chat with a lead, New effort). App.vue renders these.
import './components/views/views.css';
import StreamsView from './components/views/StreamsView.vue';
import EffortsView from './components/views/EffortsView.vue';
import ArchivedView from './components/views/ArchivedView.vue';
import SettingsView from './components/views/SettingsView.vue';
import ChatView from './components/views/ChatView.vue';
import EffortView from './components/views/EffortView.vue';
import BriefingView from './components/views/BriefingView.vue';

export { StreamsView, EffortsView, ArchivedView, SettingsView, ChatView, EffortView, BriefingView };
export const PAGE_VIEWS = { efforts: EffortsView, streams: StreamsView, archived: ArchivedView, briefing: BriefingView };
export const DRAWER_VIEWS = { settings: SettingsView, chat: ChatView, effort: EffortView };
