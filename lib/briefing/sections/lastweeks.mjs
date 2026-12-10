// Last two weeks: per org, merged PRs the user authored plus tickets the user closed, per day (14 days ending today).
// Ada tickets come from Linear, Dialpad tickets from Jira.
import { rowId, plural, localDate, addDays, ms } from '../util.mjs';
import { isConnected, connectedOrgs } from '../inputs.mjs';

const ORGS = [{ org: 'ada', label: 'Ada', ticketSource: 'linear', ticketLabel: 'Linear' }, { org: 'dialpad', label: 'Dialpad', ticketSource: 'jira', ticketLabel: 'Jira' }];

export function lastTwoWeeks(ctx) {
  const dates = Array.from({ length: 14 }, (_, i) => addDays(ctx.today, i - 13));
  const first = dates[0];
  const bucket = (list, atKey, filter = () => true) => {
    const m = new Map(dates.map(d => [d, 0]));
    for (const x of list) { if (!filter(x) || ms(x[atKey]) == null) continue; const d = localDate(x[atKey], ctx.tz); if (m.has(d)) m.set(d, m.get(d) + 1); }
    return m;
  };
  const gh = ctx.data('github');
  const orgs = ORGS.map(o => {
    const prsOk = connectedOrgs(ctx.inputs, 'github').includes(o.org), ticketsOk = connectedOrgs(ctx.inputs, o.ticketSource).includes(o.org);
    const prs = bucket(gh.mergedPrs || [], 'mergedAt', p => p.org === o.org);
    const tk = o.ticketSource === 'linear' ? bucket(ctx.data('linear').completed || [], 'completedAt') : bucket(ctx.data('jira').resolved || [], 'resolvedAt');
    const days = dates.map(date => ({ date, prs: prs.get(date), tickets: tk.get(date) }));
    const p = days.reduce((n, d) => n + d.prs, 0), t = days.reduce((n, d) => n + d.tickets, 0);
    const totalLine = !prsOk && !ticketsOk ? 'Not connected' : `${prsOk ? `${plural(p, 'PR')} merged` : 'PRs not connected'}, ${ticketsOk ? `${plural(t, 'ticket')} closed` : 'tickets not connected'}`;
    return { org: o.org, label: o.label, days, totalLine, _o: o, _prsOk: prsOk, _ticketsOk: ticketsOk };
  });
  const clean = orgs.map(({ _o, _prsOk, _ticketsOk, ...rest }) => rest);
  const rows = orgs.map(x => ({
    id: rowId('github', `lastweeks:${x.org}`), org: x.org, subject: x.label, rest: ` ${x.totalLine}`, href: null, refs: [], mine: true,
    detail: { summary: `Per day from ${first} to ${ctx.today}.`, items: x.days.filter(d => d.prs || d.tickets).map(d => ({ text: `${d.date}: ${plural(d.prs, 'PR')}, ${plural(d.tickets, 'ticket')}`, url: null, kind: 'issue' })) },
    sources: [
      { system: 'github', link: null, rule: x._prsOk ? 'PRs you authored that merged in the last 14 days (GitHub search)' : 'GitHub is not connected for this org' },
      { system: x._o.ticketSource, link: null, rule: x._ticketsOk ? `${x._o.ticketLabel} tickets you closed in the last 14 days` : `${x._o.ticketLabel} is not connected` },
    ],
    action: { kind: 'none', label: '', draft: null },
  }));
  return { rows, more: 0, grid: { orgs: clean }, orgs: clean, anyConnected: ['github', 'linear', 'jira'].some(s => isConnected(ctx.inputs, s)) };
}
