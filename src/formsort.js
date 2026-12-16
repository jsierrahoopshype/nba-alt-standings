// The Form table's three sort buttons: biggest change either way (the
// order the page is built in), biggest climb, biggest drop. Each team is
// its own <tbody> (its numbers and its driver lines), so a sort moves whole
// teams. With the script, the table opens on the first 10 teams of the
// current order and "Show all 30 teams" opens the rest in place (without
// it, all 30 show). One listener on the document, so the buttons keep
// working after the As of view draws the block again (it calls hmFormInit).
(function () {
  var LABEL = { abs: 'biggest change', up: 'biggest climb', down: 'biggest drop' };
  window.hmFormInit = function () {
    var box = document.getElementById('tf-form');
    var all = box && box.querySelector('[data-fa]');
    if (!all) return;
    box.classList.add('fm-few');
    all.hidden = false;
    all.setAttribute('aria-expanded', 'false');
    all.textContent = 'Show all 30 teams';
  };
  window.hmFormInit();
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-fa]');
    if (t) {
      var bx = t.closest('#tf-form');
      var open = bx.classList.toggle('fm-few') === false;
      t.setAttribute('aria-expanded', open ? 'true' : 'false');
      t.textContent = open ? 'Show the top 10 only' : 'Show all 30 teams';
      if (!open) bx.scrollIntoView({ block: 'start' });
      return;
    }
    var b = e.target.closest && e.target.closest('[data-fs]');
    if (!b) return;
    var box = b.closest('#tf-form');
    var table = box && box.querySelector('table.fm');
    if (!table) return;
    var how = b.getAttribute('data-fs');
    var bodies = Array.prototype.slice.call(table.tBodies);
    var key = function (tb) {
      var v = tb.getAttribute('data-d');
      if (v === '' || v === null) return null;
      v = Number(v);
      return how === 'up' ? v : how === 'down' ? -v : Math.abs(v);
    };
    bodies.sort(function (a, b2) {
      var x = key(a), y = key(b2);
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return y - x;
    });
    bodies.forEach(function (tb) { table.appendChild(tb); });
    Array.prototype.forEach.call(box.querySelectorAll('[data-fs]'), function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
    var st = box.querySelector('#fm-status');
    if (st) st.textContent = 'Sorted by ' + LABEL[how] + ', ' + bodies.length + ' teams';
  });
})();
