// Unsent drafts (text and choices only), kept in localStorage as board.draft.<card>.<field>.
// Plain script (inlined by build.mjs); tests load it with require and a fake storage.
var BoardDrafts = (function () {
  var PREFIX = 'board.draft.', DAYS = 14, CHAT = '@chat'; // chat drafts use the card slot, keyed per recipient
  function key(card, field) { return PREFIX + card + '.' + field; }

  // Only what a person typed or picked: empty answers and empty notes are not drafts.
  function compactDec(dec) {
    var out = {};
    Object.keys(dec || {}).forEach(function (id) {
      var d = dec[id] || {}, o = {};
      if (typeof d.pick === 'string' && d.pick) o.pick = d.pick;
      if (Array.isArray(d.picks) && d.picks.length) o.picks = d.picks.filter(function (x) { return typeof x === 'string'; });
      if (typeof d.text === 'string' && d.text.trim()) o.text = d.text;
      if (typeof d.note === 'string' && d.note.trim()) o.note = d.note;
      if (Object.keys(o).length) out[id] = o;
    });
    return out;
  }
  function isEmpty(field, v) { return field === 'dec' ? !Object.keys(compactDec(v)).length : typeof v !== 'string' || !v.trim(); }
  function isValid(field, v) { return field === 'dec' ? !!v && typeof v === 'object' && !Array.isArray(v) : typeof v === 'string'; }

  // The saved decision answers that still fit the card as it is now: a pick or tick whose option is gone is dropped.
  function fitDec(dec, items) {
    var out = {};
    (items || []).forEach(function (it) {
      var d = (dec || {})[it.id]; if (!d) return;
      var ids = (it.options || []).map(function (o) { return o.id; }), o = {};
      if (it.type === 'choice' && ids.indexOf(d.pick) >= 0) o.pick = d.pick;
      else if (it.type === 'toggle' && (d.pick === 'true' || d.pick === 'false')) o.pick = d.pick;
      else if (it.type === 'multi' && d.picks) o.picks = d.picks.filter(function (x) { return ids.indexOf(x) >= 0; });
      else if (it.type === 'text' && d.text) o.text = d.text;
      if (it.type !== 'text' && d.note) o.note = d.note;
      if (Object.keys(o).length) out[it.id] = o;
    });
    return out;
  }

  // getStorage returns a Storage or throws (blocked). Every call below survives that and reports false or {}.
  function create(getStorage, now) {
    now = now || Date.now;
    function run(fn) { try { var s = getStorage(); if (!s) return false; fn(s); return true; } catch (e) { return false; } }
    function records(s) { // [key, record] for every draft key; a key that does not parse is returned with record null
      var keys = [], out = [];
      for (var i = 0; i < s.length; i++) { var k = s.key(i); if (k && k.indexOf(PREFIX) === 0) keys.push(k); }
      keys.forEach(function (k) { var r = null; try { r = JSON.parse(s.getItem(k)); } catch (e) { r = null; } out.push([k, r]); });
      return out;
    }
    var live = function (r) { return r && typeof r.card === 'string' && typeof r.field === 'string' && typeof r.t === 'number' && isValid(r.field, r.v); };
    return {
      // true when the draft is stored (or removed, for an empty value); false when storage is blocked
      save: function (card, field, v) {
        return run(function (s) { if (isEmpty(field, v)) s.removeItem(key(card, field)); else s.setItem(key(card, field), JSON.stringify({ card: card, field: field, v: field === 'dec' ? compactDec(v) : v, t: now() })); });
      },
      // { card: { field: value } } for every draft that is valid and not older than 14 days; anything else is removed
      load: function () {
        var out = {};
        run(function (s) {
          records(s).forEach(function (kr) {
            var r = kr[1];
            if (!live(r) || now() - r.t >= DAYS * 864e5 || isEmpty(r.field, r.v)) { s.removeItem(kr[0]); return; }
            (out[r.card] = out[r.card] || {})[r.field] = r.v;
          });
        });
        return out;
      },
      // remove every stored draft of cards for which isLive(card) is false; returns those card ids. Chat drafts stay.
      prune: function (isLive) {
        var gone = {};
        run(function (s) { records(s).forEach(function (kr) { var r = kr[1]; if (live(r) && r.card !== CHAT && !isLive(r.card)) { s.removeItem(kr[0]); gone[r.card] = 1; } }); });
        return Object.keys(gone);
      }
    };
  }

  // A send empties its field at once, but the stored copy stays until the server lists the send, so a send that never
  // reached the server is not lost on reload. Bookkeeping only: which stored draft waits on which send.
  function holds() {
    var by = {}; // storage key -> { clientId, card, field }
    return {
      hold: function (clientId, pairs) { pairs.forEach(function (p) { by[key(p[0], p[1])] = { clientId: clientId, card: p[0], field: p[1] }; }); },
      isHeld: function (card, field) { return !!by[key(card, field)]; },
      // new typing wins: the stored copy is the person's again
      release: function (card, field) { delete by[key(card, field)]; },
      // the server listed the send: the [card, field] pairs whose stored copy can go. A pair taken over by a later send or by typing is not in it.
      confirm: function (clientId) {
        var out = [];
        Object.keys(by).forEach(function (k) { if (by[k].clientId === clientId) { out.push([by[k].card, by[k].field]); delete by[k]; } });
        return out;
      },
      forgetCard: function (card) { Object.keys(by).forEach(function (k) { if (by[k].card === card) delete by[k]; }); }
    };
  }
  return { CHAT: CHAT, DAYS: DAYS, key: key, create: create, holds: holds, compactDec: compactDec, isEmpty: isEmpty, fitDec: fitDec };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BoardDrafts;
