/* The Magonia Cadastre: the registry browser. Reads the static index under data/ from this site only, filters and
   searches in the page, and draws one full row at registry.html#row-<id>; on a study page it only wires the Copy button
   of the citation. Nothing is stored, nothing is sent. */
(function () {
  'use strict';
  /* a citation line copied: to the clipboard where the browser allows it, else the line is selected for the reader */
  function copyLine(target, text, say) {
    function selectIt() {
      try {
        var range = document.createRange(), sel = window.getSelection();
        range.selectNodeContents(target); sel.removeAllRanges(); sel.addRange(range);
        say.textContent = 'Selected: copy it with Ctrl+C, or Cmd+C on a Mac.';
      } catch (e) { say.textContent = 'Select the line above to copy it.'; }
    }
    var nav = window.navigator;
    if (nav && nav.clipboard && nav.clipboard.writeText) {
      nav.clipboard.writeText(text).then(function () { say.textContent = 'Copied.'; }, selectIt);
    } else { selectIt(); }
  }
  /* a Cite block on a page of its own (a study): its Copy button, hidden until this runs, copies the line it names */
  if (document.querySelectorAll) {
    var copies = document.querySelectorAll('button[data-copy]');
    for (var ci = 0; ci < copies.length; ci++) {
      (function (b) {
        var target = document.getElementById(b.getAttribute('data-copy'));
        var say = b.parentNode && b.parentNode.querySelector ? b.parentNode.querySelector('.copy-status') : null;
        if (!target || !say) { return; }
        b.hidden = false;
        b.addEventListener('click', function () { copyLine(target, target.textContent, say); });
      }(copies[ci]));
    }
  }
  var app = document.getElementById('registry-app');
  if (!app || !window.fetch) { return; }
  var DATA = app.getAttribute('data-src') || 'data/';
  var PAGE = 50;     /* the list is read in fixed pages of this many rows, with Previous and Next */
  var meta = null;
  var rows = [];
  var hay = [];
  var tkey = [];   /* each row's title, folded: the default order and the title matches of a search */
  var matches = [];
  var page = 0;     /* the page of the list shown, from 0 */
  var loading = true;
  var failed = false;
  var buckets = {};
  var timer = null;
  var rank = [];   /* each row's tier rank, as a number */
  /* the default order is fixed when the site is built (the cornerstone holdings, then tier B by kind, then C, then A) and
     the index files come in it, so a row's place in the index is its place in the default order */
  var last = null; /* the last search: a longer search filters its matches only */
  var back = { hash: '', y: 0, page: 0, id: null };   /* the list a row was opened from, restored on the way back */
  var FETCHES = 4; /* index files read at once */

  function $(id) { return document.getElementById(id); }
  var els = {
    q: $('f-q'), reset: $('f-reset'), order: $('f-order'), hint: $('f-hint'), status: $('reg-status'), list: $('reg-results'), more: $('reg-more'),
    prev: $('reg-prev'), pager: $('reg-pager'), pageNo: $('reg-page'), also: $('reg-also'),
    browse: $('browse'), view: $('reg-row'), title: $('reg-title'), intro: $('reg-intro'), viewBody: $('reg-row-body'),
    back: $('reg-back'), chips: $('f-chips'), count: $('f-count'), filters: $('f-more'), opening: $('reg-opening')
  };
  function attr(n, k, v) { if (n && n.setAttribute) { n.setAttribute(k, String(v)); } }
  /* facet: [select id, vocabulary name, column in an index row, is a list] */
  var FACETS = [
    ['f-tier', 'tier', 2, false], ['f-kind', 'kind', 3, false], ['f-topic', 'topics', 4, true],
    ['f-access', 'access_status', 9, false], ['f-licence', 'licence_verdict', 10, false],
    ['f-language', 'language', 8, false], ['f-place', 'places', 7, true]
  ];

  var regionNames = null;
  var langNames = null;
  try {
    regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
    langNames = new Intl.DisplayNames(['en'], { type: 'language' });
  } catch (e) { regionNames = null; langNames = null; }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined && text !== null) { n.textContent = String(text); }
    return n;
  }
  function fmt(n) { return Number(n).toLocaleString('en-GB'); }
  function norm(s) {
    s = String(s || '').toLowerCase();
    /* accents folded on the query and the indexed text alike: Vallee finds the accented name */
    try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) { /* older browsers */ }
    return s;
  }
  function placeName(p) {
    if (p === 'global') { return 'Global'; }
    if (/^[A-Z]{2}$/.test(p) && regionNames) {
      try { var n = regionNames.of(p); if (n && n !== p) { return n + ' (' + p + ')'; } } catch (e) { /* unknown */ }
    }
    return p;
  }
  function langName(l) {
    if (l && langNames) {
      try { var n = langNames.of(l); if (n && n !== l) { return n + ' (' + l + ')'; } } catch (e) { /* unknown */ }
    }
    return l;
  }
  /* the source groups in words, the letter kept (it is the row's tier field) */
  var GROUPS = { B: 'Core sources of accounts (B)', C: 'The long tail (C)', A: 'Context datasets (A)' };
  function label(facet, v) {
    if (facet === 'places') { return placeName(v); }
    if (facet === 'language') { return langName(v); }
    if (facet === 'tier') { return GROUPS[v] || 'Tier ' + v; }
    if (facet === 'topics') { return String(v); }   /* a topic is shown exactly as written in the vocabulary */
    return String(v).replace(/_/g, ' ');
  }
  var FACET_NAMES = { tier: 'Source group', kind: 'Kind', topics: 'Topic code', access_status: 'Access',
    licence_verdict: 'Licence verdict', language: 'Language', places: 'Place' };
  /* a date as the rest of the site writes it: 27 October 2026 */
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function dayText(iso) {
    var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(iso);
    return m && +m[2] >= 1 && +m[2] <= 12 ? (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1] : iso;
  }
  function V(facet, i) { return (i === null || i === undefined || i < 0) ? null : meta.vocab[facet][i]; }
  /* Era labels: a year before year 1 is written N BC/BCE; a year from 1 to 999 carries AD/CE, so it is not misread; a span
     crossing year 1 adds AD/CE to its later end. A stored 0 is the source's own figure: the reckoning has no year 0. Years
     of five digits and more are grouped with commas (1,090,790 BC/BCE). */
  function yearText(y) {
    if (typeof y !== 'number') { return String(y); }
    if (y === 0) { return 'year 0 (as the source gives it)'; }
    if (y < 0) { return grouped(-y) + ' BC/BCE'; }
    return y < 1000 ? y + ' AD/CE' : grouped(y);
  }
  function grouped(n) { return n >= 10000 ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') : String(n); }
  /* the later end of a span that starts before year 1: always with its era label */
  function laterEnd(b) { return typeof b === 'number' && b >= 1000 ? grouped(b) + ' AD/CE' : yearText(b); }
  function years(r) {
    var a = r[5], b = r[6];
    if (a === null && b === null) { return ''; }
    if (a !== null && b !== null) {
      return a === b ? yearText(a) : yearText(a) + ' to ' + (a < 0 && b > 0 ? laterEnd(b) : yearText(b));
    }
    if (a === null && b === 'present') { return 'start not stated, to present'; }
    return a !== null ? 'from ' + yearText(a) : 'to ' + yearText(b);
  }
  /* an address from a row is linked only when it parses as http or https, names no user or password, and holds no
     control character, space or backslash; it is linked exactly as the row gives it */
  function safeUrl(u) {
    if (typeof u !== 'string' || !/^https?:\/\/[^\s\\\u0000-\u001f\u007f]+$/i.test(u)) { return null; }
    if (typeof URL !== 'function') { return /^https?:\/\/[^\/?#@]+(?:[\/?#]|$)/i.test(u) ? u : null; }   /* no parser: no user part */
    try {
      var p = new URL(u);
      if ((p.protocol !== 'http:' && p.protocol !== 'https:') || p.username || p.password || !p.hostname) { return null; }
    } catch (e) { return null; }
    return u;
  }

  /* the studies and the dossier's named places (meta.studies, meta.places): a search naming one is offered the study and
     the dossier, and a row a study uses says so. Every address is checked against its fixed pattern before it is used. */
  var usedIn = {};   /* row id: the studies whose sources include it */
  /* the dossier with no address, at a place and a moment, or at a place only (a named place: the reader then chooses the
     moment there) */
  var DOSSIER_AT = /^dossier\.html(?:#lat=-?\d{1,2}(?:\.\d{1,6})?&lon=-?\d{1,3}(?:\.\d{1,6})?(?:&t=\d{4}-\d\d-\d\dT\d\d:\d\dZ)?)?$/;
  function studyHref(h) { return typeof h === 'string' && /^case-[a-z0-9-]+\.html$/.test(h) ? h : null; }
  function dossierHref(h) { return typeof h === 'string' && DOSSIER_AT.test(h) ? h : null; }
  /* placeHref: a named place's coordinates (meta.places[i].lat and .lon, numbers) as the dossier's place-only address,
     or null when either is missing or out of range */
  function placeHref(pl) {
    var lat = pl ? pl.lat : null, lon = pl ? pl.lon : null;
    if (typeof lat !== 'number' || typeof lon !== 'number' || !isFinite(lat) || !isFinite(lon) ||
        lat < -90 || lat > 90 || lon < -180 || lon > 180) { return null; }
    function four(x) { var v = Math.round(x * 10000) / 10000; return String(v === 0 ? 0 : v); }
    return dossierHref('dossier.html#lat=' + four(lat) + '&lon=' + four(lon));
  }
  /* end placeHref */
  function indexStudies() {
    (meta.studies || []).forEach(function (s) {
      s.key = norm([s.title, s.short, s.place].join(' '));
      (s.rows || []).forEach(function (id) { (usedIn[id] = usedIn[id] || []).push(s); });
    });
    (meta.places || []).forEach(function (p) { p.key = norm(p.name); });
  }
  function link(text, href) { var a = el('a', null, text); a.href = href; return a; }
  function clear(n) { while (n.firstChild) { n.removeChild(n.firstChild); } }
  /* above the results: the studies and places a search names; with no row matching, the ways on that remain */
  function drawAlso(c) {
    if (!els.also) { return; }
    clear(els.also);
    var lines = [];
    function hit(key) { return c.words.length && c.words.every(function (w) { return key.indexOf(w) >= 0; }); }
    (meta.studies || []).forEach(function (s) {
      var h = studyHref(s.href);
      if (!h || !hit(s.key)) { return; }
      var p = el('p');
      p.appendChild(document.createTextNode((s.place || s.title) + ': '));
      p.appendChild(link('the study', h));
      var d = dossierHref(s.dossier);
      if (d) { p.appendChild(document.createTextNode(' \u00b7 ')); p.appendChild(link('open a place and a moment here', d)); }
      lines.push(p);
    });
    var dz = dossierHref(meta.dossier);
    (meta.places || []).forEach(function (pl) {
      if (!dz || !hit(pl.key)) { return; }
      var p = el('p');
      p.appendChild(document.createTextNode(pl.name + ': '));
      var ph = placeHref(pl);   /* with its coordinates, the dossier opens at the place; else the reader chooses it */
      p.appendChild(ph ? link('open A place and a moment at this place', ph)
                       : link('choose it in A place and a moment', 'dossier.html'));
      lines.push(p);
    });
    if (!lines.length && matches.length === 0 && !loading && !failed) {
      var q = el('p');
      if (c.words.length > 1) { q.appendChild(document.createTextNode('Try one word at a time. ')); }
      if ((meta.studies || []).length) { q.appendChild(link('The studies', 'index.html#cases')); }
      if (dz) {
        if ((meta.studies || []).length) { q.appendChild(document.createTextNode(' \u00b7 ')); }
        q.appendChild(link('A place and a moment', 'dossier.html'));
      }
      lines.push(q);
    }
    lines.forEach(function (x) { els.also.appendChild(x); });
    els.also.hidden = lines.length === 0;
  }

  function fillSelects() {
    FACETS.forEach(function (f) {
      var sel = $(f[0]);
      if (!sel) { return; }
      var vocab = meta.vocab[f[1]] || [];
      var counts = meta.counts[f[1]] || {};
      var opts = vocab.map(function (v, i) { return { i: i, text: label(f[1], v), n: counts[v] || 0 }; });
      if (['tier', 'access_status', 'licence_verdict', 'kind'].indexOf(f[1]) < 0) {
        opts.sort(function (a, b) { return a.text.localeCompare(b.text, 'en'); });
      }
      opts.forEach(function (o) {
        var opt = el('option', null, o.text + ' (' + fmt(o.n) + ')');
        opt.value = String(o.i);
        sel.appendChild(opt);
      });
      sel.addEventListener('change', function () { page = 0; run(); });
    });
  }

  function ownParts(r) {
    var parts = [r[0], r[1], V('kind', r[3]), langName(V('language', r[8]))];
    r[4].forEach(function (t) { var v = String(V('topics', t)); parts.push(v, v.replace(/_/g, ' ')); });
    r[7].forEach(function (p) { var v = V('places', p); parts.push(v, placeName(v)); });
    return parts;
  }
  function haystack(r) {
    var parts = ownParts(r);
    (usedIn[r[0]] || []).forEach(function (s) { parts.push(s.short, s.title, s.place); });   /* the studies that use it */
    return norm(parts.join(' '));
  }
  /* the studies through which alone a row matched the search words (none when its own fields hold every word) */
  function matchedThrough(r, words) {
    var studies = usedIn[r[0]] || [];
    if (!words || !words.length || !studies.length) { return []; }
    var own = norm(ownParts(r).join(' '));
    var missing = words.filter(function (w) { return own.indexOf(w) < 0; });
    if (!missing.length) { return []; }
    return studies.filter(function (s) {
      var k = norm([s.short, s.title, s.place].join(' '));
      return studyHref(s.href) && missing.some(function (w) { return k.indexOf(w) >= 0; });
    });
  }

  /* the source group order of the Order by control: tier B, then C, then A; by title within a group */
  var TIER_RANK = { B: 0, C: 1, A: 2 };
  function tierRank(r) { var t = V('tier', r[2]); return TIER_RANK[t] === undefined ? 3 : TIER_RANK[t]; }
  function byTitle(i, j) { return tkey[i] < tkey[j] ? -1 : (tkey[i] > tkey[j] ? 1 : (rows[i][0] < rows[j][0] ? -1 : 1)); }
  function byDefault(i, j) { return i - j; }   /* the index order is the default order */
  function isPin(i) { return meta && i < (meta.pins || 0); }
  function checked(i) { return typeof rows[i][12] === 'string' ? rows[i][12] : ''; }
  /* with a search: a row whose title holds the words ranks above one that holds them only in its topics or places */
  function score(i, words, phrase) {
    var s = 0, t = tkey[i];
    if (rows[i][0] === phrase) { return 1000; }
    for (var w = 0; w < words.length; w++) { if (t.indexOf(words[w]) >= 0) { s += 2; } }
    if (phrase && t.indexOf(phrase) >= 0) { s += 1; }
    return s;
  }
  function sortMatches(c) {
    var how = els.order ? els.order.value || 'relevance' : 'relevance';
    if (how === 'title') { matches.sort(byTitle); return; }
    if (how === 'tier') { matches.sort(function (i, j) { return (rank[i] - rank[j]) || byTitle(i, j); }); return; }
    if (how === 'checked') {
      matches.sort(function (i, j) { var a = checked(i), b = checked(j); return a < b ? 1 : (a > b ? -1 : byDefault(i, j)); });
      return;
    }
    if (how === 'relevance' && c.words.length) {
      var phrase = c.words.join(' '), sc = {};
      matches.forEach(function (i) { sc[i] = score(i, c.words, phrase); });
      matches.sort(function (i, j) { return (sc[j] - sc[i]) || byDefault(i, j); });
      return;
    }
    matches.sort(byDefault);
  }

  /* the search, the filters and the order live in the address (#q=...&tier=B&order=title), so a filtered list can be
     shared; facet values are written as words, never as positions in the vocabulary */
  var ORDERS = ['relevance', 'title', 'tier', 'checked'];
  function stateText(c) {
    var parts = [];
    if (els.q.value.trim()) { parts.push('q=' + encodeURIComponent(els.q.value.trim())); }
    FACETS.forEach(function (x) {
      var want = c.facets[x[0]];
      if (want !== undefined) { parts.push(x[0].slice(2) + '=' + encodeURIComponent(V(x[1], want))); }
    });
    if (els.order && els.order.value && els.order.value !== 'relevance') { parts.push('order=' + els.order.value); }
    return parts.join('&');
  }
  function writeState(c) {
    if (!window.history || !window.history.replaceState) { return; }
    if (/^#row-/.test(window.location.hash)) { return; }
    var t = stateText(c);
    back.hash = t;
    var now = window.location.hash.replace(/^#/, '');
    if (t === now || (!t && (now === '' || now === 'browse'))) { return; }
    try { window.history.replaceState(null, '', t ? '#' + t : window.location.pathname + window.location.search); } catch (e) { /* file pages */ }
  }
  function readState(hash) {
    var h = String(hash || '').replace(/^#/, '');
    if (h.indexOf('=') < 0) { return false; }
    var got = {};
    h.split('&').forEach(function (kv) {
      var k = kv.indexOf('=');
      if (k < 1) { return; }
      try { got[kv.slice(0, k)] = decodeURIComponent(kv.slice(k + 1).replace(/\+/g, ' ')); } catch (e) { /* a bad escape */ }
    });
    els.q.value = typeof got.q === 'string' ? got.q.slice(0, 200) : '';
    FACETS.forEach(function (x) {
      var sel = $(x[0]);
      if (!sel) { return; }
      var v = got[x[0].slice(2)];
      var i = typeof v === 'string' ? (meta.vocab[x[1]] || []).indexOf(v) : -1;
      sel.value = i >= 0 ? String(i) : '';
    });
    if (els.order) { els.order.value = ORDERS.indexOf(got.order) >= 0 ? got.order : 'relevance'; }
    /* a filter in use behind the More filters fold opens the fold, so the reader sees what narrows the list */
    if (els.filters && FACETS.some(function (x) { return x[1] !== 'tier' && $(x[0]) && $(x[0]).value !== ''; })) { els.filters.open = true; }
    return true;
  }

  function current() {
    var f = {};
    FACETS.forEach(function (x) { var s = $(x[0]); if (s && s.value !== '') { f[x[0]] = Number(s.value); } });
    return { facets: f, words: norm(els.q.value).split(/\s+/).filter(Boolean) };
  }

  /* a search that only adds to the last one (more letters, more words, the same filters, the whole index read) can only
     narrow it, so only the last matches are read again */
  function narrows(c) {
    if (!last || loading || last.n !== rows.length || last.f !== JSON.stringify(c.facets)) { return false; }
    return last.words.every(function (w) { return c.words.some(function (x) { return x.indexOf(w) >= 0; }); });
  }
  function run() {
    if (!meta) { return; }
    var c = current();
    var pool = narrows(c) ? matches.slice() : null;
    var n = pool ? pool.length : rows.length;
    matches = [];
    for (var p = 0; p < n; p++) {
      var i = pool ? pool[p] : p;
      var r = rows[i], ok = true;
      for (var k = 0; k < FACETS.length && ok; k++) {
        var x = FACETS[k], want = c.facets[x[0]];
        if (want === undefined) { continue; }
        ok = x[3] ? r[x[2]].indexOf(want) >= 0 : r[x[2]] === want;
      }
      for (var w = 0; w < c.words.length && ok; w++) { ok = hay[i].indexOf(c.words[w]) >= 0; }
      if (ok) { matches.push(i); }
    }
    last = { words: c.words, f: JSON.stringify(c.facets), n: rows.length };
    sortMatches(c);
    writeState(c);
    render();
  }

  function verdictNode(verdict, lab) {
    var n = el('span', 'verdict', 'Licence ' + verdict + (lab ? ': ' + lab : ''));
    attr(n, 'data-v', verdict);
    return n;
  }
  /* topic codes are search terms in the searchers' own words, never this registry's description of a source */
  function topicChips(parent, codes) {
    codes.forEach(function (t, k) {
      if (k) { parent.appendChild(document.createTextNode(' ')); }
      var c = el('span', 'topic', t);
      attr(c, 'title', 'search term');
      parent.appendChild(c);
    });
  }
  /* access unknown reads as licence unknown does: the same muted mark, in words */
  function accessNode(v, prefix) {
    var n = el('span', 'access', (prefix || '') + (v || 'unknown').replace(/_/g, ' '));
    attr(n, 'data-v', v || 'unknown');
    return n;
  }
  /* a card: the title first, then the group, the kind and the identifier (small, at the end of the line) */
  function card(r, i, words) {
    var li = el('li', 'deed');
    var h = el('h3', 'deed-title');
    var a = el('a', null, r[1]);
    a.href = '#row-' + r[0];
    h.appendChild(a);
    li.appendChild(h);
    var head = el('p', 'deed-head');
    var t = V('tier', r[2]);
    head.appendChild(el('span', null, (isPin(i) ? 'Cornerstone \u00b7 ' : '') + (GROUPS[t] || 'Tier ' + t) + ' \u00b7 ' + (V('kind', r[3]) || '')));
    head.appendChild(el('span', 'rid', r[0]));
    li.appendChild(head);
    var line = [];
    var y = years(r);
    if (y) { line.push(y); }
    if (r[7].length) { line.push(r[7].map(function (p) { return placeName(V('places', p)); }).join(', ')); }
    if (r[8] >= 0) { line.push(langName(V('language', r[8]))); }
    if (line.length) { li.appendChild(el('p', 'deed-line', line.join(' \u00b7 '))); }
    if (r[4].length) {
      var tp = el('p', 'deed-topics');
      tp.appendChild(el('span', 'tc-label', r[4].length === 1 ? 'Search term' : 'Search terms'));
      topicChips(tp, r[4].map(function (x) { return String(V('topics', x)); }));
      li.appendChild(tp);
    }
    var terms = el('p', 'deed-terms');
    var verdict = V('licence_verdict', r[10]) || 'unknown';
    /* a licence name is shown beside an open verdict only: beside unknown or restricted it would read as a contradiction */
    var lab = verdict === 'open' ? V('licence_label', r[11]) : null;
    terms.appendChild(verdictNode(verdict, lab));
    terms.appendChild(accessNode(V('access_status', r[9]), 'Access '));
    li.appendChild(terms);
    /* a row found only because a study uses it says so, so a world-wide source under a place's name is not a puzzle */
    var through = matchedThrough(r, words);
    if (through.length) {
      var why = el('p', 'deed-why', 'Found because it is used in ');
      through.forEach(function (s, k) {
        if (k) { why.appendChild(document.createTextNode(k === through.length - 1 ? ' and ' : ', ')); }
        why.appendChild(link('the ' + (s.short || s.title) + ' study', studyHref(s.href)));
      });
      why.appendChild(document.createTextNode('.'));
      li.appendChild(why);
    }
    return li;
  }

  /* the filters in use, each a button that takes it off; their count on the More filters fold */
  function drawChips(c) {
    if (!els.chips) { return; }
    while (els.chips.firstChild) { els.chips.removeChild(els.chips.firstChild); }
    var n = 0, folded = 0;
    FACETS.forEach(function (x) {
      var want = c.facets[x[0]];
      if (want === undefined) { return; }
      n += 1;
      if (x[1] !== 'tier') { folded += 1; }
      var text = FACET_NAMES[x[1]] + ': ' + label(x[1], V(x[1], want));
      var b = el('button', 'chip', text);
      b.type = 'button';
      attr(b, 'aria-label', 'Remove the filter ' + text);
      b.addEventListener('click', function () {
        var s = $(x[0]);
        if (s) { s.value = ''; }
        page = 0;
        run();
        if (els.q && els.q.focus) { els.q.focus(); }
      });
      els.chips.appendChild(b);
    });
    els.chips.hidden = n === 0;
    if (els.count) { els.count.textContent = folded ? ' (' + folded + ' in use)' : ''; }
  }

  /* the list in fixed pages of PAGE rows: every matching row is reachable by Previous and Next, however many match */
  function pages() { return Math.max(1, Math.ceil(matches.length / PAGE)); }
  function render() {
    var list = els.list;
    clear(list);
    if (page >= pages()) { page = pages() - 1; }
    if (page < 0) { page = 0; }
    var from = page * PAGE, to = Math.min(from + PAGE, matches.length);
    var frag = document.createDocumentFragment();
    var words = meta ? current().words : [];
    for (var i = from; i < to; i++) { frag.appendChild(card(rows[matches[i]], matches[i], words)); }
    list.appendChild(frag);
    els.more.hidden = to >= matches.length;
    if (els.prev) { els.prev.hidden = page === 0; }
    if (els.pager) { els.pager.hidden = pages() < 2; }
    if (els.pageNo) { els.pageNo.textContent = pages() > 1 ? 'Page ' + fmt(page + 1) + ' of ' + fmt(pages()) : ''; }
    var msg;
    var c = meta ? current() : { words: [], facets: {} };
    var active = c.words.length > 0 || Object.keys(c.facets).length > 0 || !!(els.order && els.order.value && els.order.value !== 'relevance');
    if (els.reset) { els.reset.hidden = !active; }   /* Clear all only when something is in use */
    if (failed) {
      msg = gone ? GONE : 'The registry could not be loaded here. Every row is in the Downloads, as JSON and CSV.';
    } else if (matches.length === 0) {
      msg = loading ? 'Loading the registry: ' + fmt(rows.length) + ' of ' + fmt(meta.row_count) + ' rows so far, none matching yet.'
        : 'No row matches. Try fewer words, one word at a time, or clear a filter.';
    } else {
      var all = c.words.length === 0 && Object.keys(c.facets).length === 0;
      if (els.opening) { els.opening.hidden = !(all && (!els.order || els.order.value === 'relevance' || !els.order.value)); }
      msg = 'Showing ' + (from ? fmt(from + 1) + ' to ' + fmt(to) : fmt(to)) + ' of ' + fmt(matches.length) +
        (all ? ' rows' : (matches.length === 1 ? ' matching row' : ' matching rows')) +
        (loading ? ' (still loading: ' + fmt(rows.length) + ' of ' + fmt(meta.row_count) + ' read)' : (all ? '' : ', of ' + fmt(meta.row_count) + ' in all')) + '.';
    }
    els.status.textContent = msg;
    if (meta) { drawChips(c); drawAlso(c); }
  }

  /* only files under this site's data directory, sent without credentials, never followed through a redirect; a missing
     snapshot file means a newer snapshot replaced this one while the page was open */
  var GONE = 'This page holds an older snapshot of the registry, now replaced. Reload the page to read the current one.';
  var gone = false;
  function getJSON(path) {
    if (!/^(?:[a-z0-9]+\/)*[a-z0-9-]+\.json$/.test(path)) { return Promise.reject(new Error('bad path')); }
    return fetch(DATA + path, { credentials: 'omit', redirect: 'error' }).then(function (res) {
      if (res.status === 404 && path !== 'meta.json') { gone = true; }
      if (!res.ok) { throw new Error('status ' + res.status); }
      return res.json();
    });
  }

  /* the first index file (small, and holding the first rows of the default order) is read alone, so the list is drawn
     soonest; then the rest a few at a time, taken in their order, the list drawn again at most every few tenths of a second
     and once all are read */
  var shardsAsked = false;
  function startShards() { if (shardsAsked || !meta) { return; } shardsAsked = true; loadShards(); }
  function loadShards() {
    var files = meta.shards, got = new Array(files.length), next = 0, taken = 0, drawn = 0, busy = 0;
    function take() {
      var before = taken;
      while (taken < files.length && got[taken]) {
        var part = got[taken];
        got[taken] = true;
        for (var i = 0; i < part.length; i++) {
          rows.push(part[i]); hay.push(haystack(part[i])); tkey.push(norm(part[i][1])); rank.push(tierRank(part[i]));
        }
        taken += 1;
      }
      if (taken === before && files.length) { return; }
      if (taken >= files.length) {
        loading = false; run();
        if (/^#row-[0-9a-f]{16}$/.test(window.location.hash)) { route(); }
        return;
      }
      var now = Date.now();
      if (!drawn || now - drawn > 400) { drawn = now; run(); }
    }
    function more() { while (!failed && busy < FETCHES && next < files.length) { one(); } }
    function one() {
      var k = next++;
      busy += 1;
      getJSON(files[k].file).then(function (part) {
        busy -= 1;
        if (failed) { return; }
        if (!Array.isArray(part)) { throw new Error('bad index file'); }
        got[k] = part; take(); more();
      }).catch(function () { failed = true; loading = false; render(); });
    }
    if (!files.length) { take(); return; }
    one();
  }

  function field(dl, labelText, node) {
    var wrap = el('div', 'deed-field');
    var dd = el('dd');
    dd.appendChild(node);
    wrap.appendChild(el('dt', null, labelText));
    wrap.appendChild(dd);
    dl.appendChild(wrap);
  }

  /* the reason codes of an ungettable source, in words */
  var REASONS = { not_collected: 'not collected by this registry, by policy; listed so a reader knows it exists and can go to it at its own address',
    licence_refused: 'licence refused (its terms refuse reuse)', offline: 'offline (its pages are gone)',
    paywall: 'behind a paywall (the records are sold, with no free way in)' };

  function valueNode(key, v, row) {
    if (key === 'licence_label' && v && row && row.licence_verdict !== 'open') {
      return el('span', null, 'the source names ' + v + ' for part of its content');
    }
    if (key === 'access_reason' && typeof v === 'string' && REASONS[v]) { return el('span', null, REASONS[v]); }
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) {
      return el('span', 'empty', 'not stated');
    }
    if (key === 'url' || key === 'licence_evidence_url') {
      var u = safeUrl(v);
      if (u) { var a = el('a', null, u); a.href = u; a.rel = 'noopener noreferrer'; return a; }
    }
    if (key === 'id') { return el('span', 'rid', v); }
    if (key === 'licence_verdict') { var vn = el('span', 'verdict', v); attr(vn, 'data-v', v); return vn; }
    if (key === 'tier') { return el('span', null, GROUPS[v] || v); }
    if (key === 'places') { return el('span', null, v.map(placeName).join(', ')); }
    if (key === 'language') { return el('span', null, langName(v)); }
    if (key === 'time_end' && typeof v === 'number' && v > 0 && row && typeof row.time_start === 'number' && row.time_start < 0) {
      return el('span', null, laterEnd(v));      /* a span crossing year 1: the later end carries AD/CE, as in the list line */
    }
    if ((key === 'time_start' || key === 'time_end') && typeof v === 'number') { return el('span', null, yearText(v)); }
    if (key === 'verified_on' && typeof v === 'string') { return el('span', null, dayText(v)); }
    if (key === 'topics') { var sp = el('span'); topicChips(sp, v.map(String)); return sp; }
    if (Array.isArray(v)) { return el('span', null, v.join(', ')); }
    return el('span', null, v);
  }

  /* what a reader checks first: the source's address, where and when it reaches, how to get at it, on what terms, and
     when the row was last read against it; then every other field the row states. The fields its source's pages do not
     state are named together on one line; then where the row is used, how to cite it, and the field names. */
  var LEAD = ['url', 'places', 'years', 'access_status', 'licence', 'verified_on'];
  function blank(v) { return v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0); }
  function lower(t) { t = String(t); return t.charAt(0).toLowerCase() + t.slice(1); }
  function drawRow(id, r, failed) {
    var body = els.viewBody;
    clear(body);
    if (els.title) { els.title.className = 'row-title'; }
    if (!r && failed) {   // the file could not be read: say so, never that the row does not exist
      if (els.title) { els.title.textContent = 'Row ' + id; }
      body.appendChild(el('p', null, gone ? GONE : 'This row could not be loaded just now. Reload the page to try again.'));
      return;
    }
    if (!r) {
      if (els.title) { els.title.textContent = 'No such row'; }
      body.appendChild(el('p', null, 'No row has the identifier ' + id + ' in this snapshot.'));
      return;
    }
    if (els.title) { els.title.textContent = r.title; }
    var labels = {};
    meta.fields.forEach(function (f) { labels[f[0]] = f[1]; });
    labels.topics = 'Search terms';
    var empty = [];
    var lead = el('div', 'row-lead');
    var ldl = el('dl');
    LEAD.forEach(function (k) {
      if (k === 'years') {
        var ys = years([0, 0, 0, 0, 0, r.time_start === undefined ? null : r.time_start, r.time_end === undefined ? null : r.time_end]);
        if (ys) { field(ldl, 'Years', el('span', null, ys)); } else { empty.push('years'); }
      } else if (k === 'licence') {
        var box = el('span');
        box.appendChild(valueNode('licence_verdict', r.licence_verdict, r));
        if (r.licence_verdict === 'open' && r.licence_label) { box.appendChild(document.createTextNode(': ' + r.licence_label)); }
        var tu = safeUrl(r.licence_evidence_url);
        if (tu) {   /* the page that states the terms, beside the verdict it supports */
          var tp = el('span', 'lic-terms');
          tp.appendChild(document.createTextNode((labels.licence_evidence_url || 'Terms page') + ': '));
          var ta = el('a', null, tu); ta.href = tu; ta.rel = 'noopener noreferrer';
          tp.appendChild(ta);
          box.appendChild(tp);
        }
        /* the verdict is a dated reading of the source's own terms, never a grant: said beside it, with the terms linked */
        var ln = el('span', 'lic-note', 'A dated reading of the terms the source states, made on the checked date; it grants nothing. ');
        ln.appendChild(link('Terms of use', 'terms.html#licence-readings'));
        box.appendChild(ln);
        field(ldl, labels.licence_verdict || 'Licence verdict', box);
      } else if (k === 'access_status') {
        field(ldl, labels.access_status || 'Access', accessNode(r.access_status));
      } else if (blank(r[k])) {
        empty.push(lower(labels[k] || k));
      } else {
        field(ldl, labels[k] || k, valueNode(k, r[k], r));
      }
    });
    lead.appendChild(ldl);
    body.appendChild(lead);
    var art = el('article', 'deed deed-full');
    attr(art, 'aria-label', 'Every field of the row');
    var dl = el('dl');
    var skip = { title: 1, url: 1, places: 1, time_start: 1, time_end: 1, access_status: 1, licence_verdict: 1, verified_on: 1 };
    if (r.licence_verdict === 'open') { skip.licence_label = 1; }
    if (safeUrl(r.licence_evidence_url)) { skip.licence_evidence_url = 1; }   /* given beside the verdict */
    meta.fields.forEach(function (f) {
      if (skip[f[0]]) { return; }
      if (f[0] === 'access_reason' && r.access_status !== 'ungettable') { return; }   /* a reason is given for ungettable only */
      if (blank(r[f[0]])) { empty.push(lower(labels[f[0]] || f[0])); return; }
      field(dl, labels[f[0]] || f[1], valueNode(f[0], r[f[0]], r));
    });
    art.appendChild(dl);
    if (empty.length) { art.appendChild(el('p', 'empties', 'Not stated in the pages of the source: ' + empty.join(', ') + '.')); }
    body.appendChild(art);
    var uses = usedIn[r.id] || [];
    if (uses.length) {   /* the studies whose sources include this row */
      var up = el('p', 'used-in');
      up.appendChild(document.createTextNode('Used in: '));
      uses.forEach(function (s, k) {
        if (k) { up.appendChild(document.createTextNode(', ')); }
        var h = studyHref(s.href);
        up.appendChild(h ? link(s.short || s.title, h) : document.createTextNode(s.short || s.title));
      });
      body.appendChild(up);
    }
    body.appendChild(citeBlock(r));
    var names = el('details', 'fieldnames');
    names.appendChild(el('summary', null, 'Field names in the downloads'));
    var nl = el('dl');
    meta.fields.forEach(function (f) { field(nl, f[1], el('span', 'key', f[0])); });
    names.appendChild(nl);
    body.appendChild(names);
    var p = el('p', 'note');
    p.appendChild(link('What each field means', 'read-a-row.html#fields'));
    body.appendChild(p);
    document.title = r.title + ' \u00b7 The Magonia Cadastre';
  }

  /* Cite this row: the title, the identifier, the snapshot, the day the row was checked and its address, in one line a
     reader can copy (the clipboard where the browser allows it, else the line is selected for the reader to copy) */
  function rowAddress(id) {
    var site = typeof meta.site_url === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(meta.site_url) ? meta.site_url : null;
    return site ? site + '/registry#row-' + id : null;
  }
  function citeBlock(r) {
    var sec = el('section', 'cite-block');
    attr(sec, 'aria-labelledby', 'cite-h');
    var h = el('h2', null, 'Cite this row');
    h.id = 'cite-h';
    sec.appendChild(h);
    var addr = rowAddress(r.id);
    /* the compiler is named as compiler of the Cadastre, never as author of the source the row describes */
    var by = typeof meta.compiler === 'string' && meta.compiler && meta.compiler.length < 120 ? 'In ' + meta.compiler + ' (compiler), ' : '';
    var text = r.title + '. Row ' + r.id + '. ' + by + 'The Magonia Cadastre, snapshot of ' + dayText(String(meta.snapshot_date || '')) +
      (r.verified_on ? '; row checked ' + dayText(r.verified_on) : '') + '.' + (addr ? ' ' + addr : '');
    var line = el('p', 'cite', text);
    line.id = 'cite-row';
    sec.appendChild(line);
    sec.appendChild(copyControl(line, text));
    return sec;
  }
  function copyControl(target, text) {
    var wrap = el('p', 'copy-wrap');
    var b = el('button', 'copy', 'Copy the citation');
    b.type = 'button';
    var say = el('span', 'copy-status');
    attr(say, 'role', 'status');
    b.addEventListener('click', function () { copyLine(target, text, say); });
    wrap.appendChild(b);
    wrap.appendChild(say);
    return wrap;
  }

  var routeGen = 0;   /* each change of address counts one; a row file that arrives after the address moved on is not drawn */
  function showRow(id) {
    var gen = routeGen;
    els.browse.hidden = true;
    if (els.intro) { els.intro.hidden = true; }
    els.view.hidden = false;
    if (els.back) { els.back.href = back.hash ? '#' + back.hash : '#browse'; }
    if (els.title) { els.title.textContent = 'Row ' + id; }
    while (els.viewBody.firstChild) { els.viewBody.removeChild(els.viewBody.firstChild); }   /* the old row goes at once */
    var b = id.slice(0, meta.bucket_prefix);
    var indexed = rows.some(function (r) { return r[0] === id; });
    /* a row the index lists but its bucket lacks is a failed load, never an absence */
    /* while the index is still loading (or failed to), a row missing from its bucket is not yet known absent: it reads as
       not loaded, and the view is drawn again once the whole index is read */
    var unsure = !indexed && (loading || failed);
    function focusTitle() { if (els.title && els.title.focus) { els.title.focus(); } }
    var done = function (obj) {
      if (gen !== routeGen) { return; }
      var r = obj ? obj[id] : null; drawRow(id, r, !r && (indexed || unsure)); focusTitle();
      if (!r && loading) { startShards(); }   /* the whole index settles whether the row exists; then it is drawn again */
    };
    if (buckets[b]) { done(buckets[b]); return; }
    if (meta.buckets.indexOf(b) < 0) { done(null); return; }
    getJSON(meta.rows_dir + b + '.json').then(function (obj) {
      /* a bucket is an object of rows keyed by their own id; anything else is a failed load, never an absence */
      var ok = obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(function (k) {
        return obj[k] && typeof obj[k] === 'object' && obj[k].id === k;
      });
      if (!ok) { throw new Error('bad bucket'); }
      buckets[b] = obj; done(obj);
    })
      .catch(function () { if (gen !== routeGen) { return; } drawRow(id, null, true); focusTitle(); startShards(); });
  }

  /* back on the list: the rows shown before, the scroll position, and the row's own link focused */
  function restore() {
    var id = back.id;
    back.id = null;
    if (!id) { return; }
    if (window.scrollTo) { try { window.scrollTo(0, back.y); } catch (e) { /* not a browser */ } }
    var items = els.list.children || [];
    for (var k = 0; k < items.length; k++) {
      var a = items[k].querySelector ? items[k].querySelector('a') : null;
      if (a && a.getAttribute && a.getAttribute('href') === '#row-' + id) {
        try { a.focus({ preventScroll: true }); } catch (e) { a.focus(); }
        break;
      }
    }
  }

  var baseTitle = document.title;
  var inRow = false;
  function route() {
    routeGen += 1;
    if (!meta) { return; }
    var m = /^#row-([0-9a-f]{16})$/.exec(window.location.hash);
    if (m) { inRow = true; showRow(m[1]); return; }
    startShards();   /* the list needs the whole index */
    var returning = inRow;
    inRow = false;
    els.view.hidden = true;
    els.browse.hidden = false;
    if (els.intro) { els.intro.hidden = false; }
    if (els.title) { els.title.textContent = 'The registry'; els.title.className = ''; }
    document.title = baseTitle;
    if (readState(window.location.hash)) { page = returning ? back.page : 0; run(); if (returning) { restore(); } return; }
    if (returning) { if (window.location.hash === '#browse') { page = back.page; render(); } restore(); return; }
    if (window.location.hash === '#browse') { els.q.focus(); }
  }

  els.q.addEventListener('input', function () {
    if (timer) { clearTimeout(timer); }
    timer = setTimeout(function () { page = 0; run(); }, 120);
  });
  /* Previous and Next: the new page drawn, the list's top brought into view and its first row's link focused */
  function turn(by) {
    page += by;
    render();
    var first = els.list.children[0];
    var a = first && first.querySelector ? first.querySelector('a') : null;
    if (a) { try { a.focus({ preventScroll: true }); } catch (e) { a.focus(); } }
    if (els.status && els.status.scrollIntoView) { try { els.status.scrollIntoView({ block: 'start' }); } catch (e) { /* older browsers */ } }
  }
  els.more.addEventListener('click', function () { turn(1); });
  if (els.prev) { els.prev.addEventListener('click', function () { turn(-1); }); }
  if (els.order) { els.order.addEventListener('change', function () { page = 0; run(); }); }
  if (els.hint) {
    els.hint.addEventListener('click', function (e) {
      var sel = $('f-tier'), b = meta ? meta.vocab.tier.indexOf('B') : -1;
      if (!sel || b < 0) { return; }
      if (e && e.preventDefault) { e.preventDefault(); }
      sel.value = String(b);
      page = 0;
      run();
    });
  }
  els.reset.addEventListener('click', function () {
    els.q.value = '';
    if (els.order) { els.order.value = 'relevance'; }
    FACETS.forEach(function (x) { var s = $(x[0]); if (s) { s.value = ''; } });
    page = 0;
    run();
    els.q.focus();
  });
  window.addEventListener('hashchange', route);
  /* opening a row from the list remembers where the reader was */
  els.list.addEventListener('click', function (e) {
    var t = e && e.target;
    while (t && t !== els.list && !(t.tagName === 'A' && t.getAttribute && /^#row-/.test(t.getAttribute('href') || ''))) { t = t.parentNode; }
    if (!t || t === els.list) { return; }
    back.id = (t.getAttribute('href') || '').slice(5);
    back.y = window.pageYOffset || 0;
    back.page = page;
  });

  /* on a phone the Source group and Order by controls move into the More filters fold, so the opening screen reaches the
     result state and the first result */
  ['c-order', 'c-tier'].forEach(function (cid) {
    var ctl = $(cid), grid = $('f-grid');
    if (!ctl || !grid || !window.matchMedia || !ctl.parentNode) { return; }
    var home = ctl.parentNode, next = ctl.nextSibling, mq = window.matchMedia('(max-width: 40rem)');
    function place() {
      if (mq.matches) { if (ctl.parentNode !== grid) { grid.insertBefore(ctl, grid.firstChild); } }
      else if (ctl.parentNode !== home) { home.insertBefore(ctl, next); }
    }
    place();
    if (mq.addEventListener) { mq.addEventListener('change', place); } else if (mq.addListener) { mq.addListener(place); }
  });

  getJSON('meta.json').then(function (m) {
    meta = m;
    indexStudies();
    fillSelects();
    if (els.hint && meta.vocab.tier.indexOf('B') >= 0) { els.hint.hidden = false; }
    route();   /* a row link reads its bucket alone; any other address starts the index (startShards) */
  }).catch(function () { failed = true; loading = false; els.status.textContent = 'The registry could not be loaded here. Every row is in the Downloads, as JSON and CSV.'; });
}());
