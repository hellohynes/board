// Times on the page: 12-hour with AM/PM ("2:28 PM"), never 24-hour. Plain script (inlined by build.mjs); tests load it with require.
var BoardClock = (function () {
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function time(d) { var h = d.getHours(); return (h % 12 || 12) + ':' + ('0' + d.getMinutes()).slice(-2) + ' ' + (h < 12 ? 'AM' : 'PM'); }
  function month(d) { return MONTHS[d.getMonth()] + ' ' + d.getDate(); }
  // "Today 2:28 PM" or "Nov 16 2:28 PM"; text that is not a date comes back as written
  function stamp(iso, now) {
    var d = new Date(iso); if (isNaN(d)) return String(iso == null ? '' : iso);
    var t = now || new Date();
    return d.toDateString() === t.toDateString() ? 'Today ' + time(d) : month(d) + ' ' + time(d);
  }
  // just the clock part, for "Refreshed 2:31 PM" and "board updated 2:31 PM"
  function clock(iso, now) { return stamp(iso, now).replace(/^Today /, ''); }
  function day(ymd) { var t = Date.parse(ymd + 'T12:00:00'); return isNaN(t) ? '' : month(new Date(t)); }
  // how long: "45s", "4m", "2h 5m", "3d"
  function span(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    if (s < 60) return s + 's';
    var m = Math.floor(s / 60); if (m < 60) return m + 'm';
    var h = Math.floor(m / 60); if (h < 24) return h + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
    return Math.floor(h / 24) + 'd';
  }
  return { time: time, stamp: stamp, clock: clock, day: day, span: span };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BoardClock;
