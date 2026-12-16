// One adapter turns an effort into its card (decision 3). A click opens the card in the same tab, after the
// camera view is saved in this page's address, so Back returns to the same view. Cmd or Ctrl click, or a
// middle click, opens it in a new tab, like a normal link. The main page opens a card from /#card=<id>.
// The link is followed with sample data too (round 5 item 7: an explicit Open card or Cmd click goes to the card;
// the board shows the card if it exists there). ?follow=0 keeps the page and only records the link.
export function createCardAdapter({ live, log, beforeLeave }) {
  const follow = live || new URLSearchParams(location.search).get('follow') !== '0';
  const opened = [];
  function open(effort, ev, which = 'effort') {
    const id = which === 'decision' ? (effort.decisionCardId || effort.cardId) : effort.cardId;
    if (!id) { log(`no card for ${effort.id}`); return null; }
    const url = `/#card=${encodeURIComponent(id)}`;
    const newTab = !!(ev && (ev.metaKey || ev.ctrlKey || ev.button === 1));
    opened.push({ effortId: effort.id, url, newTab, which });
    log(`${which} card for ${effort.name}: ${url} (${newTab ? 'new tab' : 'same tab'})${follow ? '' : ', not followed (?follow=0)'}`);
    if (!follow) return { url, newTab };
    if (newTab) window.open(url, '_blank', 'noopener'); else { beforeLeave?.(); location.assign(url); }
    return { url, newTab };
  }
  return { open, opened };
}
