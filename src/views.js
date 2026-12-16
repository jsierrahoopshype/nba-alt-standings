// Timeframes in the browser: ?asof=YYYY-MM-DD, ?since=YYYY-MM-DD,
// ?since=last7 and ?since=last15. The build renders the season; for any of
// these the leader lines, tables and charts are drawn again from the saved
// nights and the game log in data/nights.json (fetched only then), with the same functions the build uses
// (window.HM, bundled from lib/ by scripts/build.mjs). These views are
// marked noindex,follow with a canonical to themselves; the plain page is
// left exactly as built.
(function () {
  var HM = window.HM, el = document.getElementById('hm-data');
  if (!HM || !el) return;
  var D = JSON.parse(el.textContent);
  var order = D.teams.map(function (t) { return t.abbr; });
  var q = new URLSearchParams(location.search);
  var params = { asof: q.get('asof'), since: q.get('since') };
  // Which view, before the saved nights are loaded: the dates only decide
  // which saved night gets used, and that is worked out again below.
  var tf = HM.resolveTimeframe(params, { dates: [], gameDate: D.gameDate });

  // The chips and the two date pickers show the current choice; picking a
  // date opens that view.
  var key = tf.kind === 'season' ? 'season' : (tf.preset || '');
  Array.prototype.forEach.call(document.querySelectorAll('.tf .chip'), function (a) {
    a.classList.toggle('active', a.getAttribute('data-tf') === key);
  });
  ['asof', 'since'].forEach(function (name) {
    var s = document.getElementById('tf-' + name);
    if (!s) return;
    if (tf.kind === name && !tf.preset) {
      var has = Array.prototype.some.call(s.options, function (o) { return o.value === tf.requested; });
      if (!has) { var o = document.createElement('option'); o.value = tf.requested; o.textContent = HM.fmtDay(tf.requested); s.appendChild(o); }
      s.value = tf.requested;
    }
    s.addEventListener('change', function () {
      if (s.value) location.href = D.pageUrl + '?' + name + '=' + encodeURIComponent(s.value);
    });
  });
  if (tf.kind === 'season') return;

  // Not for search: noindex,follow, canonical and og:url to this view. Set
  // at once, before the saved nights arrive.
  var self = D.pageUrl + '?' + (tf.kind === 'asof' ? 'asof=' + tf.requested : 'since=' + (tf.preset || tf.requested));
  var m = document.createElement('meta');
  m.name = 'robots'; m.content = 'noindex,follow';
  document.head.appendChild(m);
  var c = document.querySelector('link[rel="canonical"]');
  if (c) c.href = self;
  var og = document.querySelector('meta[property="og:url"]');
  if (og) og.content = self;

  var lab = document.getElementById('tf-label'), note = document.getElementById('tf-note');
  lab.textContent = 'Loading saved nights…'; lab.hidden = false;

  // The saved nights live in data/nights.json, loaded only for these views.
  // On hoopsmatic.com the page is /standings (no slash), so the file is
  // /standings/<path>; on github.io the page's own folder works.
  var base = /(^|\.)hoopsmatic\.com$/.test(location.hostname) ? '/standings/' : '';
  fetch(base + D.nightsPath + '?v=' + D.nightsVersion)
    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(function (N) {
      // The dates and the timeframe again, now from the file itself.
      var t2 = HM.resolveTimeframe(params, { dates: N.dates, gameDate: D.gameDate });
      var snaps = {};
      N.dates.forEach(function (d) { snaps[d] = HM.unpackTeams(N.snapshots[d], N.order); });
      var current = HM.unpackTeams(D.current, order);
      var standings = HM.standingsFor(t2, current, snaps);
      // The logged games this view covers, for the tiebreaker and the Last 10
      // and vs. .500+ columns; .500 or better as of the view's end.
      var games = HM.gamesForTimeframe(t2, HM.unpackGames(N.games, N.order));
      // $ per Win with the payroll saved with the night this view uses.
      var parts = HM.timeframeParts(D.teams, standings, D.lines, HM.payrollFor(t2, N.payrolls, D.payroll, N.order),
        games, HM.refStandingsFor(t2, standings, current));
      document.getElementById('tf-leaders').innerHTML = parts.leaders;
      document.getElementById('tf-tables').innerHTML = parts.tables;
      document.getElementById('tf-charts').innerHTML = parts.charts;
      var text = HM.timeframeLabel(t2, standings);
      lab.textContent = text.label; lab.hidden = !text.label;
      note.textContent = text.note; note.hidden = !text.note;
      if (window.hmBindSort) window.hmBindSort();
      loadForm(t2);
    })
    .catch(function () {
      lab.textContent = 'The saved nights could not be loaded. Showing the whole season.';
    });

  // The Form block: As of draws the table saved with that night
  // (data/form/history/<date>.json, the nearest saved night on or before
  // it); Since keeps the latest 10 games and says so.
  function loadForm(t2) {
    var box = document.getElementById('tf-form');
    if (!box || !D.form) return;
    var say = function (text) {
      var p = document.createElement('p');
      p.className = 'note fm-tfnote';
      p.textContent = text;
      var old = box.querySelector('.fm-tfnote');
      if (old) old.remove();
      box.insertBefore(p, box.querySelector('.fm-sort'));
    };
    if (t2.kind !== 'asof') { say('Form always covers each team\u2019s latest 10 games, whatever the timeframe above.'); return; }
    var day = null;
    D.form.dates.forEach(function (d) { if (t2.used && d <= t2.used && (!day || d > day)) day = d; });
    if (!day) { say('No Form table was saved on or before that night. This is the latest one.'); return; }
    fetch(base + D.form.path + day + '.json?v=' + D.form.version)
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) { box.innerHTML = HM.formHtml(j.rows, D.teams, { asof: day, asofLabel: HM.fmtDay(day) }); if (window.hmFormInit) window.hmFormInit(); })
      .catch(function () { say('That night\u2019s Form table could not be loaded. This is the latest one.'); });
  }
})();
