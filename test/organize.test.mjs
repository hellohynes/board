import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';

test('GET /api/organize returns the areas, counts and unplaced cards for a tiny store, and writes nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-organize-'));
  try {
    for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-16T08:00:00.000Z', streams: [], cards: [] }));
    const areas = join(dir, 'areas.json');
    writeFileSync(areas, JSON.stringify({ unsortedArea: 'unsorted', areas: [
      { id: 'a', name: 'Area A', efforts: [{ id: 'alpha', tags: ['kits'] }, { id: 'ghost' }] },
      { id: 'empty', name: 'Empty area', efforts: [] },
      { id: 'unsorted', name: 'Unsorted', efforts: [] },
    ] }));
    const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
    db.prepare('INSERT INTO streams (id, name) VALUES (?, ?)').run('alpha', 'Alpha');
    const eff = db.prepare('INSERT INTO efforts (id, title, state, parent_id) VALUES (?, ?, ?, ?)');
    eff.run('alpha', 'Alpha', 'open', null); eff.run('alpha-1', 'Phase one', 'open', 'alpha'); eff.run('stray', 'Stray', 'open', null);
    const task = db.prepare('INSERT INTO tasks (id, effort_id, stream_id, title, kind, updated_at, done_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const recent = new Date().toISOString();
    task.run('t1', 'alpha', null, 'Live in alpha', 'card', recent, null);
    task.run('t2', 'alpha-1', null, 'Live in the phase', 'card', recent, null);
    task.run('t3', 'alpha', null, 'Done in alpha', 'card', recent, recent);
    task.run('t4', null, 'alpha', 'Unplaced, names alpha', 'card', recent, null);
    task.run('t5', null, null, 'No effort, no stream', 'decision', recent, null);
    const before = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
    db.close();

    const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions: join(dir, 'sessions'), streamsDir: join(dir, 'streams'), store: 'sqlite', db: dbFile, organizeFile: areas });
    try {
      const j = await (await fetch(`http://127.0.0.1:${board.port}/api/organize`)).json();
      assert.equal(j.ok, true);
      assert.deepEqual(Object.keys(j).sort(), ['areas', 'asOf', 'counts', 'keepDays', 'noEffortNoStream', 'ok', 'quietDays', 'streamWithoutEffort', 'suggested']);
      assert.deepEqual(j.areas.map(a => a.id), ['a', 'empty', 'unsorted']);
      const alpha = j.areas[0].efforts[0];
      assert.deepEqual(Object.keys(alpha).sort(), ['area', 'areaSaved', 'id', 'keptUntil', 'lastActivity', 'liveCards', 'milestones', 'quiet', 'state', 'stateReason', 'tags', 'tagsSaved', 'title', 'totalCards', 'unplaced']);
      assert.deepEqual([alpha.liveCards, alpha.totalCards, alpha.quiet, alpha.tags], [2, 3, false, ['kits']]); // the phase's card counts toward the parent
      assert.deepEqual(alpha.milestones.map(m => m.id), ['alpha-1']);
      assert.deepEqual(alpha.unplaced.map(c => c.id), ['t4']);
      assert.deepEqual(j.areas[2].efforts.map(e => [e.id, e.quiet]), [['stray', true]], 'an effort the file does not list lands in Unsorted');
      assert.deepEqual(j.noEffortNoStream.map(c => c.id), ['t5']);
    } finally { await board.close(); }
    const after = openDb(dbFile); try { assert.equal(after.prepare('SELECT COUNT(*) AS n FROM tasks').get().n, before); } finally { after.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('every card in /api/state carries the area of its effort: saved choice, else the draft file, phases take the parent\'s, none stays null', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-card-area-'));
  try {
    for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
    const card = id => ({ id, title: id, col: 'idle', status: 'Idle', updatedAt: '2026-12-05T07:00:00.000Z', drawer: { changed: 'x' } });
    writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-16T08:00:00.000Z', streams: [], cards: [...['c-alpha', 'c-phase', 'c-saved', 'c-stray', 'c-none'].map(card)] }));
    const areas = join(dir, 'areas.json');
    writeFileSync(areas, JSON.stringify({ unsortedArea: 'unsorted', areas: [
      { id: 'a', name: 'Area A', efforts: [{ id: 'alpha' }, { id: 'saved' }] }, { id: 'b', name: 'Area B', efforts: [] }, { id: 'unsorted', name: 'Unsorted', efforts: [] },
    ] }));
    const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
    importBoard(db, { dir, streamsDir: join(dir, 'streams'), sessionsDir: join(dir, 'sessions') });
    const eff = db.prepare('INSERT INTO efforts (id, title, state, parent_id, organize_area) VALUES (?, ?, ?, ?, ?)');
    eff.run('alpha', 'Alpha', 'open', null, null); eff.run('alpha-1', 'Phase', 'open', 'alpha', null); eff.run('saved', 'Saved', 'open', null, 'b'); eff.run('stray', 'Stray', 'open', null, null);
    const link = db.prepare('UPDATE tasks SET effort_id = ? WHERE id = ?');
    link.run('alpha', 'c-alpha'); link.run('alpha-1', 'c-phase'); link.run('saved', 'c-saved'); link.run('stray', 'c-stray');
    db.close();
    const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions: join(dir, 'sessions'), streamsDir: join(dir, 'streams'), store: 'sqlite', db: dbFile, organizeFile: areas });
    try {
      const st = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
      const got = Object.fromEntries(st.board.cards.map(c => [c.id, c.area]));
      assert.deepEqual(got, { 'c-alpha': 'a', 'c-phase': 'a', 'c-saved': 'b', 'c-stray': 'unsorted', 'c-none': null });
      const org = await (await fetch(`http://127.0.0.1:${board.port}/api/organize`)).json();
      for (const a of org.areas) for (const e of a.efforts) assert.equal(st.board.cards.find(c => c.effortId === e.id).area, a.id, 'the card area is the Organize page area');
    } finally { await board.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
