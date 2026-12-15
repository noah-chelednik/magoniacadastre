/* The Magonia Cadastre: the dossier for a place and a moment. Reads the static indexes of this site only (one edition's
   directory, named by the page), computes the sky with the sky module of this site, fills the tested query links for the
   date and place, and draws the dossier. Nothing is stored and nothing is sent anywhere. Every value shown names its
   source. */
(function (root) {
  'use strict';

  var EARTH_KM = 6371.0088;
  var MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
    'November', 'December'];
  var POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  var PLANETS = ['mercury', 'venus', 'mars', 'jupiter', 'saturn'];
  var KINDS = ['dataset', 'catalogue', 'archive', 'periodical', 'register', 'service'];
  var DAY_MS = 86400000;
  var NEAR_KM = 1000;   /* launches within this distance of the point are listed apart from the rest */
  function finite(x) { return typeof x === 'number' && isFinite(x); }
  function pad(n, w) { var s = String(Math.abs(n)); while (s.length < w) { s = '0' + s; } return (n < 0 ? '-' : '') + s; }
  function own(o, k) { return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  /* thousands grouped with commas, as en-GB writes them (a fixed rule, the same in every browser) */
  function group(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  /* a signed number with the minus sign U+2212, as tables print it */
  /* Kp written one way on every line of the dossier: two decimal places (the index runs in thirds: 2.33, 2.67) */
  function kpText(v) { return finite(v) ? v.toFixed(2) : ''; }
  function signed(x, d) { return finite(x) ? x.toFixed(d === undefined ? 1 : d).replace(/^-/, '\u2212') : ''; }

  /* ---- time ---------------------------------------------------------------------------------------------------- */
  function utcMs(y, mo, d, h, mi, s) {
    var t = new Date(0);
    t.setUTCFullYear(y, mo - 1, d);
    t.setUTCHours(h || 0, mi || 0, s || 0, 0);
    return t.getTime();
  }
  function parseMoment(s) {
    var m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)Z?)?$/.exec(String(s || ''));   /* the whole string, nothing after */
    if (!m) { return null; }
    var y = +m[1], mo = +m[2], d = +m[3], h = m[4] ? +m[4] : 0, mi = m[5] ? +m[5] : 0;
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) { return null; }
    var ms = utcMs(y, mo, d, h, mi);
    var t = new Date(ms);
    if (t.getUTCDate() !== d) { return null; }
    return ms;
  }
  function isoDate(ms) {
    var t = new Date(ms);
    return pad(t.getUTCFullYear(), 4) + '-' + pad(t.getUTCMonth() + 1, 2) + '-' + pad(t.getUTCDate(), 2);
  }
  function isoMinute(ms) {
    var t = new Date(ms);
    return isoDate(ms) + 'T' + pad(t.getUTCHours(), 2) + ':' + pad(t.getUTCMinutes(), 2) + 'Z';
  }
  function hm(ms) { var t = new Date(ms); return pad(t.getUTCHours(), 2) + ':' + pad(t.getUTCMinutes(), 2); }
  function hhmm(iso) { var m = /T(\d\d:\d\d)/.exec(String(iso || '')); return m ? m[1] : ''; }
  function dayText(ms) { var t = new Date(ms); return t.getUTCDate() + ' ' + MONTH_NAMES[t.getUTCMonth()] + ' ' + t.getUTCFullYear(); }
  /* local mean solar time at a longitude: UTC plus 4 minutes for each degree east */
  function solarMs(ms, lon) { return ms + Math.round(lon * 4 * 60000); }
  function solarText(ms, lon) { return hm(solarMs(ms, lon)); }
  function monthAdd(ym, k) {
    var y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + k;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    return pad(y, 4) + '-' + pad(m + 1, 2);
  }

  /* Era labels: a year before year 1 is written N BC/BCE, a year from 1 to 999 N AD/CE, year 0 as the source gives
     it (no such year in this reckoning), and thousands grouped from 10,000; a span crossing year 1 adds AD/CE to its later
     end. */
  function yearText(y) {
    if (y === 0) { return 'year 0 (as the source gives it)'; }
    var a = Math.abs(y), n = a >= 10000 ? group(a) : String(a);
    return y < 0 ? n + ' BC/BCE' : (y < 1000 ? n + ' AD/CE' : n);
  }
  function spanText(lo, hi) {
    var a = lo === null || lo === undefined ? null : lo;
    var b = hi === 'present' ? 'present' : (hi === null || hi === undefined ? null : hi);
    if (a === null && b === null) { return 'years not stated'; }
    if (a === null && b === 'present') { return 'start not stated, to present'; }
    var bt = b === null ? 'an end not stated' : (b === 'present' ? 'present' : (a !== null && a < 0 && b >= 1000 ? yearText(b) + ' AD/CE' : yearText(b)));
    var at = a === null ? 'a start not stated' : yearText(a);
    return at + ' to ' + bt;
  }

  /* a licence name is shown only beside an open verdict; beside unknown or restricted it would read as a contradiction */
  function licenceText(verdict, label) {
    return verdict === 'open' ? (label || 'open') : (verdict || 'unknown');
  }

  /* ---- query links (the same filling as the registry list of link patterns) ------------------------------------------ */
  function fmt4(x) {
    var s = x.toFixed(4);
    if (s.indexOf('.') >= 0) { s = s.replace(/0+$/, '').replace(/\.$/, ''); }
    return s;
  }
  function linkValues(date, lat, lon, half) {
    var v = {};
    var ms = parseMoment(date);
    if (ms !== null) {
      var t = new Date(ms), y = t.getUTCFullYear(), mo = t.getUTCMonth() + 1, d = t.getUTCDate();
      v.date = isoDate(ms); v.year = pad(y, 4); v.yy = pad(y % 100, 2); v.month = pad(mo, 2); v.mon = MON[mo - 1];
      v.day = pad(d, 2); v.month_n = String(mo); v.day_n = String(d); v.yyyymmdd = pad(y, 4) + pad(mo, 2) + pad(d, 2);
      v.date_next = isoDate(ms + DAY_MS);
    }
    if (finite(lat) && finite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
      var h = finite(half) ? half : 1.0;
      var w = Math.max(-180, lon - h), s = Math.max(-90, lat - h), e = Math.min(180, lon + h), n = Math.min(90, lat + h);
      v.lat = fmt4(lat); v.lon = fmt4(lon); v.west = fmt4(w); v.south = fmt4(s); v.east = fmt4(e); v.north = fmt4(n);
      v.bbox = [w, s, e, n].map(fmt4).join(',');
    }
    return v;
  }
  function fill(pattern, date, lat, lon, half) {
    var v = linkValues(date, lat, lon, half), missing = false;
    var out = String(pattern).replace(/\{([^{}]*)\}/g, function (m0, k) {
      if (!own(v, k)) { missing = true; return m0; }
      return v[k];
    });
    if (missing) { return null; }
    return safeUrl(out);
  }
  /* an address is linked only when it parses as http or https, names no user or password, and holds no control
     character, space or backslash; it is linked exactly as given */
  function safeUrl(u) {
    if (typeof u !== 'string' || !/^https?:\/\/[^\s\\\u0000-\u001f\u007f]+$/i.test(u)) { return null; }
    if (typeof URL !== 'function') { return /^https?:\/\/[^\/?#@]+(?:[\/?#]|$)/i.test(u) ? u : null; }   /* no parser: no user part */
    try {
      var p = new URL(u);
      if ((p.protocol !== 'http:' && p.protocol !== 'https:') || p.username || p.password || !p.hostname) { return null; }
    } catch (e) { return null; }
    return u;
  }
  /* the fixed address patterns of the copied layers: an airfield's page at OurAirports, a fireball list page at its
     network's own host; anything else is not linked */
  function airfieldUrl(ident) {
    return typeof ident === 'string' && /^[A-Za-z0-9-]{1,16}$/.test(ident) ?
      'https://ourairports.com/airports/' + encodeURIComponent(ident) + '/' : null;
  }
  var FIREBALL_HOSTS = { spmn: /^https:\/\/www\.spmn\.uji\.es\/[A-Za-z0-9\/_.-]{1,120}$/, en: /^https:\/\/meteor\.asu\.cas\.cz\/[A-Za-z0-9\/_.-]{1,160}$/ };
  function fireballUrl(src, u) { return own(FIREBALL_HOSTS, src) && FIREBALL_HOSTS[src].test(String(u || '')) ? u : null; }
  function needsStation(pattern) { return /\{station\}/.test(String(pattern)); }
  function inSpan(lo, hi, y) {
    if (lo !== null && lo !== undefined && y < +lo) { return false; }
    if (hi !== null && hi !== undefined && hi !== 'present' && y > +hi) { return false; }
    return true;
  }

  /* ---- geometry ----------------------------------------------------------------------------------------------------- */
  function rad(x) { return x * Math.PI / 180; }
  /* haversine on a sphere of 6371.0088 km, the formula of the spine's own distances */
  function distanceKm(lat1, lon1, lat2, lon2) {
    var a = Math.sin(rad(lat2 - lat1) / 2), b = Math.sin(rad(lon2 - lon1) / 2);
    var h = a * a + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * b * b;
    return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function tileName(lat0, lon0) {
    return (lat0 >= 0 ? 'n' : 's') + pad(Math.abs(lat0), 2) + (lon0 >= 0 ? 'e' : 'w') + pad(Math.abs(lon0), 3);
  }
  function tilesFor(lat, lon, km) {
    var dlat = km / 111.2, lo = Math.max(-90, lat - dlat), hi = Math.min(89.999, lat + dlat);
    var c = Math.cos(rad(Math.min(89.9, Math.max(Math.abs(lo), Math.abs(hi)))));
    var dlon = c > 0.02 ? km / (111.2 * c) : 360;
    var names = [], seen = {};
    for (var a = Math.floor(lo / 10) * 10; a <= Math.floor(hi / 10) * 10; a += 10) {
      if (dlon >= 180) {
        for (var b0 = -180; b0 < 180; b0 += 10) { add(a, b0); }
      } else {
        for (var b = Math.floor((lon - dlon) / 10) * 10; b <= Math.floor((lon + dlon) / 10) * 10; b += 10) {
          add(a, ((b + 180) % 360 + 360) % 360 - 180);
        }
      }
    }
    function add(x, y) { var n = tileName(x, y); if (!seen[n]) { seen[n] = true; names.push(n); } }
    return names;
  }
  function compass(az) { return POINTS[Math.round(((az % 360) + 360) % 360 / 22.5) % 16]; }
  /* ---- places ------------------------------------------------------------------------------------------------------- */
  function placeOf(lat, lon, grid) {
    var la = Math.floor(lat), lo = Math.floor(lon);
    for (var ring = 0; ring <= 3; ring++) {
      var hits = [], cont = {}, regs = [];
      for (var a = la - ring; a <= la + ring; a++) {
        for (var b = lo - ring; b <= lo + ring; b++) {
          if (Math.max(Math.abs(a - la), Math.abs(b - lo)) !== ring) { continue; }
          var bb = ((b + 180) % 360 + 360) % 360 - 180;
          var k = a + ',' + bb;
          if (own(grid, k)) {
            grid[k][0].forEach(function (c) { if (hits.indexOf(c) < 0) { hits.push(c); } });
            (grid[k][2] || []).forEach(function (r) { if (regs.indexOf(r) < 0) { regs.push(r); } });
            if (grid[k][1]) { cont[grid[k][1]] = (cont[grid[k][1]] || 0) + 1; }
          }
        }
      }
      if (hits.length) {
        var best = null;
        Object.keys(cont).forEach(function (c) { if (best === null || cont[c] > cont[best]) { best = c; } });
        return { countries: hits, continent: best, ring: ring, regions: regs };
      }
    }
    return { countries: [], continent: null, ring: null, regions: [] };
  }
  function regionKeys(lat, lon, place, meta) {
    var keys = [];
    function add(k) { if (own(meta.regions, k) && keys.indexOf(k) < 0) { keys.push(k); } }
    place.countries.forEach(function (c) {
      add(c);
      /* the parts of the country (ISO 3166-2 regions) the point lies in: rows naming a part are listed only there */
      (place.regions || []).forEach(function (r) { if (r.indexOf(c + '-') === 0) { add('s-' + r); } });
      var info = meta.countries[c];
      if (info && info.region) { add('r-' + info.region); }
      if (info && info.continent) { add('r-' + info.continent); }
    });
    if (place.continent) { add('r-' + place.continent); }
    if (lat >= 66.56) { add('r-Arctic'); }
    if (lat <= -60) { add('r-Antarctica'); }
    add(lat >= 0 ? 'r-Northern Hemisphere' : 'r-Southern Hemisphere');
    /* latitude bands a row names ("tropics (40 S to 40 N)"): key b-<south>_<north> */
    Object.keys(meta.regions || {}).sort().forEach(function (k) {
      var b = /^b-(\d+(?:\.\d)?)([NS])_(\d+(?:\.\d)?)([NS])$/.exec(k);
      if (!b) { return; }
      var lo = (b[2] === 'S' ? -1 : 1) * parseFloat(b[1]), hi = (b[4] === 'S' ? -1 : 1) * parseFloat(b[3]);
      if (lo <= lat && lat <= hi) { add(k); }
    });
    add('global');
    return keys;
  }

  /* ---- registry sources ---------------------------------------------------------------------------------------------- */
  function linksFor(meta, rowId, year) {
    var out = [];
    (meta.links || []).forEach(function (e) {
      if (e[0] === rowId && inSpan(e[3], e[4], year)) { out.push(e); }
    });
    return out;
  }
  /* how closely a region file's key places the point: a part of a country 0, a country 1, a continent or wider region 2,
     a hemisphere or latitude band 3, the whole world 4 */
  function precisionOf(key) {
    if (/^s-/.test(key)) { return 0; }
    if (/^[A-Z]{2}$/.test(key)) { return 1; }
    if (key === 'r-Northern Hemisphere' || key === 'r-Southern Hemisphere' || /^b-/.test(key)) { return 3; }
    if (/^r-/.test(key)) { return 2; }
    return 4;
  }
  /* A2: how a row's places fit the point: 0 a place in the part of the country the point lies in (the row is filed
     under that part, or names a town or state there), 1 no place narrower than a country, 2 a narrower place this page
     cannot place, 3 narrower places all elsewhere; parts: the ISO 3166-2 parts the point lies in */
  function placeFit(e, parts) {
    if (e.precision === 0 || e.parts.some(function (p) { return parts.indexOf(p) >= 0; })) { return 0; }
    if (!e.parts.length) { return 1; }
    return e.parts.indexOf('?') >= 0 ? 2 : 3;
  }
  /* among rows of one fit: how near the nearest town the row names lies (towns: [[lat, lon]] from the region file); 0
     within 50 km, 1 within 150 km, 2 farther or no town placed. The 1 degree square the point lies in can touch several
     parts of a country, so a part alone does not say a row is local */
  function nearBand(e, lat, lon) {
    var best = Infinity;
    e.towns.forEach(function (t) {
      if (Array.isArray(t) && finite(t[0]) && finite(t[1])) { best = Math.min(best, distanceKm(lat, lon, t[0], t[1])); }
    });
    return best <= 50 ? 0 : (best <= 150 ? 1 : 2);
  }
  /* the subjects of the records this page weighs (things seen in the sky, and the official and military records of
     them): a row on one of them comes first among rows of the same fit; among them, a row on accounts of
     things seen in the sky first, then the sky and the air themselves, then the official and military records (an
     inquiry series of a ministry is not lifted above a source on the accounts) */
  var SKY_TOPICS = ['ufo', 'aviation', 'military', 'government', 'meteors', 'astronomy', 'spaceflight', 'space_weather',
    'geomagnetism', 'weather', 'lightning', 'observing'];
  var RECORD_TOPICS = ['military', 'government'];
  /* an official record of accidents or disasters (subjects 'government' and 'hazards' together: an air accident or
     casualty inquiry series, a disaster damage report) is about the mishap, not the sky its aviation or weather subject
     names: it is not lifted to the sky and the air, and ranks with the official records */
  function inquiryRecord(topics) {
    return topics.indexOf('government') >= 0 && topics.indexOf('hazards') >= 0;
  }
  function topicRank(topics) {
    if (topics.indexOf('ufo') >= 0) { return 0; }
    if (!inquiryRecord(topics) &&
        topics.some(function (t) { return SKY_TOPICS.indexOf(t) >= 0 && RECORD_TOPICS.indexOf(t) < 0; })) { return 1; }
    return topics.some(function (t) { return RECORD_TOPICS.indexOf(t) >= 0; }) ? 2 : 3;
  }
  /* the study whose place and moment these are (a worked example, or a study plate's link), else null */
  function studyAt(meta, lat, lon, time) {
    var hit = null;
    (meta && Array.isArray(meta.cases) ? meta.cases : []).some(function (c) {
      /* the worked example's moment, or the moment of any of its periods (the study plate's links to the dossier) */
      var at = c && (c.time === time || (Array.isArray(c.moments) && c.moments.indexOf(time) >= 0));
      if (at && finite(c.lat) && finite(c.lon) && Math.abs(c.lat - lat) < 5e-5 && Math.abs(c.lon - lon) < 5e-5) {
        hit = c;
        return true;
      }
      return false;
    });
    return hit;
  }
  /* named: the registry rows the study at this place and moment names as holding its accounts (its own data, in the
     layout of a region file's row); they are listed first, whatever their years, and not again in the groups below */
  function sourcesFor(year, docs, meta, date, lat, lon, parts, named) {
    parts = parts || [];
    named = Array.isArray(named) ? named : [];
    var seen = {}, covers = [], partial = [], undated = [];
    function entry(r, key) {
      var lo = finite(r[7]) ? r[7] : null, hi = r[8] === 'present' ? meta.snapshot_year : (finite(r[8]) ? r[8] : null);
      return { id: r[0], title: r[1], kind: r[2], access: r[3], verdict: r[4], licence: r[5], url: r[6],
        start: r[7], end: r[8], language: r[9], tier: r[10], places: Array.isArray(r[11]) ? r[11] : [],
        via: key === null ? [] : [r[12]], region: key, links: [], stations: [], precision: key === null ? 4 : precisionOf(key),
        topics: Array.isArray(r[13]) ? r[13] : [], parts: Array.isArray(r[14]) ? r[14] : [],
        towns: Array.isArray(r[15]) ? r[15] : [],
        width: lo !== null && hi !== null ? hi - lo : null, lo: lo, hi: hi };
    }
    function addLinks(ent) {
      /* every tested pattern of the row, each with its own label, its box filled at the half-width it was tested with */
      linksFor(meta, ent.id, year).forEach(function (e) {
        if (needsStation(e[1])) { ent.stations.push({ note: e[6], label: e[5] }); return; }
        var url = fill(e[1], date, lat, lon, finite(e[7]) && e[7] > 0 ? e[7] : 1.0);
        if (url) { ent.links.push({ url: url, label: e[5], granularity: e[2] }); }
      });
    }
    docs.forEach(function (doc) {
      if (!doc) { return; }
      var dec = String(Math.floor(year / 10) * 10), pool = null;
      if (year >= 1700 && doc.decades) {
        pool = {};
        (doc.decades[dec] || []).forEach(function (i) { pool[i] = true; });
      }
      doc.rows.forEach(function (r, i) {
        var id = r[0];
        if (own(seen, id)) {
          if (seen[id].via.indexOf(r[12]) < 0) { seen[id].via.push(r[12]); }
          seen[id].precision = Math.min(seen[id].precision, precisionOf(doc.key));
          return;
        }
        var ent = entry(r, doc.key), lo = ent.lo, hi = ent.hi;
        var group = null;
        if (lo !== null && hi !== null) {
          if (pool !== null && !pool[i]) { return; }
          if (lo <= year && year <= hi) { group = covers; }
        } else if (lo !== null || hi !== null) {
          if ((lo === null || lo <= year) && (hi === null || hi >= year)) { group = partial; }
        } else {
          group = undated;
        }
        if (!group) { return; }
        seen[id] = ent;
        addLinks(ent);
        ent.group = group;
        group.push(ent);
      });
    });
    /* the rows the study names: the region file's entry where the point's regions list it (its links and matched place
       kept), else the study's own copy of the row; out of their year group either way */
    var first = [], namedCovers = 0;
    named.forEach(function (r) {
      if (!Array.isArray(r) || typeof r[0] !== 'string' || first.some(function (e) { return e.id === r[0]; })) { return; }
      var ent = own(seen, r[0]) ? seen[r[0]] : null;
      if (ent) {
        ent.group.splice(ent.group.indexOf(ent), 1);
      } else {
        ent = entry(r, null);
        addLinks(ent);
        if (ent.lo !== null && ent.hi !== null) { ent.group = ent.lo <= year && year <= ent.hi ? covers : null; }
      }
      if (ent.group === covers) { namedCovers += 1; }
      first.push(ent);
    });
    covers.concat(partial, undated, first).forEach(function (e) { delete e.group; delete e.lo; delete e.hi; });
    /* sources of accounts first (tier B, then C), under their own heading, then the context datasets (tier A) by kind;
       within each group by fit: a tested link for this date first, then how the row's places fit the point (see
       placeFit; among rows with no narrower place, a country before a continent, a hemisphere, the world), then a row
       on the subjects this page weighs, then how near the row's town lies (see nearBand), then the narrowest stated
       span, then the title */
    first.concat(covers, partial, undated).forEach(function (e) {
      e.fit = placeFit(e, parts);
      e.sky = topicRank(e.topics);
      e.near = finite(lat) && finite(lon) ? nearBand(e, lat, lon) : 2;
    });
    function rank(a, b) {
      var la = a.links.length ? 0 : 1, lb = b.links.length ? 0 : 1;
      if (la !== lb) { return la - lb; }
      if (a.fit !== b.fit) { return a.fit - b.fit; }
      if (a.precision !== b.precision) { return a.precision - b.precision; }
      if (a.sky !== b.sky) { return a.sky - b.sky; }
      if (a.near !== b.near) { return a.near - b.near; }
      var wa = a.width === null ? Infinity : a.width, wb = b.width === null ? Infinity : b.width;
      if (wa !== wb) { return wa < wb ? -1 : 1; }
      var ta = String(a.title).toLowerCase(), tb = String(b.title).toLowerCase();
      return ta < tb ? -1 : (ta > tb ? 1 : 0);
    }
    function byKind(list) {
      var acc = { B: [], C: [] }, g = {};
      list.forEach(function (e) {
        if (e.tier === 'B' || e.tier === 'C') { acc[e.tier].push(e); } else { (g[e.kind] = g[e.kind] || []).push(e); }
      });
      var out = [];
      if (acc.B.length) { out.push({ kind: 'sources of accounts, core: tier B', tier: 'B', rows: acc.B.sort(rank) }); }
      if (acc.C.length) { out.push({ kind: 'sources of accounts, the long tail: tier C', tier: 'C', rows: acc.C.sort(rank) }); }
      var order = KINDS.filter(function (k) { return own(g, k); });
      Object.keys(g).forEach(function (k) { if (order.indexOf(k) < 0) { order.push(k); } });
      return out.concat(order.map(function (k) { return { kind: 'context ' + k + 's', tier: 'A', rows: g[k].sort(rank) }; }));
    }
    var all = first.concat(covers, partial, undated);
    return { named: first, covers: byKind(covers), partial: byKind(partial), undated: byKind(undated),
      counts: { named: first.length, namedCovers: namedCovers, covers: covers.length, partial: partial.length, undated: undated.length },
      linked: all.filter(function (e) { return e.links.length > 0; }).length };
  }

  /* ---- stations and airfields ------------------------------------------------------------------------------------------ */
  function stationsNear(lat, lon, km, year, tiles, meta) {
    var nets = meta.networks.map(function (n) { return { net: n, operating: [], undated: [], closed: 0, unlisted: 0, notYet: 0 }; });
    tiles.forEach(function (t) {
      if (!t) { return; }
      /* held stations this page does not list (terms not known; not run by a US federal agency): aggregate counts per
         1 degree square and decade; a square counts when any part of it lies within the radius */
      var dec = Math.floor(year / 10) * 10;
      (t.others || []).forEach(function (o) {
        var g = nets[o[0]];
        if (!g || !finite(o[1]) || !finite(o[2]) || o[3] !== dec || !finite(o[4])) { return; }
        var nlat = Math.max(o[1], Math.min(o[1] + 1, lat)), nlon = Math.max(o[2], Math.min(o[2] + 1, lon));
        if (distanceKm(lat, lon, nlat, nlon) <= km) { g.unlisted += o[4]; }
      });
      t.stations.forEach(function (s) {
        if (!finite(s[3]) || !finite(s[4])) { return; }
        var d = distanceKm(lat, lon, s[3], s[4]);
        if (d > km) { return; }
        var g = nets[s[0]];
        if (!g) { return; }
        var ent = { id: s[1], name: s[2], lat: s[3], lon: s[4], first: s[5], last: s[6], km: d,
          measures: (s[7] || []).map(function (i) { return meta.measures[i]; }), elevation: s[8], country: s[9], type: s[10] };
        if (finite(s[5]) && finite(s[6])) {
          if (s[5] <= year && year <= s[6]) { g.operating.push(ent); } else { g.closed += 1; }
        } else if (g.net.start && finite(g.net.start.year) && g.net.start.year > year) {
          g.notYet += 1;   /* a list with no years of its own, of a network whose stated start is after the date: not listed */
        } else {
          g.undated.push(ent);
        }
      });
    });
    nets.forEach(function (g) {
      g.operating.sort(function (a, b) { return a.km - b.km; });
      g.undated.sort(function (a, b) { return a.km - b.km; });
    });
    return nets.filter(function (g) { return !g.net.airfields; });
  }
  /* the airfields of the OurAirports list (present-day) within the radius, nearest first */
  function airfieldsNear(lat, lon, km, docs) {
    var out = { within: [], closed: 0, withheld: 0 };
    docs.forEach(function (d) {
      if (!d) { return; }
      if (finite(d.withheld)) { out.withheld += d.withheld; }
      (d.airfields || []).forEach(function (a) {
        if (!finite(a[4]) || !finite(a[5])) { return; }
        var k = distanceKm(lat, lon, a[4], a[5]);
        if (k > km) { return; }
        out.within.push(airfield(a, k));
        if (a[2]) { out.closed += 1; }
      });
    });
    out.within.sort(function (a, b) { return a.km - b.km; });
    return out;
  }
  function airfield(a, k) {
    return { ident: a[0], type: a[1], closed: a[2] === true, name: a[3], lat: a[4], lon: a[5], country: a[6], region: a[7],
      town: a[8], icao: a[9], iata: a[10], gps: a[11], local: a[12], military: a[13] === true, km: k };
  }
  function nearestAirfields(lat, lon, docs, n) {
    var all = [];
    docs.forEach(function (d) {
      (d && d.airfields || []).forEach(function (a) {
        if (finite(a[4]) && finite(a[5])) { all.push(airfield(a, distanceKm(lat, lon, a[4], a[5]))); }
      });
    });
    all.sort(function (a, b) { return a.km - b.km; });
    return all.slice(0, n);
  }

  /* ---- spine ----------------------------------------------------------------------------------------------------------- */
  function kpNear(ms, docs) {
    var out = [];
    [-1, 0, 1].forEach(function (k) {
      var day = isoDate(ms + k * DAY_MS), doc = docs[day.slice(0, 4)];
      var vals = doc && doc.kp && own(doc.kp, day) ? doc.kp[day] : null;
      if (!vals) { return; }
      var d0 = parseMoment(day), pre = (doc.prelim || []).indexOf(day) >= 0;
      vals.forEach(function (v, i) {
        if (finite(v)) { out.push({ start: d0 + i * 3 * 3600000, value: v, day: day, prelim: pre }); }
      });
    });
    return out;
  }
  function siteOf(sites, code) {
    if (!code) { return null; }
    var c = String(code), s = own(sites, c) ? sites[c] : (own(sites, c.replace(/\?$/, '')) ? sites[c.replace(/\?$/, '')] : null);
    return s ? { short: s[0], name: s[1], lat: s[2], lon: s[3], error: s[4] } : null;
  }
  function launchEntry(e, date, ms, lat, lon, sites) {
    var t = e[0] ? parseMoment(date + 'T' + e[0]) : null;
    var km = finite(e[10]) && finite(e[11]) ? distanceKm(lat, lon, e[10], e[11]) : null;
    return { date: date, time: e[0], precision: e[1], id: e[2], vehicle: e[3], flight: e[4], mission: e[5], category: e[6],
      outcome: e[7], site: e[8], pad: e[9], plat: e[10], plon: e[11], error: e[12], point: km === null ? null : e[13],
      uncertain: e[14] === true, km: km, siteInfo: siteOf(sites, e[8]), hours: t === null || ms === null ? null : (ms - t) / 3600000 };
  }
  function launchesNear(ms, docs, lat, lon, sites) {
    var out = { day: [], before: [], month: [] };
    var today = isoDate(ms), yday = isoDate(ms - DAY_MS);
    [[yday, out.before], [today, out.day]].forEach(function (p) {
      var doc = docs[p[0].slice(0, 4)];
      if (doc && own(doc.d, p[0])) {
        doc.d[p[0]].forEach(function (e) { p[1].push(launchEntry(e, p[0], ms, lat, lon, sites)); });
      }
    });
    var mdoc = docs[today.slice(0, 4)];
    if (mdoc && own(mdoc.m, today.slice(0, 7))) {
      mdoc.m[today.slice(0, 7)].forEach(function (e) { var x = launchEntry(e, today.slice(0, 7), null, lat, lon, sites); out.month.push(x); });
    }
    return out;
  }
  /* the window a catalogue time stands for, [start, end) in ms: the unit holding the value, widened by one unit on each
     side when the catalogue marks it uncertain (the catalogue's own reading of a vague date) */
  var WIDTH_MIN = { second: 1 / 60, minute: 1, centiday: 14.4, hour: 60, deciday: 144, day: 1440 };
  function vagueWindow(key, utc, precision, uncertain) {
    if (precision === 'month') {
      var a = uncertain ? monthAdd(key, -1) : key, b = monthAdd(key, uncertain ? 2 : 1);
      return [parseMoment(a + '-01'), parseMoment(b + '-01')];
    }
    var d = parseMoment(key);
    if (d === null || !own(WIDTH_MIN, precision)) { return null; }
    if (utc) {
      var m = /^(\d\d):(\d\d)(?::(\d\d))?$/.exec(utc);
      if (m) { d = d + (+m[1]) * 3600000 + (+m[2]) * 60000 + (m[3] ? +m[3] * 1000 : 0); }
    }
    var w = Math.round(WIDTH_MIN[precision] * 60000);
    return uncertain ? [d - w, d + 2 * w] : [d, d + w];
  }
  var REENTRY_TYPES = { P: 'payload', R: 'rocket stage', C: 'component', D: 'debris' };
  /* the catalogued re-entries and landings whose time window meets the two UTC days (the day before and the day of the
     moment); attached objects (status A...) grouped under the object they came down with */
  function reentriesNear(ms, docs, lat, lon, meanings) {
    var date = isoDate(ms), from = parseMoment(isoDate(ms - DAY_MS)), to = parseMoment(date) + DAY_MS;
    var hits = [], seenKey = {};
    function look(key, list) {
      (list || []).forEach(function (e, i) {
        var w = vagueWindow(key, e[0], e[1], e[2]);
        if (!w || w[1] <= from || w[0] >= to) { return; }
        var id = key + '|' + i + '|' + e[3];
        if (own(seenKey, id)) { return; }
        seenKey[id] = true;
        var km = finite(e[10]) && finite(e[11]) ? distanceKm(lat, lon, e[10], e[11]) : null;
        var type = String(e[6] || '').trim().charAt(0);
        hits.push({ key: key, utc: e[0], precision: e[1], uncertain: e[2] === true, jcat: e[3], satcat: e[4], piece: e[5],
          type: own(REENTRY_TYPES, type) ? REENTRY_TYPES[type] : 'object', name: e[7], status: e[8],
          statusText: own(meanings || {}, String(e[8] || '').replace(/\?$/, '')) ? meanings[String(e[8]).replace(/\?$/, '')] : (e[8] || 'not given'),
          dest: e[9], km: km, parent: e[12], state: e[13], mass: e[14], window: w, month: e[1] === 'month' });
      });
    }
    for (var k = -2; k <= 1; k++) {
      var day = isoDate(ms + k * DAY_MS), doc = docs[day.slice(0, 4)];
      if (doc && doc.d) { look(day, doc.d[day]); }
    }
    var months = {};
    [-1, 0, 1].forEach(function (k) { months[monthAdd(isoDate(ms - DAY_MS).slice(0, 7), k)] = true; months[monthAdd(date.slice(0, 7), k)] = true; });
    Object.keys(months).sort().forEach(function (mo) { var doc = docs[mo.slice(0, 4)]; if (doc && doc.m) { look(mo, doc.m[mo]); } });
    hits.sort(function (a, b) { return a.window[0] - b.window[0] || String(a.name).localeCompare(String(b.name)); });
    var groups = [], byParent = {};
    hits.forEach(function (h) {
      if (/^A/.test(String(h.status || '')) && h.parent) {
        if (!own(byParent, h.parent)) { byParent[h.parent] = { parent: h.parent, items: [] }; groups.push(byParent[h.parent]); }
        byParent[h.parent].items.push(h);
      } else {
        groups.push({ parent: null, items: [h] });
      }
    });
    return { hits: hits, groups: groups };
  }
  /* the fireballs listed on the two UTC days (the night before the moment as well), and those whose list number names
     one of these days though they are filed under another */
  function fireballsNear(ms, docs) {
    var out = [], seenKey = {};
    [isoDate(ms - DAY_MS), isoDate(ms)].forEach(function (day) {
      var doc = docs[day.slice(0, 4)];
      if (!doc) { return; }
      [[doc.d, false], [doc.c, true]].forEach(function (p) {
        ((p[0] || {})[day] || []).forEach(function (e) {
          var id = e[11] + '|' + e[3] + '|' + (e[4] || e[8] || '') + '|' + (e[0] || '');
          if (own(seenKey, id)) { return; }
          seenKey[id] = true;
          out.push({ utc: e[0], precision: e[1], error: e[2], src: e[3], number: e[4], magnitude: e[5], origin: e[6],
            area: e[7], title: e[8], url: fireballUrl(e[3], e[9]), other: e[10], printed: e[11], byNumber: p[1] });
        });
      });
    });
    out.sort(function (a, b) { return (a.printed + (a.utc || '')).localeCompare(b.printed + (b.utc || '')); });
    return out;
  }
  /* the regions the fireball lists held here cover, roughly: the Spanish network (Spain, Portugal, the Balearic and
     Canary Islands and the seas around them) and the European network (central Europe) */
  var FIREBALL_AREAS = { spmn: [26, 45, -19, 6], en: [45, 56, 4, 25] };
  function inArea(src, lat, lon) { var b = FIREBALL_AREAS[src]; return lat >= b[0] && lat <= b[1] && lon >= b[2] && lon <= b[3]; }

  /* ---- weather tiles -------------------------------------------------------------------------------------------------- */
  var SIZES = { uint8: 1, int8: 1, uint16: 2, int16: 2, uint32: 4, int32: 4 };
  function readTile(bytes) {
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'WXT1') { throw new Error('not a weather tile'); }
    var hl = dv.getUint32(4, true);
    var header = JSON.parse(new TextDecoder('utf-8').decode(bytes.subarray(8, 8 + hl)));
    return { header: header, dv: dv, offset: 8 + hl };
  }
  function tileValue(tile, field, cell, day) {
    var h = tile.header, off = tile.offset, n = h.n_cells * h.n_days;
    for (var i = 0; i < h.fields.length; i++) {
      var f = h.fields[i], size = SIZES[f.dtype];
      if (!size) { return null; }
      if (f.name === field) {
        var at = off + (cell * h.n_days + day) * size, raw;
        if (f.dtype === 'uint8') { raw = tile.dv.getUint8(at); }
        else if (f.dtype === 'int8') { raw = tile.dv.getInt8(at); }
        else if (f.dtype === 'uint16') { raw = tile.dv.getUint16(at, true); }
        else if (f.dtype === 'int16') { raw = tile.dv.getInt16(at, true); }
        else if (f.dtype === 'uint32') { raw = tile.dv.getUint32(at, true); }
        else { raw = tile.dv.getInt32(at, true); }
        if (raw === f.missing) { return null; }
        var v = raw * f.scale + f.offset;
        return finite(v) ? v : null;
      }
      off += n * size;
    }
    return null;
  }
  function weatherCell(lat, lon, deg) {
    var g = deg || 2;
    var clat = g * Math.ceil((lat - g / 2) / g), clon = g * Math.floor((lon + g / 2) / g);
    if (clon >= 180) { clon -= 360; }
    if (clat > 90) { clat = 90; }
    return [clat, clon];
  }
  function weatherAt(tile, lat, lon, ms) {
    var h = tile.header, c = weatherCell(lat, lon, h.grid_deg), idx = -1;
    for (var i = 0; i < h.cells.length; i++) {
      if (Math.abs(h.cells[i][0] - c[0]) < 1e-6 && Math.abs(h.cells[i][1] - c[1]) < 1e-6) { idx = i; break; }
    }
    if (idx < 0) { return null; }
    var day = Math.round((parseMoment(isoDate(ms)) - parseMoment(h.first_day)) / DAY_MS);
    if (day < 0 || day >= h.n_days) { return null; }
    var vals = {};
    h.fields.forEach(function (f) { vals[f.name] = { value: tileValue(tile, f.name, idx, day), unit: f.unit }; });
    return { cell: c, values: vals };
  }
  function gunzip(bytes, io) {
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      if (io && io.gunzip) { return io.gunzip(bytes); }
      if (typeof DecompressionStream === 'undefined') { return Promise.reject(new Error('no gzip support')); }
      var ds = new DecompressionStream('gzip');
      var stream = new Blob([bytes]).stream().pipeThrough(ds);
      return new Response(stream).arrayBuffer().then(function (b) { return new Uint8Array(b); });
    }
    return Promise.resolve(bytes);
  }

  var SEE_GAPS = 'Not held for this date (see Gaps).';
  /* A4: before the first artificial satellite nothing could re-enter or pass over: "none", never "not held" */
  var ORBIT_START = '1957-10-04';
  var NO_ORBIT = 'None: no artificial object was in orbit before 4 October 1957.';
  var FAILED = 'Could not load (see Gaps).';
  var WX_SETS = ['tiles', 'marine'];
  var UNREADABLE = { unreadable: true };   /* a weather tile that loaded but could not be decompressed */
  function wxUnread() {
    return { status: 'unavailable', short: 'Could not be read (see Gaps).',
      note: 'A weather tile for this place could not be read; weather is not available here.' };
  }
  /* the weather from 1940 on is still arriving month by month; said where a month is not yet held, in snapshots built
     before the date by which every month is to be in place */
  var WX_ONGOING = 'Weather from 1940 on is still being added month by month; every month will be in place by the end of January 2027.';
  function wxOngoing(month, built) {
    return month >= '1940-01' && typeof built === 'string' && built < '2027-02-01';
  }
  function weatherModel(wx, wxSets, blobs, heldMonth, lat, lon, ms, date, held, built) {
    if (!wx) { return { status: 'none', short: SEE_GAPS, note: 'Daily weather by region is not yet available on this site.' }; }
    var month = date.slice(0, 7);
    if (!heldMonth) {
      var ongoing = wxOngoing(month, built);
      return { status: 'not_yet_held', short: SEE_GAPS, ongoing: ongoing, note: 'Daily weather for ' + month + ' is not yet held on this site; it is not zero, it is not loaded yet' +
        (held ? '. In this edition it is held for ' + held + (ongoing ? '.' : '; more months are added with each update.') : '.') +
        (ongoing ? ' ' + WX_ONGOING : '') };
    }
    if (blobs.some(function (b) { return b === UNREADABLE; })) {
      return wxUnread();
    }
    if (wxSets.length && blobs.some(function (b) { return !b; })) {
      return { status: 'unavailable', short: FAILED, note: 'A weather tile for this place could not be loaded; weather is not available here.' };
    }
    var values = {}, cell = null, sets = [];
    for (var i = 0; i < wxSets.length; i++) {
      var v;
      try { v = weatherAt(readTile(blobs[i]), lat, lon, ms); } catch (e) { return wxUnread(); }
      if (!v) { continue; }
      cell = v.cell; sets.push(wxSets[i].set);
      Object.keys(v.values).forEach(function (k) { values[k] = v.values[k]; });
    }
    if (!cell) {
      return { status: 'none', short: SEE_GAPS, note: 'No weather cell is held for this place (the grid keeps land and coast cells, and sea cells for waves, from 1940).' };
    }
    var any = Object.keys(values).some(function (k) { return values[k].value !== null; });
    if (!any) { return { status: 'none', short: SEE_GAPS, note: 'No weather value is held for this cell on ' + date + '.' }; }
    return { status: 'held', values: { cell: cell, values: values }, sets: sets, date: date };
  }

  /* ---- the dossier itself ---------------------------------------------------------------------------------------------- */
  function skyAround(Sky, ms, lat, lon) {
    return [-60, -30, 0, 30, 60].map(function (m) { return { minutes: m, sky: Sky.sky(ms + m * 60000, lat, lon) }; });
  }
  function bodyName(k) { return k.charAt(0).toUpperCase() + k.slice(1); }
  function kmText(km) { return group(Math.round(km)) + ' km'; }
  var POINT_WORDS = { pad: 'launch point', site: 'site position', 'ascent pad': 'where the rocket was released',
    'ascent site': 'where the rocket was released' };
  function launchPlace(e) {
    var name = e.siteInfo ? (e.siteInfo.name || e.siteInfo.short) : null;
    var s = (name ? name + ' (' + e.site + ')' : (e.site || 'site not given'));
    return s + (e.km === null ? ', position not given' : ', ' + kmText(e.km) + ' from the point to the ' + POINT_WORDS[e.point]);
  }
  function launchLine(e, dayOfMoment) {
    return e.id + ' ' + e.vehicle + (e.time ? ' at ' + e.time + ' UTC on ' + e.date : ' on ' + e.date + ', hour not given' +
      (dayOfMoment ? '' : ', so it may or may not lie within the 24 hours (time uncertain)')) + '; ' + launchPlace(e);
  }
  function windowText(h) {
    if (h.month) { return 'in ' + MONTH_NAMES[+h.key.slice(5, 7) - 1] + ' ' + h.key.slice(0, 4) + (h.uncertain ? ' or the month either side' : '') + ', day not given'; }
    if (h.precision === 'day' && !h.uncertain) { return 'on ' + h.key + ', time not given'; }
    if ((h.precision === 'second' || h.precision === 'minute') && !h.uncertain) { return 'at ' + h.utc + ' UTC on ' + h.key; }
    var a = h.window[0], b = h.window[1] - 1;
    return 'between ' + isoDate(a) + ' ' + hm(a) + ' and ' + isoDate(b) + ' ' + hm(b) + ' UTC (the catalogue gives it to the ' +
      (h.precision === 'day' ? 'day' : h.precision) + (h.uncertain ? ', marked uncertain' : '') + ')';
  }
  function reentryPlace(h) {
    return h.km !== null ? 'came down ' + kmText(h.km) + ' from the point' :
      (h.dest ? 'place given as ' + h.dest : 'place not given');
  }
  function reentryLine(g) {
    var h = g.items[0];
    if (g.parent) {
      return g.items.length + ' object' + (g.items.length === 1 ? '' : 's') + ' that came down attached to ' + g.parent + ' (' +
        g.items.map(function (x) { return x.name; }).join(', ') + ') ' + windowText(h) + '; ' + reentryPlace(h);
    }
    return h.name + ' (' + h.type + ', ' + h.statusText + ') ' + windowText(h) + '; ' + reentryPlace(h);
  }
  function fireballLine(f) {
    var t = f.utc ? f.utc + ' UTC' + (finite(f.error) ? ' (give or take ' + f.error + ' s)' : '') : (f.precision === 'night' ? 'the night starting that date' : 'time not given');
    return (f.src === 'spmn' ? (f.number || 'fireball') + ' on ' + f.printed + ' at ' + t +
      (finite(f.magnitude) ? ', absolute magnitude ' + signed(f.magnitude, 1) : '') + (f.area ? ', visible from ' + f.area : '') :
      (f.title || 'fireball') + ' (' + f.printed + ')') + (f.byNumber ? ' (its number names ' + f.other + ', it is listed under ' + f.printed + ')' : '');
  }

  function envelope(model, meta) {
    var items = [], sky = model.sky.now, low = [];
    var bodies = [['Moon', model.sky.around.map(function (a) { return { minutes: a.minutes, pos: a.sky.moon }; })]];
    PLANETS.forEach(function (p) {
      bodies.push([bodyName(p), model.sky.around.map(function (a) { return { minutes: a.minutes, pos: a.sky.planets[p] }; })]);
    });
    bodies.forEach(function (b) {
      var now = b[1][2].pos;
      if (b[0] !== 'Moon' && !(now.mag <= 1.0)) { return; }
      var lowAt = b[1].filter(function (x) { return x.pos.alt_apparent >= 0 && x.pos.alt_apparent <= 20; });
      lowAt.sort(function (x, y) { return Math.abs(x.minutes) - Math.abs(y.minutes); });
      if (lowAt.length) { low.push({ name: b[0], at: lowAt[0] }); }
    });
    var dark = sky.sun.alt_apparent < -6 ? 'the Sun was ' + Math.round(-sky.sun.alt_apparent) + ' degrees below the horizon'
      : (sky.sun.alt_apparent < -0.833 ? 'in civil twilight' : 'in daylight');
    items.push({
      item: 'A bright planet or the Moon low in the sky (0 to 20 degrees up within an hour of the moment)',
      status: low.length ? 'present' : 'not found',
      value: low.length ? low.map(function (l) {
        var x = l.at.pos, when = l.at.minutes === 0 ? 'at the moment' :
          (Math.abs(l.at.minutes) + ' minutes ' + (l.at.minutes < 0 ? 'before' : 'after') + ' the moment');
        return l.name + ', magnitude ' + signed(x.mag, 1) + ', ' + signed(x.alt_apparent, 1) +
          ' degrees up at azimuth ' + Math.round(x.az) + ' (' + compass(x.az) + ') ' + when;
      }).join('; ') + '; ' + dark : 'no planet of magnitude 1 or brighter and not the Moon; ' + dark,
      source: { text: 'computed on this page (Meeus methods)' }
    });
    function notHeld(layer) { return layer.status === 'unavailable' ? 'failed' : 'no data'; }
    var L = model.events.launches;
    if (L.status === 'held') {
      /* a launch with no hour on the day before may lie inside the 24 hours or outside them: it is kept, flagged as time
         uncertain, never dropped; the launches are given nearest first, those within 1,000 km apart */
      var near = [], hourless = [];
      L.day.concat(L.before).forEach(function (e) {
        if (e.hours === null) { (e.date === isoDate(model.ms) ? near : hourless).push(e); }
        else if (e.hours >= 0 && e.hours <= 24) { near.push(e); }
      });
      function byKm(a, b) { return (a.km === null ? Infinity : a.km) - (b.km === null ? Infinity : b.km); }
      near.sort(byKm); hourless.sort(byKm);
      var close = near.filter(function (e) { return e.km !== null && e.km <= NEAR_KM; }), far = near.filter(function (e) { return close.indexOf(e) < 0; });
      var shown = [];
      if (close.length) { shown.push('within 1,000 km: ' + close.map(function (e) { return launchLine(e, true); }).join('; ')); }
      if (far.length) { shown.push((close.length ? 'elsewhere: ' : 'none within 1,000 km; elsewhere: ') + far.map(function (e) { return launchLine(e, true); }).join('; ')); }
      /* launches known only to the month, withheld ones (of the two days or the month: their times are not shown, so they
         count as neither present nor absent), or a day before the held dates: the day is not fully known, so absence is
         never claimed */
      var unsure = hourless.map(function (e) { return launchLine(e, false); });
      if (L.withheld) { unsure.push(L.withheld + ' launch record' + (L.withheld > 1 ? 's' : '') + ' of these two days withheld here, time not shown (see the source)'); }
      if (L.month.length) { unsure.push(L.month.length + ' launch' + (L.month.length > 1 ? 'es' : '') + ' in this month, day not known'); }
      if (L.withheldMonth) { unsure.push(L.withheldMonth + ' launch record' + (L.withheldMonth > 1 ? 's' : '') + ' of this month withheld here, day not known (see the source)'); }
      if (L.beforeUnknown) { unsure.push('launch dates before ' + meta.launch.dates[0] + ' are not held, so the day before is not covered'); }
      items.push({ item: 'A launch in the 24 hours before the moment (or that UTC day when the hour is not given; one the day before with no hour is flagged as time uncertain)',
        status: shown.length ? 'present' : (unsure.length ? 'uncertain' : 'not found'),
        value: shown.concat(unsure).length ? shown.concat(unsure).join('; ') +
          (unsure.length && !shown.length ? '; launch dates for this period are not fully known' : '')
          : 'no launch listed for these days in the loaded list',
        source: { row: meta.launch.source } });
    } else {
      items.push({ item: 'A launch that day', status: notHeld(L), value: L.short, source: { row: meta.launch.source } });
    }
    var R = model.events.reentries;
    var rItem = 'A re-entry or landing of a catalogued object that day or the day before (the catalogue\'s decay times; whether anything was visible from the point is not known)';
    if (R.status === 'held') {
      var exact = R.groups.filter(function (g) { return !g.items[0].month; }), vague = R.groups.filter(function (g) { return g.items[0].month; });
      var vals = exact.map(reentryLine);
      if (vague.length) { vals.push(vague.length + ' dated only to the month: ' + vague.map(reentryLine).join('; ')); }
      if (R.withheld) { vals.push(R.withheld + ' catalogue entr' + (R.withheld > 1 ? 'ies' : 'y') + ' of these two days withheld here (see the source)'); }
      if (R.withheldNear) { vals.push(R.withheldNear + ' catalogue entr' + (R.withheldNear > 1 ? 'ies' : 'y') + ' of a neighbouring day or month withheld here, which may fall within these days (see the source)'); }
      items.push({ item: rItem, status: exact.length ? 'present' : (vague.length || R.withheld || R.withheldNear ? 'uncertain' : 'not found'),
        value: vals.length ? vals.join('; ') : 'no re-entry or landing listed for these two days in the catalogue held',
        source: { row: meta.reentry.source } });
    } else {
      items.push({ item: rItem, status: R.status === 'before' ? 'none' : notHeld(R), value: R.short, source: { row: meta.reentry.source } });
    }
    var F = model.events.fireballs;
    var fItem = 'A fireball listed by a regional network that night (Spain and central Europe only)';
    if (F.status === 'held') {
      items.push({ item: fItem, status: F.list.length ? 'present' : 'not found',
        value: F.list.length ? F.list.map(fireballLine).join('; ') :
          'none listed for these two days by the ' + F.covering.join(' or the ') + '; a day with none listed is not evidence that none fell',
        source: { row: F.covering[0] === 'Spanish network' ? meta.fireball.source : meta.fireball_en.source } });
    } else {
      items.push({ item: fItem, status: notHeld(F), value: F.short, source: null });
    }
    var K = model.events.kp;
    items.push({ item: 'The geomagnetic index Kp within 6 hours of the moment (for an aurora)',
      status: K.status === 'held' ? 'present' : notHeld(K),
      value: K.status === 'held' ? 'Kp reached ' + kpText(K.max) + ' within 6 hours of the moment (the scale runs from 0 to 9)' +
        (K.prelim ? '; preliminary values, not yet definitive' : '') + '. ' +
        'How far toward the equator an aurora reached depends on the geomagnetic latitude of the place, which this site does not compute.'
        : K.short,
      source: { row: meta.kp.source } });
    var W = model.weather;
    if (W.status === 'held') {
      var cl = W.values.values.cloud ? W.values.values.cloud.value : null;
      var pr = W.values.values.precip ? W.values.values.precip.value : null;
      var hs = W.values.values.wave_hs ? W.values.values.wave_hs.value : null;
      var bits = [];
      if (cl !== null) { bits.push('cloud cover ' + Math.round(cl) + ' percent'); }
      if (pr !== null) { bits.push('precipitation ' + pr.toFixed(1) + ' mm'); }
      if (hs !== null) { bits.push('wave height ' + hs.toFixed(1) + ' m'); }
      items.push({ item: 'The weather that day (context only; a regional daily average, not the local weather at the point or hour)',
        status: bits.length ? 'present' : 'no data',
        value: bits.length ? bits.join(', ') + ': UTC daily values for the 2 degree cell centred on ' + signed(W.values.cell[0], 0) + ', ' +
          signed(W.values.cell[1], 0) : 'no cloud, precipitation or wave value for the day', source: { row: meta.weather.source } });
    } else {
      items.push({ item: 'The weather that day', status: notHeld(W), value: W.short, source: { row: meta.weather.source } });
    }
    items.push(model.date < ORBIT_START ? { item: 'A satellite pass', status: 'none', value: NO_ORBIT, source: null }
      : { item: 'A satellite pass', status: 'no data', value: SEE_GAPS, source: null });
    return items;
  }

  /* the held stations not listed (only federally run ones are), said as a count first; the reason in one line after it */
  var UNLISTED_WHY = 'Their records come from archives whose terms are not known, so they are linked, not listed; only ' +
    'stations run by US federal agencies are listed.';
  function decadeText(y) { return finite(y) ? (y < 0 ? yearText(y) + ' decade' : 'the ' + Math.floor(y / 10) * 10 + 's') : 'that decade'; }
  function unlistedLine(unl, watch, year) {
    var nets = watch.filter(function (n) { return n.unlisted; }).map(function (n) { return n.net.title + ' ' + n.unlisted; });
    return unl + ' more held station' + (unl === 1 ? '' : 's') + ' (' + nets.join(', ') + '), with years in the source reaching into ' +
      decadeText(year) + ', in the 1 degree squares reaching within the radius, ' + (unl === 1 ? 'is' : 'are') +
      ' held as link only, years not stated here. ' + UNLISTED_WHY;
  }

  /* a network whose list is not on this page is named in Gaps only where it could reach the point: its row
     states no place, or a place the point lies in (its country, the country's region or continent, its hemisphere, the
     world), and its stated years do not begin after the year or end before it. Without the place lookup every one is
     named, since none can be ruled out. */
  function networkReaches(l, model, meta) {
    var y = model.year, yrs = Array.isArray(l.years) ? l.years : [null, null];
    if (finite(yrs[0]) && yrs[0] > y) { return false; }
    if (finite(yrs[1]) && yrs[1] < y) { return false; }
    var places = Array.isArray(l.places) ? l.places : [];
    if (!places.length || model.place.unavailable || !model.place.countries.length) { return true; }
    /* the names this page can place: a country (its two letters; a part of a country counts as its country), a region or continent
       of the country list, a hemisphere, the world; any other name (a sea, an ocean, a named area) is not known to lie
       away from the point, so the network is named */
    var known = ['global', 'world', 'Northern Hemisphere', 'Southern Hemisphere'];
    Object.keys(meta.countries || {}).forEach(function (c) {
      var info = meta.countries[c];
      if (info && info.region && known.indexOf(info.region) < 0) { known.push(info.region); }
      if (info && info.continent && known.indexOf(info.continent) < 0) { known.push(info.continent); }
    });
    var at = ['global', 'world', model.lat >= 0 ? 'Northern Hemisphere' : 'Southern Hemisphere'];
    if (model.place.continent) { at.push(model.place.continent); }
    model.place.countries.forEach(function (c) {
      at.push(c);
      var info = (meta.countries || {})[c];
      if (info && info.region) { at.push(info.region); }
      if (info && info.continent) { at.push(info.continent); }
    });
    return places.some(function (pl) {
      var s = String(pl), code = /^[A-Z]{2}(?:-[A-Z0-9]{1,3})?$/.exec(s) ? s.slice(0, 2) : null;
      if (code) { return at.indexOf(code) >= 0; }
      return known.indexOf(s) < 0 || at.indexOf(s) >= 0;
    });
  }
  /* every layer not held, or not loaded, is stated here once in full; the sections point here */
  function gaps(model, meta) {
    var g = [];
    var y = model.year;
    if (model.place.unavailable) {
      g.push('The place lookup could not be loaded, so the country of the point is not known and country and regional sources are missing; the source list is not complete.');
    } else if (model.place.countries.length === 0) {
      g.push('No airfield lies within about 3 degrees of the point, so no country was found; only world-wide and regional sources are listed.');
    }
    var kinds = ['launches', 'reentries', 'fireballs', 'kp'];
    kinds.forEach(function (k) { var st = model.events[k].status; if (['held', 'before'].indexOf(st) < 0) { g.push(model.events[k].note); } });
    if (model.weather.status !== 'held') { g.push(model.weather.note); }
    var op = 0, und = 0, unl = 0;
    model.watch.forEach(function (n) { op += n.operating.length; und += n.undated.length; unl += n.unlisted; });
    if (model.missing.tiles) {
      g.push(model.missing.tiles + ' station files could not be loaded, so the station list is not available in full.');
    } else if (op === 0) {
      g.push('No listed station within ' + model.radius + ' km has stated years covering ' + yearText(y) + '.' +
        (unl ? ' ' + unlistedLine(unl, model.watch, y) : ''));
    } else if (unl) { g.push(unlistedLine(unl, model.watch, y)); }
    if (model.missing.airfields) {
      g.push(model.missing.airfields + ' airfield files could not be loaded, so the airfield list is not available in full.');
    }
    if (model.withheldStations) {
      g.push(model.withheldStations === 1 ? 'One additional station entry in this area is unavailable.' : model.withheldStations + ' additional station entries in this area are unavailable.');
    }
    if (model.airfields && model.airfields.within.length) {
      g.push('The airfield list is of today: whether its ' + model.airfields.within.length + ' airfields within ' + model.radius +
        ' km existed in ' + yearText(y) + ' is not known, and an airfield closed before the list began may be missing.');
    }
    model.watch.forEach(function (n) {
      if (n.notYet) {
        var st = n.net.start;
        g.push(n.net.title + ': ' + n.notYet + ' station' + (n.notYet === 1 ? '' : 's') + ' within ' + model.radius +
          ' km not listed for ' + yearText(y) + ', since the stated years of ' + (st.title === n.net.title ? 'the network' : st.title) +
          ' begin in ' + yearText(st.year) + '.');
      }
      if (!n.net.dated && n.undated.length) {
        g.push(n.net.title + ': its list gives no operating years, so whether its ' + n.undated.length +
          ' entries within ' + model.radius + ' km existed in ' + yearText(y) + ' is not known.');
      }
    });
    var why = {};
    (meta.linked_only || []).filter(function (l) { return networkReaches(l, model, meta); }).forEach(function (l) {
      (why[l.reason] = why[l.reason] || []).push(l.title);
    });
    Object.keys(why).sort().forEach(function (r) {
      g.push('Stations not on this page (' + r + '): ' + why[r].join('; ') + '.');
    });
    if (model.missing.regions) {
      g.push(model.missing.regions + ' registry region files could not be loaded, so the source list is not available in full.');
    } else if (model.place.unavailable) {
      g.push('Whether a registry source covers ' + yearText(y) + ' for this region is not known without the place lookup.');
    } else if (model.sources.counts.covers + model.sources.counts.namedCovers === 0) { g.push('No registry source with stated years covers ' + yearText(y) + ' for this region.'); }
    if (meta.rows_without_place) {
      g.push(meta.rows_without_place + ' registry rows state no place and ' + meta.unplaced_rows +
        ' name only places this page cannot put on the map (seas, cities and historical regions), so they are listed for no ' +
        'point; find them by searching the registry.');
    }
    if (y < 1875 || y > 2100) { g.push('The sky computation is checked only for 1952, 1980 and 1997; for ' + yearText(y) + ' it is less certain.'); }
    g.push(model.date < ORBIT_START ? 'Meteor showers are not yet held.' : 'Satellite passes and meteor showers are not yet held.');
    return g;
  }

  /* io: { json(path) -> Promise of an object or null, bin(path) -> Promise of a Uint8Array or null, sky: the sky module } */
  function dossier(state, io) {
    var lat = state.lat, lon = state.lon, km = state.radius || 100;
    if (!finite(lat) || !finite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) { return Promise.reject(new Error('place')); }
    var ms = parseMoment(state.time);
    if (ms === null) { return Promise.reject(new Error('time')); }
    var date = isoDate(ms), year = new Date(ms).getUTCFullYear();
    var model = { ms: ms, time: isoMinute(ms), date: date, year: year, lat: lat, lon: lon, radius: km };
    var meta, grid;
    return Promise.all([io.json('meta.json'), io.json('grid.json')]).then(function (r) {
      meta = r[0]; grid = r[1];
      if (!meta) { throw new Error('meta'); }
      model.meta = meta;
      var now = io.sky.sky(ms, lat, lon);
      model.sky = { now: now, around: skyAround(io.sky, ms, lat, lon) };
      model.place = grid ? placeOf(lat, lon, grid) : { countries: [], continent: null, ring: null, unavailable: true };
      model.keys = regionKeys(lat, lon, model.place, meta);
      var tiles = tilesFor(lat, lon, km).filter(function (t) { return meta.station_tiles.indexOf(t) >= 0; });
      var ap = meta.airports || { tiles: [] };
      var apTiles = tilesFor(lat, lon, km).filter(function (t) { return (ap.tiles || []).indexOf(t) >= 0; });
      /* the years whose files hold this moment's days and months: two days before to one after, and the months either
         side (the catalogue's uncertain dates reach that far) */
      var years = {};
      [ms - 2 * DAY_MS, ms - DAY_MS, ms, ms + DAY_MS].forEach(function (t) { years[isoDate(t).slice(0, 4)] = true; });
      var mm = isoDate(ms - DAY_MS).slice(0, 7);
      [monthAdd(mm, -1), monthAdd(date.slice(0, 7), 1)].forEach(function (x) { years[x.slice(0, 4)] = true; });
      var ys = Object.keys(years).sort();
      function yearDocs(kind, list, only) {
        var want = ys.filter(function (y) { return !only || only.indexOf(y) >= 0; });
        return Promise.all(want.map(function (y) {
          return (list || []).indexOf(+y) >= 0 ? io.json(kind + '/' + y + '.json') : Promise.resolve(null);
        })).then(function (docs) { var o = {}; want.forEach(function (y, i) { o[y] = docs[i]; }); return o; });
      }
      var dayYears = {};
      [ms - DAY_MS, ms, ms + DAY_MS].forEach(function (t) { dayYears[isoDate(t).slice(0, 4)] = true; });
      dayYears = Object.keys(dayYears);
      /* the fireball year files the two networks share: their own list of years (an older edition gave each network's) */
      var fireballYears = (meta.fireball_files || {}).years ||
        ((meta.fireball || {}).years || []).concat((meta.fireball_en || {}).years || []);
      /* the weather: the land and coast tile and the sea tile of the cell's 10 degree square and decade, each loaded only
         when the month is held for that set (a month not yet held is never read as zero) */
      var wx = meta.weather && meta.weather.product, wxSets = [], wxHeldMonth = false;
      if (wx) {
        var c = weatherCell(lat, lon, wx.grid_deg), t0 = tileName(Math.floor(c[0] / 10) * 10, Math.floor(c[1] / 10) * 10);
        var dec = String(Math.floor(year / 10) * 10);
        WX_SETS.forEach(function (s) {
          var st = wx.sets[s];
          if (!st || (st.months_complete || []).indexOf(date.slice(0, 7)) < 0) { return; }
          wxHeldMonth = true;
          if (own(st.tiles, dec) && st.tiles[dec].indexOf(t0) >= 0) { wxSets.push({ set: s, path: 'wx/' + s + '/' + dec + '/' + t0 + '.bin.gz' }); }
        });
      }
      return Promise.all([
        Promise.all(model.keys.map(function (k) { return io.json('reg/' + meta.regions[k].file); })),
        Promise.all(tiles.map(function (t) { return io.json('st/' + t + '.json'); })),
        yearDocs('launch', meta.launch.years, dayYears), yearDocs('reentry', meta.reentry.years),
        yearDocs('kp', meta.kp.years, dayYears),
        /* a tile that did not load is null, one that loaded but could not be decompressed is UNREADABLE: either way the
           weather alone is not available, and every other layer is still drawn */
        Promise.all(wxSets.map(function (w) {
          return Promise.resolve().then(function () { return io.bin(w.path); }).then(function (b) {
            if (!b) { return null; }
            return Promise.resolve().then(function () { return gunzip(b, io); }).then(function (u) { return u || UNREADABLE; },
              function () { return UNREADABLE; });
          }).catch(function () { return null; });
        })),
        meta.launch.years && meta.launch.years.length ? io.json('launch/sites.json') : Promise.resolve({}),
        yearDocs('fireball', fireballYears, dayYears),
        Promise.all(apTiles.map(function (t) { return io.json('ap/' + t + '.json'); }))
      ]).then(function (p) {
        /* a list counts as checked only when its file loaded; a file that did not load is data not available, never zero */
        model.missing = { regions: p[0].filter(function (d) { return !d; }).length,
          tiles: p[1].filter(function (d) { return !d; }).length, airfields: p[8].filter(function (d) { return !d; }).length };
        model.study = studyAt(meta, lat, lon, model.time);
        model.sources = sourcesFor(year, p[0], meta, date, lat, lon, model.place.regions || [], model.study ? model.study.accounts : null);
        model.watch = stationsNear(lat, lon, km, year, p[1], meta);
        model.withheldStations = p[1].reduce(function (a, d) { return a + (d && finite(d.withheld) ? d.withheld : 0); }, 0);
        model.airfields = ap.source ? airfieldsNear(lat, lon, km, p[8]) : null;
        var yd = isoDate(ms - DAY_MS);
        function covered(dates) { return dates && dates[0] && dates[0] <= date && date <= dates[1]; }
        function loaded(docs, list, need) {
          return need.every(function (y) { return (list || []).indexOf(+y) < 0 || !!docs[y]; });
        }
        function span(d) { return d && d[0] ? d[0] + ' to ' + d[1] : 'no date'; }
        /* the years of a layer's span whose files are missing from this edition: their records are not held, never
           read as a year with nothing listed */
        function notHeldYears(layer, need) {
          var nh = (layer && layer.not_held) || [];
          return need.filter(function (y, i) { return nh.indexOf(+y) >= 0 && need.indexOf(y) === i; }).sort();
        }
        function yearsText(ys) { return ys.length > 1 ? ys.slice(0, -1).join(', ') + ' and ' + ys[ys.length - 1] : ys[0]; }
        var ld = meta.launch.dates, lnh = notHeldYears(meta.launch, [date.slice(0, 4), yd.slice(0, 4)]);
        model.events = {};
        if (!covered(ld)) {
          model.events.launches = { status: 'none', day: [], before: [], month: [], short: SEE_GAPS,
            note: 'Launches are held from ' + span(ld) + ' (GCAT); not available for this date.' };
        } else if (lnh.length) {
          model.events.launches = { status: 'none', notHeld: lnh, day: [], before: [], month: [], short: SEE_GAPS,
            note: 'The launch records of ' + yearsText(lnh) + ' are not held in this edition, so launches for this date are not known.' };
        } else if (!loaded(p[2], meta.launch.years, [date.slice(0, 4), yd.slice(0, 4)]) || !p[6]) {
          model.events.launches = { status: 'unavailable', day: [], before: [], month: [], short: FAILED,
            note: 'The launch list for this date could not be loaded; launches are not available here.' };
        } else {
          var L = launchesNear(ms, p[2], lat, lon, p[6]); L.status = 'held';
          var wd = p[2][date.slice(0, 4)].w || {}, wb = (p[2][yd.slice(0, 4)] || {}).w || {};
          if (yd < ld[0]) { L.before = []; L.beforeUnknown = true; }
          L.withheld = (wd[date] || 0) + (wb[yd] || 0);
          L.withheldMonth = wd[date.slice(0, 7)] || 0;
          model.events.launches = L;
        }
        var rdates = meta.reentry.dates;
        var rneed = Object.keys(p[3]), rnh = notHeldYears(meta.reentry, rneed);
        if (date < ORBIT_START) {
          model.events.reentries = { status: 'before', short: NO_ORBIT, note: null };
        } else if (!meta.reentry.source || !covered(rdates)) {
          model.events.reentries = { status: 'none', short: SEE_GAPS, note: 'Re-entries and landings are held from ' + span(rdates) +
            ' (GCAT); not available for this date.' };
        } else if (rnh.length) {
          model.events.reentries = { status: 'none', notHeld: rnh, short: SEE_GAPS, note: 'The re-entry and landing records of ' +
            yearsText(rnh) + ' are not held in this edition, so re-entries and landings for this date are not known.' };
        } else if (!loaded(p[3], meta.reentry.years, rneed)) {
          model.events.reentries = { status: 'unavailable', short: FAILED, note: 'The re-entry list for this date could not be loaded; re-entries are not available here.' };
        } else {
          var RR = reentriesNear(ms, p[3], lat, lon, meta.reentry.status_meaning);
          RR.status = 'held';
          /* withheld entries count as neither present nor absent: those of the two days, and those of the neighbouring
             days and the months the lookup reads (their windows may reach these days), each counted */
          var wOf = function (k) { var doc = p[3][k.slice(0, 4)]; return doc && doc.w && finite(doc.w[k]) ? doc.w[k] : 0; };
          RR.withheld = wOf(yd) + wOf(date);
          var near = [isoDate(ms - 2 * DAY_MS), isoDate(ms + DAY_MS)], mos = {};
          [-1, 0, 1].forEach(function (k) { mos[monthAdd(yd.slice(0, 7), k)] = true; mos[monthAdd(date.slice(0, 7), k)] = true; });
          RR.withheldNear = near.concat(Object.keys(mos)).reduce(function (a, k) { return a + wOf(k); }, 0);
          model.events.reentries = RR;
        }
        /* fireballs: only the regional lists held, each for its own span and region */
        var fbs = [['spmn', meta.fireball, 'Spanish network'], ['en', meta.fireball_en, 'European Fireball Network']].filter(function (x) {
          return x[1] && x[1].source;
        });
        /* a list covers the moment when either of its two UTC days lies in the list's span */
        var covering = fbs.filter(function (x) {
          var dd = x[1].dates;
          return dd && dd[0] && dd[0] <= date && yd <= dd[1] && inArea(x[0], lat, lon);
        });
        if (!fbs.length) {
          model.events.fireballs = { status: 'none', list: [], short: SEE_GAPS, note: 'Fireball lists are not held in this edition.' };
        } else if (!covering.length) {
          model.events.fireballs = { status: 'none', list: fireballsNear(ms, p[7]), short: SEE_GAPS,
            note: 'Fireballs: the lists held cover ' + fbs.map(function (x) { return 'the ' + x[2] + ' (' + (x[0] === 'spmn' ? 'Spain and the lands and seas around it' : 'central Europe') + ', ' + span(x[1].dates) + ')'; }).join(' and ') +
            '; this point or date lies outside them, so whether a fireball was recorded here is not known.' };
        } else if (covering.some(function (x) { return notHeldYears(x[1], [date.slice(0, 4), yd.slice(0, 4)]).length; })) {
          var fnh = notHeldYears(meta.fireball_files || covering[0][1], [date.slice(0, 4), yd.slice(0, 4)]);
          model.events.fireballs = { status: 'none', notHeld: fnh, list: [], short: SEE_GAPS, note: 'The fireball list records of ' +
            yearsText(fnh) + ' are not held in this edition, so fireballs for this date are not known.' };
        } else if (!loaded(p[7], fireballYears, [date.slice(0, 4), yd.slice(0, 4)])) {
          model.events.fireballs = { status: 'unavailable', list: [], short: FAILED, note: 'The fireball list for this date could not be loaded; fireballs are not available here.' };
        } else {
          var keep = covering.map(function (x) { return x[0]; });
          model.events.fireballs = { status: 'held', list: fireballsNear(ms, p[7]).filter(function (f) { return keep.indexOf(f.src) >= 0; }),
            covering: covering.map(function (x) { return x[2]; }) };
        }
        var kpFailed = dayYears.some(function (y) { return (meta.kp.years || []).indexOf(+y) >= 0 && !p[4][y]; });
        var kp = kpNear(ms, p[4]).filter(function (k) { return Math.abs(k.start + 5400000 - ms) <= 6 * 3600000 + 5400000; });
        if (kp.length) {
          var mx = Math.max.apply(null, kp.map(function (k) { return k.value; }));
          var kd = p[4][date.slice(0, 4)];
          var dayVals = kd && kd.kp && own(kd.kp, date) ? kd.kp[date] : null;
          model.events.kp = { status: 'held', near: kp, max: mx, day: dayVals, ap: kd && kd.ap && own(kd.ap, date) ? kd.ap[date] : null,
            prelim: kp.some(function (k) { return k.prelim; }) };
        } else if (kpFailed) {
          model.events.kp = { status: 'unavailable', short: FAILED, note: 'The geomagnetic index file for this date could not be loaded; Kp is not available here.' };
        } else {
          model.events.kp = { status: 'none', short: SEE_GAPS, note: 'The geomagnetic index Kp is not held for ' + date +
            (meta.kp.held ? '; it is held from ' + meta.kp.held : '') + '.' };
        }
        model.weather = weatherModel(wx, wxSets, p[5], wxHeldMonth, lat, lon, ms, date, meta.weather && meta.weather.held, meta.built);
        model.envelope = envelope(model, meta);
        model.gaps = gaps(model, meta);
        /* no airfield within the radius: the nearest ones of the wider block, so the page can say how far the nearest is */
        if (!model.airfields || model.airfields.within.length || model.missing.airfields) { return model; }
        var wide = tilesFor(lat, lon, NEAR_KM).filter(function (t) { return (ap.tiles || []).indexOf(t) >= 0 && apTiles.indexOf(t) < 0; });
        return Promise.all(wide.map(function (t) { return io.json('ap/' + t + '.json'); })).then(function (more) {
          model.airfields.nearest = nearestAirfields(lat, lon, p[8].concat(more), 5);
          return model;
        });
      });
    });
  }

  var api = { fill: fill, linkValues: linkValues, parseMoment: parseMoment, isoDate: isoDate, yearText: yearText,
    spanText: spanText, licenceText: licenceText, unlistedLine: unlistedLine, networkReaches: networkReaches, distanceKm: distanceKm, tilesFor: tilesFor, tileName: tileName, placeOf: placeOf,
    regionKeys: regionKeys, sourcesFor: sourcesFor, studyAt: studyAt, topicRank: topicRank, kpText: kpText, weatherModel: weatherModel, WX_ONGOING: WX_ONGOING, stationsNear: stationsNear, airfieldsNear: airfieldsNear,
    vagueWindow: vagueWindow, reentriesNear: reentriesNear, fireballsNear: fireballsNear, airfieldUrl: airfieldUrl,
    fireballUrl: fireballUrl, solarText: solarText, signed: signed, group: group, precisionOf: precisionOf,
    readTile: readTile, weatherAt: weatherAt, weatherCell: weatherCell, compass: compass, dossier: dossier };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.MagDossier = api;

  /* ---- the page ---------------------------------------------------------------------------------------------------------- */
  var app = typeof document !== 'undefined' ? document.getElementById('dossier-app') : null;
  if (!app || !root.fetch || !root.MagSky) { return; }
  /* the edition's own directory, as the page names it; any other value falls back to nothing loadable */
  var SRC = app.getAttribute('data-src') || '';
  var DATA = /^data\/snap\/[0-9a-f]{16}\/dossier\/[0-9a-f]{16}\/$/.test(SRC) ? SRC : null;
  var cache = {};
  var PAGE = 50;        /* rows a page of a long list holds */
  function groupMost() {   /* rows shown at first in one group: fewer on a phone */
    return root.matchMedia && root.matchMedia('(max-width: 600px)').matches ? 10 : 20;
  }
  var FETCH_OPTS = { credentials: 'omit', redirect: 'error' };
  var SAFE_PATH = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:json|bin\.gz)$/;
  var gone = false;     /* a file of this edition is no longer on the site: a newer edition replaced it */
  function get(p) {
    if (!DATA || !SAFE_PATH.test(p)) { return Promise.resolve(null); }
    return root.fetch(DATA + p, FETCH_OPTS).then(function (r) {
      if (r.status === 404) { gone = true; }
      return r.ok ? r : null;
    });
  }
  var io = {
    sky: root.MagSky,
    /* only files under this edition's directory, sent without credentials, never followed through a redirect; a file
       that failed is not kept, so the next request tries it again */
    json: function (p) {
      if (!own(cache, p)) {
        cache[p] = get(p).then(function (r) { return r ? r.json() : null; }).then(function (v) {
          if (v === null) { delete cache[p]; }
          return v;
        }, function () { delete cache[p]; return null; });
      }
      return cache[p];
    },
    bin: function (p) {
      return get(p).then(function (r) {
        return r ? r.arrayBuffer().then(function (b) { return new Uint8Array(b); }) : null;
      }).catch(function () { return null; });
    }
  };
  function $(id) { return document.getElementById(id); }
  var els = { place: $('d-place'), lat: $('d-lat'), lon: $('d-lon'), date: $('d-date'), time: $('d-time'), radius: $('d-radius'),
    go: $('d-go'), form: $('d-form'), map: $('d-map'), mark: $('d-mark'), status: $('d-status'), out: $('d-out'), sky: $('d-sky'),
    events: $('d-events'), weather: $('d-weather'), watch: $('d-watch'), sources: $('d-sources'), envelope: $('d-envelope'),
    gaps: $('d-gaps'), summary: $('d-summary'), summaryWhat: $('d-summary-what'), summaryList: $('d-summary-list') };
  var BASE_TITLE = document.title || 'A place and a moment';

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) { n.className = cls; }
    if (text !== undefined && text !== null) { n.textContent = String(text); }
    return n;
  }
  function add(parent, child) { parent.appendChild(child); return child; }
  function link(href, text) {
    var a = el('a', null, text);
    var h = String(href || '');
    if (safeUrl(h)) { a.href = h; a.rel = 'noopener noreferrer'; }
    else if (/^registry\.html#row-[0-9a-f]{16}$/.test(h) || /^case-[a-z0-9-]+\.html$/.test(h)) { a.href = h; }
    else { return el('span', null, text); }
    return a;
  }
  function rowLink(id, text) { return link('registry.html#row-' + id, text); }
  function clear(n) { while (n.firstChild) { n.removeChild(n.firstChild); } }
  function fmtN(n) { return group(Math.round(Number(n))); }
  function text(parent, t) { parent.appendChild(document.createTextNode(t)); }
  function sourceLine(parent, row, extra) {
    var p = add(parent, el('p', 'd-src'));
    text(p, 'Source: ');
    if (row) {
      p.appendChild(rowLink(row.id, row.title));
      text(p, '; licence ' + licenceText(row.licence_verdict, row.licence_label) + '.');
    } else {
      text(p, 'not held.');
    }
    if (extra) { text(p, ' ' + extra); }
    return p;
  }
  /* a table's scroll box is a named region a keyboard can reach, as on the plates built with the site; numeric columns
     (their indexes in num) are set right and in figures of one width */
  function table(parent, head, rows, caption, name, num) {
    num = num || [];
    var wrap = add(parent, el('div', 'table-wrap'));
    wrap.setAttribute('role', 'region');
    wrap.setAttribute('aria-label', caption || name || head.join(', '));
    wrap.setAttribute('tabindex', '0');
    var t = add(wrap, el('table', 'd-table'));
    if (caption) { add(t, el('caption', null, caption)); }
    var tr = add(add(t, el('thead')), el('tr'));
    head.forEach(function (h, i) { var th = add(tr, el('th', num.indexOf(i) >= 0 ? 'num' : null, h)); th.scope = 'col'; });
    var tb = add(t, el('tbody'));
    rows.forEach(function (r) {
      var row = add(tb, el('tr'));
      r.forEach(function (c, i) {
        var td = add(row, el('td', num.indexOf(i) >= 0 ? 'num' : null));
        if (c && c.nodeType) { td.appendChild(c); } else { td.textContent = c === null || c === undefined ? '' : String(c); }
      });
    });
    return t;
  }
  function more(parent, summary, open) {
    var d = add(parent, el('details', 'd-more'));
    add(d, el('summary', null, summary));
    if (open) { d.open = true; }
    return d;
  }
  /* a fold whose contents are built the first time it is opened, so a long dossier stays quick to draw */
  function lazyFold(parent, summary, build) {
    var d = more(parent, summary);
    var built = false;
    d.addEventListener('toggle', function () {
      if (d.open && !built) { built = true; build(d); }
    });
    return d;
  }
  /* a long list: its first rows, then on request pages of 50 with Previous and Next; the new page's heading takes the
     focus, so a keyboard or screen reader lands on what changed */
  function paged(parent, items, render, noun) {
    var box = add(parent, el('div', 'd-paged'));
    var first = groupMost();
    if (items.length <= first + 5) { render(box, items); return box; }
    render(box, items.slice(0, first));
    var wrap = add(box, el('p', 'more-wrap'));
    var btn = add(wrap, el('button', null, 'Show the other ' + fmtN(items.length - first) + ' ' + noun));
    btn.type = 'button';
    btn.addEventListener('click', function () { show(0); });
    function show(k) {
      clear(box);
      var n = Math.ceil(items.length / PAGE), lo = k * PAGE, hi = Math.min(items.length, lo + PAGE);
      var head = add(box, el('p', 'd-page-head', 'Page ' + (k + 1) + ' of ' + n + ': ' + noun + ' ' + fmtN(lo + 1) + ' to ' +
        fmtN(hi) + ' of ' + fmtN(items.length)));
      head.setAttribute('tabindex', '-1');
      render(box, items.slice(lo, hi));
      var nav = add(box, el('div', 'd-pager'));
      if (k > 0) { pageButton(nav, 'Previous page', function () { show(k - 1); }); }
      if (k < n - 1) { pageButton(nav, 'Next page', function () { show(k + 1); }); }
      if (typeof head.focus === 'function') { head.focus(); }
    }
    return box;
  }
  function pageButton(parent, label, fn) {
    var b = add(parent, el('button', null, label));
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  }
  function deg(x, d) { return finite(x) ? x.toFixed(d === undefined ? 1 : d) : ''; }
  function placeText(lat, lon) {
    return deg(Math.abs(lat), 4) + (lat < 0 ? ' S, ' : ' N, ') + deg(Math.abs(lon), 4) + (lon < 0 ? ' W' : ' E');
  }
  function heading(parent, tag, id, t) {
    var h = add(parent, el(tag, null, t));
    if (id) { h.id = id; h.setAttribute('tabindex', '-1'); }
    return h;
  }

  var SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs, t) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs).forEach(function (k) { n.setAttribute(k, String(attrs[k])); });
    if (t) { n.textContent = t; }
    return n;
  }
  /* the sky disc: zenith at the centre, horizon at the rim, north at the top and east on the left, as seen looking up (the
     convention of the study plates). Labels are laid out so none overlaps another, a body or a direction letter, or leaves
     the drawing; bodies drawn very close together share one label. */
  var LABEL_CHAR = 5.9;
  function mergeClose(points, near) {
    var groups = [];
    points.slice().sort(function (a, b) { return a.rank - b.rank; }).forEach(function (pt) {
      for (var g = 0; g < groups.length; g++) {
        if (groups[g].some(function (q) { return Math.sqrt(Math.pow(pt.x - q.x, 2) + Math.pow(pt.y - q.y, 2)) < near; })) {
          groups[g].push(pt); return;
        }
      }
      groups.push([pt]);
    });
    return groups;
  }
  function placeLabels(groups, box, avoid) {
    var taken = avoid.slice(), dots = [], out = [];
    groups.forEach(function (g) { g.forEach(function (q) { dots.push({ q: q, r: [q.x - q.r - 1, q.y - q.r - 1, q.x + q.r + 1, q.y + q.r + 1] }); }); });
    function hit(a, b) { return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]; }
    var DIRS = [[1, 0], [-1, 0], [0, -1], [0, 1], [0.8, -0.8], [0.8, 0.8], [-0.8, -0.8], [-0.8, 0.8]];
    groups.forEach(function (g) {
      var lead = g[0], t = g.map(function (q) { return q.name; }).join(', ');
      var w = LABEL_CHAR * t.length, best = null;
      var others = dots.filter(function (d) { return g.indexOf(d.q) < 0; }).map(function (d) { return d.r; });
      [3, 12, 22].some(function (gap) {
        var rr = lead.r + gap;
        DIRS.some(function (dv) {
          var ax = lead.x + dv[0] * rr, ay = lead.y + dv[1] * rr;
          var anchor = dv[0] > 0.1 ? 'start' : (dv[0] < -0.1 ? 'end' : 'middle');
          var x0 = anchor === 'start' ? ax : (anchor === 'end' ? ax - w : ax - w / 2);
          var base = dv[1] === 0 ? ay + 4 : (dv[1] < 0 ? ay : ay + 9);
          var rect = [x0, base - 9, x0 + w, base + 2];
          var inside = rect[0] >= box[0] && rect[2] <= box[2] && rect[1] >= box[1] && rect[3] <= box[3];
          var hits = taken.concat(others).filter(function (x) { return hit(rect, x); }).length;
          var score = [inside ? 0 : 1, hits, gap];
          if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && (score[1] < best.score[1] ||
              (score[1] === best.score[1] && score[2] < best.score[2])))) {
            best = { score: score, x: ax, y: base, anchor: anchor, rect: rect, far: gap > 5 };
          }
          return inside && !hits;
        });
        return best && best.score[0] === 0 && best.score[1] === 0;
      });
      taken.push(best.rect);
      var leader = null;
      if (best.far) {
        leader = [lead.x, lead.y, Math.min(Math.max(lead.x, best.rect[0]), best.rect[2]), Math.min(Math.max(lead.y, best.rect[1]), best.rect[3])];
      }
      out.push({ text: t, x: best.x, y: best.y, anchor: best.anchor, leader: leader });
    });
    return out;
  }
  var STAR_MAG = 1.0;   /* stars this bright or brighter are drawn on the disc */
  function skyDisc(parent, sky) {
    var fig = add(parent, el('figure', 'chart sky d-sky'));
    var C = 110, R = 95, box = [-40, -8, 260, 228];
    var dark = sky.sun.alt_apparent < -6;
    var s = svgEl('svg', { viewBox: box[0] + ' ' + box[1] + ' ' + (box[2] - box[0]) + ' ' + (box[3] - box[1]), role: 'img',
      'aria-labelledby': 'd-sky-t d-sky-d' });
    fig.appendChild(s);
    s.appendChild(svgEl('title', { id: 'd-sky-t' }, 'The sky above the horizon at the moment'));
    var desc = svgEl('desc', { id: 'd-sky-d' });
    s.appendChild(desc);
    s.appendChild(svgEl('circle', { cx: C, cy: C, r: R, 'class': 'sky-rim' }));
    [30, 60].forEach(function (a) { s.appendChild(svgEl('circle', { cx: C, cy: C, r: R * (90 - a) / 90, 'class': 'sky-ring' })); });
    var avoid = [];
    [['N', C, C - R - 6], ['E', C - R - 10, C + 4], ['S', C, C + R + 14], ['W', C + R + 10, C + 4]].forEach(function (d) {
      s.appendChild(svgEl('text', { x: d[1], y: d[2], 'class': 'sky-dir', 'text-anchor': 'middle' }, d[0]));
      avoid.push([d[1] - 6, d[2] - 11, d[1] + 6, d[2] + 2]);
    });
    var pts = [], said = [];
    function put(name, b, cls, r, rank) {
      if (!b || !(b.alt_apparent > 0)) { return; }
      var rr = R * (90 - b.alt_apparent) / 90, x = C - rr * Math.sin(rad(b.az)), y = C - rr * Math.cos(rad(b.az));
      s.appendChild(svgEl('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: r, 'class': cls }));
      pts.push({ x: x, y: y, r: r, name: name, rank: rank });
      said.push(name + ' ' + b.alt_apparent.toFixed(1) + ' degrees up, azimuth ' + Math.round(b.az) + ' (' + compass(b.az) + ')');
    }
    put('Sun', sky.sun, 'sky-sun', 5, 0);
    put('Moon', sky.moon, 'sky-moon', 4, 1);
    PLANETS.forEach(function (p, k) { put(bodyName(p), sky.planets[p], 'sky-planet', 2.5, 2 + k * 0.01); });
    /* stars of the selection only when the sky is dark (the Sun more than 6 degrees below the horizon), and only the
       brighter of them */
    if (dark) { sky.stars.forEach(function (st) { if (st.mag <= STAR_MAG) { put(bodyName(st.name), st, 'sky-body', 1.2, 3 + st.mag / 10); } }); }
    placeLabels(mergeClose(pts, 7), box, avoid).forEach(function (l) {
      if (l.leader) { s.appendChild(svgEl('line', { x1: l.leader[0].toFixed(1), y1: l.leader[1].toFixed(1), x2: l.leader[2].toFixed(1), y2: l.leader[3].toFixed(1), 'class': 'sky-leader' })); }
      s.appendChild(svgEl('text', { x: l.x.toFixed(1), y: l.y.toFixed(1), 'class': 'sky-name', 'text-anchor': l.anchor }, l.text));
    });
    desc.textContent = said.length ? said.join('; ') + '.' : 'No body of the list above the horizon.';
    add(fig, el('figcaption', null, 'Bodies above the horizon at the moment, apparent positions; zenith at the centre, rings at 30 and 60 degrees up. ' +
      'North at the top and east on the left, as seen looking up. Stars of magnitude ' + STAR_MAG.toFixed(1) + ' or brighter are drawn, and only ' +
      'when the Sun is more than 6 degrees below the horizon. Stars are drawn from ' + sky.stars.length + ' selected bright stars (not a complete ' +
      'list of the brightest); the list of stars below gives every one of them above the horizon.'));
  }

  function drawSky(m) {
    var box = els.sky, sky = m.sky.now;
    clear(box);
    var tw = sky.twilight;
    add(box, el('p', 'd-sky-head', 'At ' + m.time.replace('T', ' ').replace('Z', ' UTC') + ' (' + dayText(m.ms) + '; ' +
      solarText(m.ms, m.lon) + ' local mean solar time) at ' + placeText(m.lat, m.lon) + ': ' + tw.state + '; the Sun ' +
      deg(Math.abs(sky.sun.alt_apparent)) + ' degrees ' + (sky.sun.alt_apparent >= 0 ? 'above' : 'below') + ' the horizon. Moon: ' +
      sky.moon.phase_text + '.'));
    var pair = add(box, el('div', 'sky-pair'));
    skyDisc(pair, sky);
    var side = add(pair, el('div', 'sky-table'));
    var rows = [['Sun', sky.sun], ['Moon', sky.moon]];
    PLANETS.forEach(function (p) { rows.push([bodyName(p), sky.planets[p]]); });
    table(side, ['Body', 'Altitude, degrees', 'Azimuth, degrees', 'Magnitude', 'Above the horizon'], rows.map(function (r) {
      return [r[0], signed(r[1].alt_apparent), deg(r[1].az, 0) + ' ' + compass(r[1].az), signed(r[1].mag), r[1].alt_apparent > 0 ? 'yes' : 'no'];
    }), 'Apparent altitude (with standard refraction) and azimuth from north through east', null, [1, 3]);
    var ev = tw.events, trow = [];
    function when(iso) { var t = parseMoment(String(iso).slice(0, 16)); return t === null ? hhmm(iso) + ' UTC' : hhmm(iso) + ' UTC (' + solarText(t, m.lon) + ')'; }
    [['sunrise_sunset', 'Sunrise and sunset'], ['civil', 'Civil dawn and dusk'], ['nautical', 'Nautical dawn and dusk'],
      ['astronomical', 'Astronomical dawn and dusk']].forEach(function (k) {
      var e = ev[k[0]];
      trow.push([k[1], e.rise ? when(e.rise) : (e.all_day === 'above' ? 'all day above' : 'none'),
        e.set ? when(e.set) : (e.all_day === 'below' ? 'all day below' : 'none')]);
    });
    table(box, ['The Sun', 'Morning, UTC (local mean solar time)', 'Evening, UTC (local mean solar time)'], trow,
      'The solar day at this longitude; local mean solar time is UTC plus 4 minutes for each degree east', null, [1, 2]);
    var stars = sky.stars.filter(function (s) { return s.alt_apparent > 0; });
    var d = more(box, 'Stars in this edition: ' + stars.length + ' of ' + sky.stars.length + ' selected bright stars above the horizon');
    table(d, ['Star', 'Altitude', 'Azimuth', 'Magnitude'], stars.map(function (s) {
      return [bodyName(s.name), signed(s.alt_apparent), deg(s.az, 0) + ' ' + compass(s.az), signed(s.mag)];
    }), 'The selected bright stars above the horizon', null, [1, 3]);
    add(box, el('p', 'd-src', 'Source: computed in your browser from published methods (Meeus, Astronomical Algorithms, 1998; Delta T after Espenak and Meeus, 2006); within 0.05 degree of a modern ephemeris on the study dates.'));
  }

  var GCAT_CREDIT = 'Data from GCAT (J. McDowell, planet4589.org/space/gcat), CC BY 4.0.';
  var GFZ_CREDIT = 'Kp and Ap: GFZ Helmholtz Centre for Geosciences, Geomagnetic Observatory Niemegk, CC BY 4.0; Matzka and others (2021), doi 10.5880/Kp.0001.';
  var SPMN_CREDIT = 'Listado de Bólidos de la Red Española de Investigación sobre Bólidos y Meteoritos del CSIC (Red SPMN-CSIC, coordinated from the Instituto de Ciencias del Espacio, CSIC-IEEC)';
  var EN_CREDIT = 'European Fireball Network, Meteor physics group Ondřejov, Astronomical Institute of the Czech Academy of Sciences, exceptional fireballs list, CC BY 4.0';
  var AIRPORT_CREDIT = 'Airport data from OurAirports (ourairports.com), public domain.';
  function kpStrip(parent, vals, date) {
    var fig = add(parent, el('figure', 'chart d-kp'));
    var W = 240, H = 90, bw = 26;
    var s = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-labelledby': 'd-kp-t' });
    fig.appendChild(s);
    s.appendChild(svgEl('title', { id: 'd-kp-t' }, 'Kp for each 3 hours of ' + date + ' UTC: ' + vals.map(function (v) { return finite(v) ? kpText(v) : 'not given'; }).join(', ')));
    s.appendChild(svgEl('line', { x1: 10, y1: 70, x2: 10 + 8 * (bw + 2), y2: 70, 'class': 'd-kp-axis' }));
    vals.forEach(function (v, i) {
      var x = 12 + i * (bw + 2);
      if (finite(v)) { var h = v / 9 * 60; s.appendChild(svgEl('rect', { x: x, y: (70 - h).toFixed(1), width: bw, height: h.toFixed(1), 'class': 'd-kp-bar' })); }
      s.appendChild(svgEl('text', { x: x + bw / 2, y: 84, 'text-anchor': 'middle', 'class': 'd-kp-text' }, pad(i * 3, 2)));
    });
    add(fig, el('figcaption', null, 'Kp for each 3 hours of the UTC day ' + date + ' (bars to scale, 0 to 9; hours UTC below).'));
  }

  function drawEvents(m) {
    var box = els.events, meta = m.meta, L = m.events.launches;
    clear(box);
    heading(box, 'h3', 'h-launches', 'Launches');
    if (L.status !== 'held') { add(box, el('p', 'empty', L.short)); }
    else {
      var list = L.before.concat(L.day).sort(function (a, b) { return (a.km === null ? Infinity : a.km) - (b.km === null ? Infinity : b.km); });
      if (!list.length && !L.month.length && !L.withheld && !L.withheldMonth && !L.beforeUnknown) { add(box, el('p', 'empty', 'No launch is listed on ' + isoDate(m.ms - DAY_MS) + ' or ' + m.date + '.')); }
      if (L.withheld || L.withheldMonth) {
        add(box, el('p', 'note', (L.withheld + L.withheldMonth) + ' launch record' + (L.withheld + L.withheldMonth > 1 ? 's' : '') + ' of these days or this month withheld here; see the source.'));
      }
      var rowsOf = function (xs) {
        return xs.map(function (e) {
          return [e.date, e.time || 'not given', e.id, e.vehicle, e.mission || e.flight || '', e.outcome || '', siteCell(e)];
        });
      };
      var close = list.filter(function (e) { return e.km !== null && e.km <= NEAR_KM; }), far = list.filter(function (e) { return close.indexOf(e) < 0; });
      var head = ['Date', 'Time, UTC', 'Launch', 'Vehicle', 'Mission', 'Outcome', 'Site (distance, km)'];
      if (close.length) { table(box, head, rowsOf(close), 'Launches within 1,000 km of the point, the day before and the day of the moment (UTC days)'); }
      if (far.length) { table(box, head, rowsOf(far), (close.length ? 'Launches elsewhere' : 'No launch within 1,000 km; launches elsewhere') + ', the day before and the day of the moment (UTC days), nearest first'); }
      if (L.month.length) {
        var dm = more(box, L.month.length + (L.month.length === 1 ? ' launch' : ' launches') + ' dated only to the month');
        table(dm, ['Month', 'Launch', 'Vehicle', 'Site (distance, km)'], L.month.map(function (e) { return [e.date, e.id, e.vehicle, siteCell(e)]; }),
          'Launches dated only to the month');
      }
      add(box, el('p', 'note', 'The outcome is GCAT\'s abbreviation (S success, F failure, and so on). The distance runs from the point to the launch point where GCAT gives the pad, to the site position otherwise (GCAT calls it approximate for a site of many pads), and to where the rocket was released for an air launch.'));
    }
    sourceLine(box, meta.launch.source, GCAT_CREDIT);
    heading(box, 'h3', 'h-reentries', 'Re-entries and landings');
    var R = m.events.reentries;
    if (R.status !== 'held') { add(box, el('p', 'empty', R.short)); }
    else {
      if (!R.groups.length && !R.withheld && !R.withheldNear) { add(box, el('p', 'empty', 'No re-entry or landing is listed for ' + isoDate(m.ms - DAY_MS) + ' or ' + m.date + ' in the catalogue held.')); }
      else if (!R.groups.length) { add(box, el('p', 'empty', 'No re-entry or landing can be shown for ' + isoDate(m.ms - DAY_MS) + ' or ' + m.date + '; the withheld entries below leave this not fully known.')); }
      else {
        table(box, ['When (UTC)', 'Object', 'Type', 'Status', 'Place'], R.groups.map(function (g) {
          var h = g.items[0];
          return [windowText(h), g.parent ? g.items.length + ' attached to ' + g.parent + ': ' + g.items.map(function (x) { return x.name; }).join(', ') : h.name + (h.piece ? ' (' + h.piece + ')' : ''),
            h.type, h.statusText, reentryPlace(h)];
        }), 'Catalogued objects that came down on the day before or the day of the moment, by the catalogue\'s decay time');
      }
      if (R.withheld) { add(box, el('p', 'note', R.withheld + ' catalogue entr' + (R.withheld > 1 ? 'ies' : 'y') + ' of these two days withheld here; see the source.')); }
      if (R.withheldNear) { add(box, el('p', 'note', R.withheldNear + ' catalogue entr' + (R.withheldNear > 1 ? 'ies' : 'y') + ' of a neighbouring day or month withheld here, which may fall within these days; see the source.')); }
      add(box, el('p', 'note', 'A time is the catalogue\'s decay time for the object, with the precision the catalogue gives; it says nothing about whether anything was visible from the point. A place is given only where the catalogue gives one; objects that came down attached to another are listed together under it.'));
    }
    sourceLine(box, meta.reentry.source, GCAT_CREDIT);
    heading(box, 'h3', 'h-fireballs', 'Fireballs');
    var F = m.events.fireballs;
    if (F.status === 'held' || F.list.length) {
      if (F.status !== 'held') { add(box, el('p', 'empty', F.short + ' Listed elsewhere on these days, for reference:')); }
      if (!F.list.length) { add(box, el('p', 'empty', 'None listed on ' + isoDate(m.ms - DAY_MS) + ' or ' + m.date + ' by the ' + F.covering.join(' or the ') + '.')); }
      else {
        table(box, ['Date', 'Time, UTC', 'Fireball', 'Absolute magnitude', 'Visible from', 'List'], F.list.map(function (f) {
          return [f.printed + (f.byNumber ? ' (number names ' + f.other + ')' : ''), f.utc ? f.utc + (finite(f.error) ? ' (give or take ' + f.error + ' s)' : '') : (f.precision === 'night' ? 'the night starting that date' : 'not given'),
            f.src === 'spmn' ? (f.number || '') + (f.origin ? ' (' + f.origin + ')' : '') : (f.title || ''), finite(f.magnitude) ? signed(f.magnitude, 1) : '',
            f.area || '', f.url ? link(f.url, f.src === 'spmn' ? 'the list page' : 'the list entry') : ''];
        }), 'Fireballs listed on the day before and the day of the moment', null, [3]);
      }
    } else { add(box, el('p', 'empty', F.short)); }
    add(box, el('p', 'note', 'These lists are regional: the Spanish network covers Spain and the lands and seas around it, and the European Fireball Network list names central Europe\'s brightest. A day with none listed is not evidence that none fell. Origin and regions are the list\'s own Spanish words.'));
    var fp = add(box, el('p', 'd-src'));
    if (meta.fireball && meta.fireball.source) {
      text(fp, 'Source: '); fp.appendChild(rowLink(meta.fireball.source.id, meta.fireball.source.title));
      text(fp, '. Credit: ' + SPMN_CREDIT + ', '); fp.appendChild(link('https://www.spmn.uji.es/', 'www.spmn.uji.es')); text(fp, '. ');
    }
    if (meta.fireball_en && meta.fireball_en.source) {
      text(fp, 'Source: '); fp.appendChild(rowLink(meta.fireball_en.source.id, meta.fireball_en.source.title));
      text(fp, '. Credit: ' + EN_CREDIT + ', '); fp.appendChild(link('https://meteor.asu.cas.cz/en/exceptional_fireballs/', 'its list')); text(fp, '.');
    }
    if (!fp.firstChild) { text(fp, 'Source: not held.'); }
    heading(box, 'h3', 'h-kp', 'Geomagnetic index Kp');
    var K = m.events.kp;
    if (K.status === 'held') {
      if (K.day) { kpStrip(box, K.day, m.date); }
      table(box, ['3 hours from, UTC', 'Kp'], K.near.map(function (k) { return [isoMinute(k.start).replace('T', ' ').replace('Z', ''), kpText(k.value) + (k.prelim ? ' (preliminary)' : '')]; }),
        'Kp in the 3 hour intervals within 6 hours of the moment', null, [1]);
      add(box, el('p', null, 'Highest Kp within 6 hours of the moment: ' + kpText(K.max) + (finite(K.ap) ? '; daily Ap ' + K.ap : '') +
        '. Kp is one index for the whole planet; this site does not compute the geomagnetic latitude of the place.' +
        (K.prelim ? ' Some values are preliminary and may still change.' : '')));
    } else {
      add(box, el('p', 'empty', K.short));
    }
    sourceLine(box, meta.kp.source, GFZ_CREDIT);
  }
  function siteCell(e) {
    var name = e.siteInfo ? (e.siteInfo.name || e.siteInfo.short) : null;
    var t = (name ? name + ' (' + e.site + ')' : (e.site || 'not given'));
    return t + (e.km === null ? ': position not given' : ': ' + fmtN(e.km) + ' (' + POINT_WORDS[e.point] + ')');
  }

  var WX_NAMES = { cloud: 'Cloud cover, day mean', precip: 'Precipitation, day total',
    wind_speed: 'Wind at 10 m, speed of the day mean wind (a lower bound of the mean speed)',
    wind_dir: 'Wind at 10 m, blowing from (degrees from north)', temp: 'Air temperature at 2 m, day mean',
    wave_hs: 'Wave height (significant, wind waves and swell), day mean', wave_period: 'Wave period (mean), day mean' };
  var WX_ORDER = ['cloud', 'precip', 'wind_speed', 'wind_dir', 'temp', 'wave_hs', 'wave_period'];
  var WX_UNITS = { 'Cel': 'degrees C', '%': 'percent', 'degree': 'degrees', 'mm': 'mm', 'm/s': 'm/s', 'm': 'm', 's': 's' };
  var WX_WHAT = 'These are regional daily averages from the ERA5 reanalysis: each value is the mean over a 2 degree ' +
    'square (about 220 km north to south) and a whole UTC day. They are not the local weather at a point or at an hour, ' +
    'and not observations; they are least certain before about 1950.';
  function wxCredit(wp) {
    var y = wp && wp.years ? ' (' + (wp.years[0] === wp.years[1] ? wp.years[0] : wp.years[0] + ' to ' + wp.years[1]) + ')' : '';
    return 'Contains modified Copernicus Climate Change Service information' + y + '. Data: ERA5 daily statistics ' +
      '(Hersbach and others), Copernicus Climate Change Service, averaged here to a 2 degree grid; licence CC BY 4.0' +
      (wp && wp.doi ? ', DOI ' + wp.doi : '') + '. Neither the European Commission nor ECMWF is responsible for any use ' +
      'that may be made of the Copernicus information or data it contains.';
  }

  function drawWeather(m) {
    var box = els.weather, W = m.weather, wp = m.meta.weather && m.meta.weather.product;
    clear(box);
    if (W.status !== 'held') {
      add(box, el('p', 'empty', W.short));
      if (W.status === 'not_yet_held' && W.ongoing) { add(box, el('p', 'note', WX_ONGOING)); }
    }
    else {
      var rows = [], vals = W.values.values;
      WX_ORDER.forEach(function (k) {
        if (!own(vals, k)) { return; }
        var v = vals[k], u = WX_UNITS[v.unit] || '';
        rows.push([WX_NAMES[k], v.value === null ? 'no value for this day' :
          (k === 'cloud' || k === 'wind_dir' ? String(Math.round(v.value)) : signed(v.value, 1)) + (u ? ' ' + u : '')]);
      });
      table(box, ['Field', 'Regional daily value'], rows, 'UTC day ' + W.date + ', the 2 degree cell centred on ' +
        signed(W.values.cell[0], 0) + ', ' + signed(W.values.cell[1], 0), null, [1]);
      add(box, el('p', 'note', WX_WHAT));
    }
    if (wp) { add(box, el('p', 'd-src', wxCredit(wp))); }
    sourceLine(box, m.meta.weather.source);
  }

  var AIRFIELD_TYPES = { large_airport: 'large airport', medium_airport: 'medium airport', small_airport: 'small airfield',
    heliport: 'heliport', seaplane_base: 'seaplane base', balloonport: 'balloon port', closed: 'closed field' };
  function airfieldRows(list) {
    return list.map(function (a) {
      var codes = [a.icao, a.iata, a.local].filter(function (x, i, arr) { return x && arr.indexOf(x) === i; }).join(', ');
      var name = link(airfieldUrl(a.ident), a.name || a.ident);
      return [name, (a.closed ? 'closed (OurAirports), years not known' : (AIRFIELD_TYPES[a.type] || 'airfield') + ', listed as operating today') +
        (a.military ? '; name suggests a military field' : ''), fmtN(a.km), codes || a.ident, a.town || ''];
    });
  }
  function drawWatch(m) {
    var box = els.watch;
    clear(box);
    var total = 0, unl = 0, und = 0;
    m.watch.forEach(function (n) { total += n.operating.length; unl += n.unlisted; und += n.undated.length; });
    var A = m.airfields;
    var listed = (total ? total : 'No') + ' listed station' + (total === 1 ? '' : 's') + ' within ' + m.radius + ' km ' +
      (total === 1 ? 'has' : 'have') + ' stated years covering ' + yearText(m.year);
    var missing = m.missing.tiles ? ' ' + m.missing.tiles + ' station files could not be loaded, so this list is not complete.' : '';
    var extra = (und ? ' ' + und + ' more list' + (und === 1 ? 's no' : ' no') + ' operating years.' : '');
    if (unl) {
      var nets = m.watch.filter(function (n) { return n.unlisted; });
      add(box, el('p', null, listed + '; about ' + unl + ' more held stations, in the 1 degree squares reaching within ' + m.radius +
        ' km and with years in the source reaching into ' + decadeText(m.year) + ', are held as link only, years not stated here (' +
        nets.map(function (n) { return n.net.title + ' ' + n.unlisted; }).join(', ') + ').' + extra + missing));
      var why = add(box, el('p', null, UNLISTED_WHY + ' The archives: '));
      nets.forEach(function (n, k) {
        if (k) { text(why, k === nets.length - 1 ? ' and ' : ', '); }
        why.appendChild(n.net.row_id ? rowLink(n.net.row_id, n.net.title) : document.createTextNode(n.net.title));
      });
      text(why, '.');
    } else {
      add(box, el('p', null, listed + '.' + extra + missing));
    }
    m.watch.forEach(function (n) {
      if (!n.operating.length && !n.undated.length) { return; }
      var h = add(box, el('h3'));
      h.appendChild(n.net.row_id ? rowLink(n.net.row_id, n.net.title) : document.createTextNode(n.net.title));
      add(box, el('p', 'd-src', 'Licence ' + licenceText(n.net.licence_verdict, n.net.licence_label) + '. ' +
        (n.net.dated ? n.operating.length + ' with stated years covering ' + yearText(m.year) + (n.closed ? ', ' + n.closed + ' others within ' + m.radius + ' km outside their stated years' : '') + '.'
          : 'The list gives no operating years: ' + n.undated.length + ' within ' + m.radius + ' km, status in ' + yearText(m.year) + ' not known.') +
        (n.net.federal_only ? ' Only the stations run by US federal agencies (the National Weather Service, the FAA and the US military) are listed; the others are linked through the source.' : '')));
      var list = n.operating.length ? n.operating : n.undated;
      var render = function (target, xs) {
        table(target, ['Name', 'Identifier', 'Distance, km', 'Years', 'Measures'], xs.map(function (s) {
          return [s.name, s.id, fmtN(s.km), finite(s.first) ? s.first + ' to ' + s.last : 'not given',
            s.measures.join(', ') + (s.type ? ' (' + s.type.replace(/_/g, ' ') + ')' : '')];
        }), 'Stations of ' + n.net.title, null, [2]);
      };
      if (list.length > 12) { lazyFold(box, 'List the ' + list.length + ' stations', function (d) { paged(d, list, render, 'stations'); }); }
      else { render(box, list); }
    });
    heading(box, 'h3', 'h-airfields', 'Airfields');
    if (!A) { add(box, el('p', 'empty', 'The airfield list is not held in this edition.')); return; }
    if (m.missing.airfields) { add(box, el('p', 'empty', FAILED)); }
    if (A.within.length) {
      add(box, el('p', null, A.within.length + ' airfield' + (A.within.length === 1 ? '' : 's') + ' of the present-day OurAirports list lie within ' +
        m.radius + ' km, ' + A.closed + ' of them marked closed. The list is of today: it does not say whether a field existed in ' + yearText(m.year) + '.'));
      var renderA = function (target, xs) {
        table(target, ['Airfield', 'Status in the list', 'Distance, km', 'Identifiers', 'Place'], airfieldRows(xs), 'Airfields within ' + m.radius + ' km, nearest first', null, [2]);
      };
      if (A.within.length > 12) { renderA(box, A.within.slice(0, 5)); lazyFold(box, 'List all ' + A.within.length + ' airfields', function (d) { paged(d, A.within, renderA, 'airfields'); }); }
      else { renderA(box, A.within); }
    } else if (!m.missing.airfields) {
      add(box, el('p', 'empty', 'No airfield of the OurAirports list lies within ' + m.radius + ' km.' +
        (A.nearest && A.nearest.length ? ' The nearest:' : '')));
      if (A.nearest && A.nearest.length) {
        table(box, ['Airfield', 'Status in the list', 'Distance, km', 'Identifiers', 'Place'], airfieldRows(A.nearest), 'The nearest airfields', null, [2]);
      }
    }
    if (A.withheld) { add(box, el('p', 'note', A.withheld === 1 ? 'One additional airfield entry in this area is unavailable.' : A.withheld + ' additional airfield entries in this area are unavailable.')); }
    add(box, el('p', 'd-src', AIRPORT_CREDIT + ' A closed field is marked so by OurAirports; the kind of field it was and its years are not in the list. A name that suggests a military field is marked; the list itself does not say.'));
  }

  function drawSources(m) {
    var box = els.sources, S = m.sources, meta = m.meta;
    clear(box);
    var names = m.place.countries.map(function (c) { return (meta.country_names[c] || c) + ' (' + c + ')'; });
    add(box, el('p', null, 'Region of the point: ' + (m.place.unavailable ? 'place lookup not available' :
      (names.length ? names.join(', ') : 'no country found')) +
      (m.place.ring ? ', from the closest airfields, about ' + m.place.ring + (m.place.ring === 1 ? ' degree away' : ' degrees away') : '') +
      '; with ' + m.keys.filter(function (k) { return k.indexOf('r-') === 0; }).map(function (k) { return k.slice(2); }).join(', ') +
      ' and world-wide sources. ' + fmtN(S.counts.covers) + ' sources state years covering ' + yearText(m.year) + ', ' +
      fmtN(S.counts.partial) + ' state only a start or an end, ' + fmtN(S.counts.undated) + ' state no years; ' + fmtN(S.linked) +
      ' have a tested link to their own record for this date or place.' +
      (S.named.length ? ' The ' + fmtN(S.named.length) + ' source' + (S.named.length === 1 ? '' : 's') + ' of the accounts that the ' + m.study.label +
        ' study names ' + (S.named.length === 1 ? 'comes' : 'come') + ' first, whatever ' + (S.named.length === 1 ? 'its' : 'their') + ' years, and ' +
        (S.named.length === 1 ? 'is' : 'are') + ' not counted again below.' : '') +
      ' Within each group: a tested link first; then by place, a source filed under the point\'s state or region or naming a town in it, then a country, a continent, a hemisphere, the world, and last a source whose narrower places all lie elsewhere; then a source on accounts of things seen in the sky, then one on the sky or the air, then the official and military records; then the narrowest span.'));
    add(box, el('p', 'd-src', 'Country from the airfields of the OurAirports list in the same 1 degree square (or the closest ones).'));
    function render(ul) {
      return function (target, rows) {
        var list = add(target, el('ul', 'd-list'));
        rows.forEach(function (e) { item(list, e); });
      };
    }
    function item(ul, e) {
      var li = add(ul, el('li'));
      li.appendChild(rowLink(e.id, e.title));
      /* every place the row states, the one this point matched in bold, so the row reads as filed where it says */
      var line = add(li, el('div', 'deed-line'));
      var shown = e.places.length ? e.places : e.via;
      text(line, spanText(e.start, e.end) + '; ' + (shown.length ? (shown.length > 1 ? 'places ' : 'place ') : 'no place stated'));
      shown.forEach(function (pl, k) {
        if (k) { text(line, ', '); }
        if (e.via.indexOf(pl) >= 0 || (e.region && e.region === pl)) { add(line, el('strong', 'd-place-match', pl)); }
        else { text(line, pl); }
      });
      e.via.forEach(function (v) {
        if (shown.indexOf(v) < 0) { text(line, ' (matched as '); add(line, el('strong', 'd-place-match', v)); text(line, ')'); }
      });
      text(line, '; access ' + (e.access || 'unknown') + '; licence ' + licenceText(e.verdict, e.licence));
      e.links.forEach(function (l) {
        var q = add(li, el('div', 'deed-terms'));
        q.appendChild(link(l.url, 'Open: ' + l.label));
        text(q, ' (tested link, filled for ' + m.date + ')');
      });
      if (!e.links.length) {
        var sp = link(e.url, 'Source page');
        if (sp.setAttribute && sp.tagName === 'A') { sp.setAttribute('aria-label', 'Source page: ' + e.title); }
        add(li, el('div', 'deed-terms')).appendChild(sp);
      }
      e.stations.forEach(function (st) {
        add(li, el('div', 'deed-terms', 'A record link (' + st.label + ') needs a station: ' + st.note));
      });
    }
    /* the groups of one block: the first group open (tier B where there is one), every later group in a fold built when
       it is first opened, each long group in pages */
    function block(parent, groups, tag, openFirst) {
      groups.forEach(function (g, k) {
        var title = g.kind.charAt(0).toUpperCase() + g.kind.slice(1) + ' (' + fmtN(g.rows.length) + ')';
        if (openFirst && k === 0) {
          add(parent, el(tag, null, title));
          paged(parent, g.rows, render(), 'sources');
        } else {
          var d = lazyFold(parent, title, function (target) { paged(target, g.rows, render(), 'sources'); });
          d.className = 'd-more d-group';
        }
      });
    }
    if (m.missing.regions) { add(box, el('p', 'empty', m.missing.regions + ' region files could not be loaded; this list is not complete.')); }
    /* no absence while a region file or the place lookup failed: the list is only incomplete then */
    if (S.named.length) {
      heading(box, 'h3', 'h-named', 'Sources of the accounts named by the ' + m.study.label + ' study (' + fmtN(S.named.length) + ')');
      var np = add(box, el('p', null, 'The study reads its accounts at these sources; they are not copied here. See '));
      np.appendChild(link(m.study.page, 'the study plate'));
      text(np, '.');
      paged(box, S.named, render(), 'sources');
    }
    heading(box, 'h3', 'h-covering', 'Sources stating years that cover ' + yearText(m.year) + ' (' + fmtN(S.counts.covers) + ')');
    if (S.counts.covers) { block(box, S.covers, 'h4', true); } else if (!m.missing.regions && !m.place.unavailable) { add(box, el('p', 'empty', (S.counts.namedCovers ? 'No other source here states years covering ' : 'No source here states years covering ') + yearText(m.year) + '.')); }
    if (S.counts.partial) {
      heading(box, 'h3', 'h-partial', 'Sources stating only a start or an end consistent with ' + yearText(m.year) + ' (' + fmtN(S.counts.partial) + ')');
      block(box, S.partial, 'h4', false);
    }
    if (S.counts.undated) {
      heading(box, 'h3', 'h-undated', 'Sources for the region stating no years (' + fmtN(S.counts.undated) + ')');
      block(box, S.undated, 'h4', false);
    }
  }

  var STATE_TEXT = { present: 'in the held records', 'not found': 'not found in the held records', uncertain: 'not fully known',
    failed: 'could not load', 'no data': 'not held', none: 'none' };
  function drawEnvelope(m) {
    var box = els.envelope;
    clear(box);
    add(box, el('p', null, 'Known-cause candidates present in the held records within an hour of the moment (the sky) or in the 24 hours before it (launches, re-entries and fireballs): what was in the sky or in the records that a later test could weigh. Each line gives what the records hold and where from.'));
    add(box, el('p', 'caution', 'No verdict is computed for any account in this version: this is context only, and no candidate here is tested against any account. A line marked not found in the held records means only that the records held here, for the span stated, do not show it.'));
    var ul = add(box, el('ul', 'd-check'));
    m.envelope.forEach(function (it) {
      var li = add(ul, el('li'));
      var stn = add(li, el('span', 'd-state', STATE_TEXT[it.status] || 'not held'));
      stn.setAttribute('data-s', it.status === 'present' ? 'present' : (it.status === 'not found' || it.status === 'none' ? 'absent' : (it.status === 'failed' ? 'failed' : 'none')));
      text(li, ' ');
      add(li, el('strong', null, it.item));
      add(li, el('div', null, it.value));
      if (it.source && it.source.row) { sourceLine(li, it.source.row); }
      else if (it.source && it.source.text) { add(li, el('p', 'd-src', 'Source: ' + it.source.text + '.')); }
    });
  }

  function drawGaps(m) {
    var box = els.gaps;
    clear(box);
    var ul = add(box, el('ul'));
    m.gaps.forEach(function (g) { add(ul, el('li', null, g)); });
  }

  function readState() {
    var lat = parseFloat(els.lat.value), lon = parseFloat(els.lon.value), r = parseInt(els.radius.value, 10);
    var d = els.date.value, t = els.time.value || '';   /* a blank time is refused, never read as midnight */
    return { lat: lat, lon: lon, date: d, clock: t, time: d + 'T' + t.slice(0, 5), radius: [25, 50, 100, 200].indexOf(r) >= 0 ? r : 100 };
  }
  function setMark(lat, lon) {
    if (!els.mark || !finite(lat) || !finite(lon)) { return; }
    els.mark.setAttribute('cx', (lon + 180).toFixed(2));
    els.mark.setAttribute('cy', (90 - lat).toFixed(2));
    els.mark.setAttribute('visibility', 'visible');
  }
  /* the list shows the preset whose coordinates (and moment, for a study plate) are those in the fields, else Custom
     coordinates */
  function matchPreset() {
    if (!els.place || !els.place.options) { return; }
    var lat = parseFloat(els.lat.value), lon = parseFloat(els.lon.value), t = els.date.value + 'T' + (els.time.value || '').slice(0, 5) + 'Z';
    var best = -1, custom = -1;
    for (var i = 0; i < els.place.options.length; i++) {
      var o = els.place.options[i];
      if (o.value === 'custom') { custom = i; continue; }
      if (!o.value || !finite(lat) || !finite(lon)) { continue; }
      var olat = parseFloat(o.getAttribute('data-lat')), olon = parseFloat(o.getAttribute('data-lon')), ot = o.getAttribute('data-time');
      if (Math.abs(olat - lat) < 5e-5 && Math.abs(olon - lon) < 5e-5) {
        if (ot && ot === t) { best = i; break; }
        if (best < 0 && !ot) { best = i; }
      }
    }
    var k = best >= 0 ? best : (finite(lat) || finite(lon) ? custom : 0);
    if (k >= 0) { els.place.selectedIndex = k; }
  }
  function setInputs(lat, lon, time) {
    if (finite(lat)) { els.lat.value = String(Math.round(lat * 10000) / 10000); }
    if (finite(lon)) { els.lon.value = String(Math.round(lon * 10000) / 10000); }
    if (time) {
      var m = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)/.exec(time);
      if (m) { els.date.value = m[1]; els.time.value = m[2]; }
    }
    setMark(parseFloat(els.lat.value), parseFloat(els.lon.value));
    matchPreset();
  }
  var SECTIONS = { sky: 'h-sky', launches: 'h-launches', reentries: 'h-reentries', fireballs: 'h-fireballs', kp: 'h-kp',
    weather: 'h-weather', watch: 'h-watch', airfields: 'h-airfields', sources: 'h-sources', envelope: 'h-envelope', gaps: 'h-gaps' };
  function stateHash(st, m) { return '#lat=' + st.lat + '&lon=' + st.lon + '&t=' + m.time + '&r=' + st.radius; }
  var current = null;   /* the address of the dossier on the page, without a section */
  /* scroll to a section and give it the focus, without computing the dossier again */
  function focusSection(name) {
    var h = own(SECTIONS, name) ? $(SECTIONS[name]) : null;
    if (!h) { return false; }
    var still = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (typeof h.focus === 'function') { try { h.focus({ preventScroll: true }); } catch (e) { h.focus(); } }
    if (h.scrollIntoView) { try { h.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' }); } catch (e) { h.scrollIntoView(true); } }
    return true;
  }
  /* the dossier at a glance: the place and moment, and for each layer whether its records were computed, held, not held
     or could not be loaded, each a link to its section that keeps the place and moment in the address */
  function drawSummary(m, st) {
    if (!els.summaryList) { return; }
    clear(els.summaryList);
    els.summaryWhat.textContent = placeText(m.lat, m.lon) + ', ' + m.time.replace('T', ' ').replace('Z', ' UTC') + ' (' + dayText(m.ms) +
      '; ' + solarText(m.ms, m.lon) + ' local mean solar time); stations and airfields within ' + m.radius + ' km.';
    /* the state in one or two words (set in small capitals), what it counts or why in plain text after it */
    function state(s) {
      if (s === 'before') { return ['none', ': no artificial object was in orbit before 4 October 1957']; }
      return s === 'held' ? ['held', ''] : (s === 'unavailable' ? ['could not load', ''] : ['not held', ' for this date']);
    }
    function cls(s) { return s === 'held' ? 'held' : (s === 'unavailable' ? 'failed' : 'none'); }
    var E = m.events, op = 0, und = 0, unl = 0;
    m.watch.forEach(function (n) { op += n.operating.length; und += n.undated.length; unl += n.unlisted; });
    var A = m.airfields;
    /* a count of stations is never a claim that they operated: those whose stated years cover the date, those listed
       with no years, and the held ones linked only, each said apart */
    var watchFailed = m.missing.tiles || m.missing.airfields, watchAny = op || und || (A && A.within.length);
    var watchText = watchFailed ? ['could not load', ' in full'] : [watchAny ? 'held' : 'none',
      (op ? ': ' + fmtN(op) : (watchAny ? ': none' : '')) + ' with stated years covering ' + yearText(m.year) +
      (und ? ', ' + fmtN(und) + ' listed with no stated years' : '') +
      (unl ? '; about ' + fmtN(unl) + (op || und ? ' more' : '') + ' held as link only, years not stated' : '') +
      (A ? '; ' + fmtN(A.within.length) + ' airfield' + (A.within.length === 1 ? '' : 's') + ' listed today (no years)' : '')];
    var S = m.sources.counts, srcFailed = m.missing.regions || m.place.unavailable;
    var items = [
      ['sky', 'The sky', ['computed', ''], 'computed'],
      ['launches', 'Launches', state(E.launches.status), cls(E.launches.status)],
      ['reentries', 'Re-entries and landings', state(E.reentries.status), cls(E.reentries.status)],
      ['fireballs', 'Fireballs (regional lists)', E.fireballs.status === 'held' ? ['held', ' for this region'] : state(E.fireballs.status), cls(E.fireballs.status)],
      ['kp', 'Geomagnetic index Kp', state(E.kp.status), cls(E.kp.status)],
      ['weather', 'Weather', state(m.weather.status), cls(m.weather.status)],
      ['watch', 'Stations and airfields', watchText, watchFailed ? 'failed' : (watchAny ? 'held' : 'none')],
      ['sources', 'Sources for the region and year', srcFailed ? ['could not load', ' in full'] : ['held', ': ' +
        (S.named ? fmtN(S.named) + ' named by the study, ' : '') + fmtN(S.covers) + ' covering ' + yearText(m.year) + ', ' + fmtN(S.partial) + ' partly dated, ' + fmtN(S.undated) + ' with no years stated'],
        srcFailed ? 'failed' : 'held'],
      ['envelope', 'Known-cause candidates (context only)', ['listed', ': a checklist of ' + m.envelope.length + ' layers'], 'none'],
      ['gaps', 'Gaps', [fmtN(m.gaps.length) + ' stated', ''], 'none']
    ];
    if (m.place.unavailable) { items.splice(7, 0, ['sources', 'Place lookup', ['could not load', ''], 'failed']); }
    var base = st ? stateHash(st, m) : '';
    items.forEach(function (it) {
      var li = add(els.summaryList, el('li'));
      var a = add(li, el('a', null, it[1]));
      a.href = base + '&section=' + it[0];
      a.addEventListener('click', function (ev) {
        if (ev && ev.preventDefault) { ev.preventDefault(); }
        try { root.history.replaceState(null, '', base + '&section=' + it[0]); } catch (e) { /* not allowed */ }
        lastHash = root.location.hash || lastHash;
        focusSection(it[0]);
      });
      var s = add(li, el('span', 'd-state', it[2][0]));
      s.setAttribute('data-s', it[3]);
      if (it[2][1]) { add(li, el('span', 'd-detail', it[2][1])); }
    });
  }
  /* after a run, focus the summary (or the section the address names) and bring it into view (no animation when the
     reader asks for reduced motion), so on a phone the result is seen at once */
  function reveal(section) {
    if (section && focusSection(section)) { return; }
    var still = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var target = els.summary || els.status;
    if (typeof target.focus === 'function') {
      try { target.focus({ preventScroll: true }); } catch (e) { /* an old browser: focus without options */ target.focus(); }
    }
    if (target.scrollIntoView) {
      try { target.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' }); } catch (e) { target.scrollIntoView(true); }
    }
  }
  /* one check for the form and the address alike: each field in range, each fault named beside its field */
  function fieldError(input, msg) {
    if (!input) { return; }
    var box = $(input.id + '-err');
    if (msg) { input.setAttribute('aria-invalid', 'true'); } else if (input.removeAttribute) { input.removeAttribute('aria-invalid'); }
    if (box) { box.textContent = msg || ''; box.hidden = !msg; }
  }
  function validate(st) {
    var bad = null;
    var latOk = finite(st.lat) && st.lat >= -90 && st.lat <= 90, lonOk = finite(st.lon) && st.lon >= -180 && st.lon <= 180;
    var dms = parseMoment(st.date), y = dms === null ? null : new Date(dms).getUTCFullYear();
    var dateOk = dms !== null && y >= 1000 && y <= 2100;
    var timeOk = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(st.clock || '');
    fieldError(els.lat, latOk ? null : 'A latitude from -90 to 90.');
    fieldError(els.lon, lonOk ? null : 'A longitude from -180 to 180.');
    fieldError(els.date, dateOk ? null : 'A date from the year 1000 to 2100.');
    fieldError(els.time, timeOk ? null : (st.clock ? 'A time as hours and minutes, UTC.' : 'Enter a time in UTC.'));
    if (!latOk) { bad = els.lat; } else if (!lonOk) { bad = els.lon; } else if (!dateOk) { bad = els.date; } else if (!timeOk) { bad = els.time; }
    return bad;
  }
  var busy = 0;
  function retire() { if (els.out && !els.out.hidden) { els.out.className = 'stale'; els.out.setAttribute('aria-busy', 'true'); } }
  function run(section) {
    var n = ++busy;   /* counted first: an earlier dossier still on its way is never drawn over a newer request */
    var st = readState();
    var bad = validate(st);
    if (bad) {
      els.out.hidden = true;   /* a result for another place or moment is never left showing beside a refused request */
      els.status.textContent = 'The dossier was not opened: ' + ($(bad.id + '-err') ? $(bad.id + '-err').textContent : 'check the fields.');
      if (typeof bad.focus === 'function') { bad.focus(); }
      return;
    }
    setMark(st.lat, st.lon);
    retire();
    els.status.textContent = 'Gathering the dossier.';
    gone = false;
    dossier(st, io).then(function (m) {
      if (n !== busy) { return; }
      drawSky(m); drawEvents(m); drawWeather(m); drawWatch(m); drawSources(m); drawEnvelope(m); drawGaps(m); drawSummary(m, st);
      els.out.className = ''; if (els.out.removeAttribute) { els.out.removeAttribute('aria-busy'); }
      els.out.hidden = false;
      var where = placeText(st.lat, st.lon) + ' at ' + m.time.replace('T', ' ').replace('Z', ' UTC');
      els.status.textContent = 'Dossier for ' + where + '.' + (gone ? ' Some files of this edition are no longer on the site: reload the page for the current edition.' : '');
      document.title = where + ' · ' + BASE_TITLE;
      current = stateHash(st, m);
      try { root.history.replaceState(null, '', current + (section ? '&section=' + section : '')); } catch (e) { /* not allowed */ }
      lastHash = root.location.hash || '';
      reveal(section);
    }).catch(function () {
      if (n === busy) {
        els.out.hidden = true;
        els.status.textContent = gone ? 'This page belongs to an earlier edition whose files are no longer on the site: reload the page.'
          : 'The dossier could not be put together from the files of this site.';
      }
    });
  }
  if (els.form) {
    els.form.addEventListener('submit', function (e) { if (e && e.preventDefault) { e.preventDefault(); } run(); });
  } else {
    els.go.addEventListener('click', run);
  }
  els.place.addEventListener('change', function () {
    var o = els.place.options[els.place.selectedIndex];
    if (!o || !o.value || o.value === 'custom') { return; }
    setInputs(parseFloat(o.getAttribute('data-lat')), parseFloat(o.getAttribute('data-lon')), o.getAttribute('data-time'));
  });
  [els.lat, els.lon].forEach(function (f) { if (f && f.addEventListener) { f.addEventListener('input', function () { setMark(parseFloat(els.lat.value), parseFloat(els.lon.value)); matchPreset(); }); } });
  /* a study plate is a place and a moment: a changed date or time leaves it, so the list shows what the fields hold */
  [els.date, els.time].forEach(function (f) {
    if (f && f.addEventListener) { ['input', 'change'].forEach(function (e) { f.addEventListener(e, matchPreset); }); }
  });
  Array.prototype.forEach.call(document.querySelectorAll('button.d-case'), function (b) {
    b.addEventListener('click', function () {
      setInputs(parseFloat(b.getAttribute('data-lat')), parseFloat(b.getAttribute('data-lon')), b.getAttribute('data-time'));
      run();
    });
  });
  if (els.map) {
    els.map.addEventListener('click', function (ev) {
      var r = els.map.getBoundingClientRect();
      if (!r.width || !r.height) { return; }
      var lon = (ev.clientX - r.left) / r.width * 360 - 180, lat = 90 - (ev.clientY - r.top) / r.height * 180;
      setInputs(Math.max(-90, Math.min(90, lat)), Math.max(-180, Math.min(180, lon)), null);
    });
  }
  /* the address carries the place and moment (and a section); a changed place or moment (typed, or Back) runs the
     dossier again, a changed section only moves to it */
  var lastHash = null;
  var HASH = /^#(lat=(-?\d{1,2}(?:\.\d{1,6})?)&lon=(-?\d{1,3}(?:\.\d{1,6})?)&t=(\d{4}-\d\d-\d\dT\d\d:\d\dZ)(?:&r=(\d{1,4}))?)(?:&section=([a-z]{2,12}))?$/;
  function fromHash() {
    var hs = root.location.hash || '';
    var h = HASH.exec(hs);
    if (!h) { return false; }
    var section = h[6] && own(SECTIONS, h[6]) ? h[6] : null;
    lastHash = hs;
    var key = '#' + h[1] + (h[5] ? '' : '&r=' + (els.radius.value || '100'));
    if (current && current === key) { if (section) { focusSection(section); } return true; }
    setInputs(Number(h[2]), Number(h[3]), h[4]);
    if (h[5] && [25, 50, 100, 200].indexOf(+h[5]) >= 0) { els.radius.value = h[5]; }
    run(section);
    return true;
  }
  if (root.addEventListener) {
    root.addEventListener('hashchange', function () {
      if ((root.location.hash || '') !== lastHash) { fromHash(); }
    });
  }
  if (!fromHash()) {
    /* no moment in the address: the first worked example is filled in (not run), never today's date, for which little is held */
    var first = document.querySelectorAll('button.d-case')[0];
    if (first) {
      setInputs(parseFloat(first.getAttribute('data-lat')), parseFloat(first.getAttribute('data-lon')), first.getAttribute('data-time'));
    }
    els.status.textContent = 'Choose a place and a moment, then open the dossier' +
      (first ? ' (the first worked example is filled in).' : '.');
  }
})(this);
