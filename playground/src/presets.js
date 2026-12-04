// The card variants the playground explores. Each preset is a set of slot choices; the dev card renders them.
export const PRESETS = [
  { id: 'today', name: 'Today', note: 'One shape for every kind; every field at the same weight.', chips: 'all', footer: 'all', title: 'title', ask: 'need', marks: 'all', badge: 'full' },
  { id: 'slots', name: 'Slot hierarchy', note: 'Fixed order: title, ask, badge, one meta line, two-item footer.', chips: 'deciding', footer: 'badge-age', title: 'title', ask: 'need', marks: 'one', badge: 'full' },
  { id: 'rollup', name: 'PR rollup', note: 'Chips become one line: 9 merged, 3 open, 1 closed.', chips: 'rollup', footer: 'badge-age', title: 'title', ask: 'need', marks: 'one', badge: 'full' },
  { id: 'diet', name: 'Footer diet', note: 'Badge and age only; agent, comments and progress move to the drawer.', chips: 'deciding', footer: 'badge-age', title: 'title', ask: 'need', marks: 'none', badge: 'full' },
  { id: 'tones', name: 'Five tones', note: 'The 14 labels collapse into 5 tones; the detail lives in the drawer.', chips: 'deciding', footer: 'badge-age', title: 'title', ask: 'need', marks: 'one', badge: 'tone' },
  { id: 'compact', name: 'Compact', note: 'Tighter by default; the full card on hover or selection.', chips: 'deciding', footer: 'badge-age', title: 'title', ask: 'need', marks: 'one', badge: 'full', compact: true },
  { id: 'ask-title', name: 'Ask-first title', note: 'For decision cards the question becomes the title.', chips: 'deciding', footer: 'badge-age', title: 'ask', ask: 'count', marks: 'one', badge: 'full' },
  { id: 'kinds', name: 'Kind-specific', note: 'Decision, PR and agent cards get tailored layouts instead of one shape.', chips: 'rollup', footer: 'badge-age', title: 'title', ask: 'need', marks: 'one', badge: 'full' },
  { id: 'risk-corner', name: 'Corner risk mark', note: 'Stale and blocked become a corner mark, not foot text.', chips: 'deciding', footer: 'badge-age', title: 'title', ask: 'need', marks: 'corner', badge: 'full' },
  { id: 'meter', name: 'Progress meter', note: 'A small 0/5 meter instead of the answered text.', chips: 'deciding', footer: 'badge-age', title: 'title', ask: 'need', marks: 'meter', badge: 'full' },
];

// The fake card the playground renders. No real data.
export const CARD = {
  title: 'Ada config agent',
  stream: 'Agent studio design',
  ref: 'LOOP-4375',
  branch: 'fix/ada-config-agent',
  prs: [
    { n: 13367, state: 'merged' }, { n: 13162, state: 'merged' }, { n: 13150, state: 'merged' },
    { n: 13438, state: 'merged' }, { n: 13480, state: 'closed' }, { n: 13483, state: 'merged' },
    { n: 14109, state: 'closed' }, { n: 14185, state: 'merged' }, { n: 14244, state: 'merged' },
    { n: 14297, state: 'merged' }, { n: 14328, state: 'merged' }, { n: 14834, state: 'merged' },
    { n: 14839, state: 'merged' }, { n: 14835, state: 'approved' }, { n: 14842, state: 'open' },
    { n: 14939, state: 'open' }, { n: 14944, state: 'open' },
  ],
  deciding: 14835,
  need: 'Address the two comments on the totals block.',
  question: 'Round 3: do the changes look right?',
  badge: 'Checks failing',
  tone: 'Risk',
  agent: 'Terminal gone',
  comments: 4,
  progress: { n: 0, m: 5 },
  marks: ['Stale'],
  age: '17h ago',
};

export const TONES = {
  'Needs you': ['Awaiting you', 'Responding', 'With chief', 'Answered'],
  Moving: ['Working', 'Awaiting review', 'Approved, waiting for checks'],
  Risk: ['Blocked', 'Changes requested', 'Conflicts', 'Checks failing'],
  Ready: ['Mergeable'],
  Rest: ['Idle', 'Done', 'Closed, not merged'],
};

// Same mapping as lib/columns.js BADGE, plus the tone each label belongs to.
export const BADGE = {
  'Responding': 'ai', 'Working': 'info', 'Idle': '', 'Blocked': 'critical', 'Awaiting you': 'warning',
  'Awaiting review': 'bulletin', 'Mergeable': 'positive', 'Approved, checks running': 'info', 'Approved, checks failing': 'critical',
  'Done': '', 'Answered': 'positive', 'With chief': 'magenta', 'Approved, waiting for checks': 'bulletin',
  'Approved, not mergeable yet': 'bulletin', 'Changes requested': 'critical', 'Conflicts': 'critical', 'Checks failing': 'critical', 'Closed, not merged': '',
};
