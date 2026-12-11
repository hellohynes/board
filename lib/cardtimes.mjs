// The dates the drawer shows under a card's title. Cards do not store a created time, so it is derived: the earliest of the
// card's first event, a decision card's folder date and a stored createdAt. "Touched" is the newest of the card's own edit times,
// its task row and its latest event (lastActivity in efforts.mjs).
import { lastActivity } from './efforts.mjs';

export function cardTimes(db) {
  const out = new Map();
  if (!db) return out;
  for (const r of db.prepare('SELECT task_id, MIN(at) AS first, MAX(at) AS last FROM events WHERE task_id IS NOT NULL AND shadow = 0 GROUP BY task_id').all()) out.set(r.task_id, { first: r.first, last: r.last });
  for (const r of db.prepare('SELECT id, updated_at FROM tasks').all()) out.set(r.id, { ...(out.get(r.id) || {}), updated: r.updated_at });
  return out;
}

const ms = v => { const t = Date.parse(v || ''); return Number.isNaN(t) ? null : t; };

export function withCardTimes(card, t = {}) {
  const day = card.decision && /^\d{4}-\d{2}-\d{2}$/.test(card.decision.date || '') ? card.decision.date + 'T12:00:00' : null;
  const born = [t.first, day, card.createdAt].map(ms).filter(x => x != null);
  const touchedAt = lastActivity(card, t.updated || null, [t.last]);
  return { ...card, ...(born.length ? { createdAt: new Date(Math.min(...born)).toISOString() } : {}), ...(touchedAt ? { touchedAt } : {}) };
}
