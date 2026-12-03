// The "n of m answered" count of a decision form.
// Plain script (inlined by build.mjs); tests load it with require.
var BoardProgress = (function () {
  // Same rule the submit uses (readDecisionForm in board.js): a question counts when the form would send an answer for it.
  // draft is one question's { pick, picks, text } as the form reads it.
  function isAnswered(it, draft) {
    var d = draft || {};
    if (!it || !it.supported) return false; // the board cannot send an answer to this type
    if (it.type === 'choice' || it.type === 'toggle') return typeof d.pick === 'string' && d.pick !== '';
    if (it.type === 'multi') { var n = (d.picks || []).length; return n > 0 && n >= it.min && n <= it.max; } // an out-of-range pick is an error on send, not an answer
    if (it.type === 'text') return typeof d.text === 'string' && d.text.trim() !== '';
    return false;
  }
  // m counts every question of the form except the optional free text (the general notes); n counts those answered.
  // A question is answered when the form would send an answer for it now, or when an answer for it was already sent for this version of the card (sentIds: { questionId: true }).
  // A question the board cannot answer stays in m, so the numbers match the card's own "n/m answered". Optional questions are still marked in `done` for the jump links.
  function count(items, drafts, optionalIds, sentIds) {
    var n = 0, m = 0, done = {};
    (items || []).forEach(function (it) {
      var ok = isAnswered(it, (drafts || {})[it.id]) || !!(sentIds || {})[it.id];
      done[it.id] = ok;
      if ((optionalIds || []).indexOf(it.id) >= 0) return;
      m += 1; if (ok) n += 1;
    });
    return { n: n, m: m, done: done };
  }
  return { isAnswered: isAnswered, count: count };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BoardProgress;
