// prs.state is the state of a PR as the board stored it when it linked the PR ('open'); the final state (merged or closed) lives in pr_final, written when
// GitHub reports it. Readers (efforts, the archive gate, board_task) read prs.state, so it is kept true here instead of in each writer:
//   - a backfill puts pr_final's state on every prs row that disagrees (once true, it is a no-op);
//   - a trigger on pr_final copies the state to the PR's rows when pr_final is written;
//   - a trigger on prs gives a PR linked after it finished its final state at once.
// pr_final's key is "<repo>#<number>", the same as prs.repo || '#' || prs.n.
export function migratePrState(db) {
  const key = "prs.repo || '#' || prs.n";
  db.exec(`UPDATE prs SET state = (SELECT f.state FROM pr_final f WHERE f.key = ${key})
    WHERE EXISTS (SELECT 1 FROM pr_final f WHERE f.key = ${key} AND f.state IS NOT prs.state)`);
  for (const op of ['INSERT', 'UPDATE']) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS pr_final_state_${op.toLowerCase()} AFTER ${op} ON pr_final
      BEGIN UPDATE prs SET state = NEW.state WHERE repo || '#' || n = NEW.key AND state IS NOT NEW.state; END`);
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS prs_state_from_final AFTER INSERT ON prs
    WHEN EXISTS (SELECT 1 FROM pr_final f WHERE f.key = NEW.repo || '#' || NEW.n)
    BEGIN UPDATE prs SET state = (SELECT f.state FROM pr_final f WHERE f.key = NEW.repo || '#' || NEW.n)
      WHERE task_id = NEW.task_id AND repo IS NEW.repo AND n = NEW.n; END`);
}
