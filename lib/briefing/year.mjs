// The past-year contribution chart: GitHub's contribution calendar for the work account, as a 7 by 53 grid.
// The fetcher stores the calendar as plain [date, count] pairs (fetch/github.mjs); this turns them into the payload's `year`.
import { addDays, weekdayIndex } from './util.mjs';
import { isConnected } from './inputs.mjs';

export const YEAR_WEEKS = 53;

// Week columns, Sunday on top, 53 of them, the last one holding `today`. A day before the first day GitHub gave, or after today, is null
// (the partial first and last weeks); a day inside the range that GitHub left out is 0. Returns { from, weeks: [[count|null x 7] x 53] },
// where `from` is the Sunday of the first column (a cell's date is `from` plus 7 * week + row days).
export function yearGrid(days, today) {
  const counts = new Map((days || []).map(([date, count]) => [date, Number(count) || 0]));
  const first = [...counts.keys()].sort()[0];
  const from = addDays(today, -weekdayIndex(today) - 7 * (YEAR_WEEKS - 1));
  const weeks = Array.from({ length: YEAR_WEEKS }, (_, w) => Array.from({ length: 7 }, (_, r) => {
    const date = addDays(from, 7 * w + r);
    return first === undefined || date < first || date > today ? null : counts.get(date) || 0;
  }));
  return { from, weeks };
}

// The briefing's `year`: null when GitHub is not connected or nothing was ever asked; else the grid, its total and when it was read.
// `error` is set while the last read failed (any grid shown is then the last good one, or none): the page keeps the 14-day grid and says so.
export function yearSection(ctx) {
  if (!isConnected(ctx.inputs, 'github')) return null;
  const gh = ctx.data('github'), y = gh.year && Array.isArray(gh.year.days) ? gh.year : null, error = gh.yearError || null;
  if (!y && !error) return null;
  const grid = y ? yearGrid(y.days, ctx.today) : { from: null, weeks: [] };
  return { from: grid.from, to: ctx.today, total: y ? Number(y.total) || 0 : 0, asOf: y ? y.fetchedAt || null : null, weeks: grid.weeks, error };
}
