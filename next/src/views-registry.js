// The views that fill the work area besides the Board, and the drawer views (Settings, Chat with a lead, New effort). App.vue renders these.
import './components/views/views.css';
import StreamsView from './components/views/StreamsView.vue';
import EffortsView from './components/views/EffortsView.vue';
import OrganizeView from './components/views/OrganizeView.vue';
import ArchivedView from './components/views/ArchivedView.vue';
import SettingsView from './components/views/SettingsView.vue';
import ChatView from './components/views/ChatView.vue';
import EffortView from './components/views/EffortView.vue';
import EffortCardView from './components/views/EffortCardView.vue';

export { StreamsView, EffortsView, OrganizeView, ArchivedView, SettingsView, ChatView, EffortView, EffortCardView };
export const PAGE_VIEWS = { efforts: EffortsView, organize: OrganizeView, streams: StreamsView, archived: ArchivedView };
export const DRAWER_VIEWS = { settings: SettingsView, chat: ChatView, effort: EffortView, effortcard: EffortCardView };
