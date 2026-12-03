// Per-card links: "#card=<id>". Plain script (inlined by build.mjs); tests load it with require.
var BoardLink = (function () {
  // The card id in a location hash, or '' when the hash is not a card link. Accepts encoded and plain ids.
  function parse(hash) {
    var m = /^#card=(.+)$/.exec(String(hash || '')); if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
  }
  function format(id) { return '#card=' + encodeURIComponent(id); }
  return { parse: parse, format: format };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BoardLink;
