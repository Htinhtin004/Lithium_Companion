/* Lithium Companion - small accessible SVG charts (no library). */
(function (root) {
  'use strict';
  var U = root.LC.util;

  function scale(d0, d1, r0, r1) { return function (x) { return d1 === d0 ? (r0 + r1) / 2 : r0 + (x - d0) * (r1 - r0) / (d1 - d0); }; }
  function fmtDate(d, lang) { return d.toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-GB', { month: 'short', year: '2-digit' }); }
  function nice(v) { return Math.abs(v) >= 10 ? Math.round(v) : Math.round(v * 100) / 100; }

  /**
   * opts: { points:[{t:Date,v:number,cls:'ok'|'warn'|'bad'|'hollow',title}], band:{low,high}, lines:[{v,label,cls}],
   *         title, unit, lang, height, yMin, yMax }
   */
  function line(opts) {
    var W = 560, H = opts.height || 190, L = 44, R = 12, T = 14, B = 26;
    var pts = opts.points || [];
    var vals = pts.map(function (p) { return p.v; });
    [opts.band && opts.band.low, opts.band && opts.band.high].concat((opts.lines || []).map(function (l) { return l.v; }))
      .forEach(function (v) { if (typeof v === 'number') vals.push(v); });
    var yMin = opts.yMin !== undefined ? opts.yMin : Math.min.apply(null, vals);
    var yMax = opts.yMax !== undefined ? opts.yMax : Math.max.apply(null, vals);
    var pad = (yMax - yMin) * 0.12 || 1;
    if (opts.yMin === undefined) yMin -= pad;
    if (opts.yMax === undefined) yMax += pad;
    var times = pts.map(function (p) { return p.t.getTime(); });
    var t0 = Math.min.apply(null, times), t1 = Math.max.apply(null, times);
    if (!isFinite(t0)) { t0 = Date.now() - U.DAY * 30; t1 = Date.now(); }
    if (t0 === t1) { t0 -= U.DAY * 15; t1 += U.DAY * 15; }
    var x = scale(t0, t1, L, W - R), y = scale(yMin, yMax, H - B, T);
    var s = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + U.esc(opts.title || 'chart') + '">';
    if (opts.band) {
      var hi = opts.band.high !== undefined && opts.band.high !== null ? opts.band.high : yMax;
      var lo = opts.band.low !== undefined && opts.band.low !== null ? opts.band.low : yMin;
      s += '<rect class="band" x="' + L + '" y="' + y(hi).toFixed(1) + '" width="' + (W - L - R) + '" height="' + Math.max(0, y(lo) - y(hi)).toFixed(1) + '"/>';
    }
    for (var i = 0; i <= 4; i++) {
      var gv = yMin + (yMax - yMin) * i / 4;
      s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(gv).toFixed(1) + '" y2="' + y(gv).toFixed(1) + '"/>';
      s += '<text x="' + (L - 6) + '" y="' + (y(gv) + 3).toFixed(1) + '" text-anchor="end">' + nice(gv) + '</text>';
    }
    (opts.lines || []).forEach(function (l) {
      s += '<line class="ref ' + (l.cls || '') + '" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(l.v).toFixed(1) + '" y2="' + y(l.v).toFixed(1) + '"/>';
      s += '<text class="reflabel ' + (l.cls || '') + '" x="' + (W - R - 2) + '" y="' + (y(l.v) - 4).toFixed(1) + '" text-anchor="end">' + U.esc(l.label) + '</text>';
    });
    if (pts.length) {
      s += '<polyline class="series" points="' + pts.map(function (p) { return x(p.t.getTime()).toFixed(1) + ',' + y(p.v).toFixed(1); }).join(' ') + '"/>';
      pts.forEach(function (p) {
        s += '<circle class="pt ' + (p.cls || 'ok') + '" cx="' + x(p.t.getTime()).toFixed(1) + '" cy="' + y(p.v).toFixed(1) + '" r="4.5"><title>' + U.esc(p.title || '') + '</title></circle>';
      });
      var ticks = Math.min(5, pts.length);
      for (var k = 0; k < ticks; k++) {
        var tt = t0 + (t1 - t0) * (ticks === 1 ? 0.5 : k / (ticks - 1));
        s += '<text x="' + x(tt).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + U.esc(fmtDate(new Date(tt), opts.lang)) + '</text>';
      }
    } else {
      s += '<text x="' + (W / 2) + '" y="' + (H / 2) + '" text-anchor="middle">No data</text>';
    }
    return s + '</svg>';
  }

  /** Lithium Twin forecast: hourly curve, daily trough dots, target band, toxic line. */
  function twin(f, opts) {
    var W = 560, H = 210, L = 44, R = 12, T = 14, B = 26;
    var hours = f.hourly.length - 1;
    var maxV = Math.max(1.6, Math.max.apply(null, f.hourly) * 1.08);
    var x = scale(0, hours, L, W - R), y = scale(0, maxV, H - B, T);
    var s = '<svg class="chart twin" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Lithium Twin forecast">';
    s += '<rect class="band" x="' + L + '" y="' + y(f.target.high).toFixed(1) + '" width="' + (W - L - R) + '" height="' + (y(f.target.low) - y(f.target.high)).toFixed(1) + '"/>';
    [0, 0.5, 1.0, 1.5].forEach(function (v) {
      s += '<line class="grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '"/>';
      s += '<text x="' + (L - 6) + '" y="' + (y(v) + 3).toFixed(1) + '" text-anchor="end">' + v.toFixed(1) + '</text>';
    });
    s += '<line class="ref bad" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(1.5).toFixed(1) + '" y2="' + y(1.5).toFixed(1) + '"/>';
    s += '<text class="reflabel bad" x="' + (W - R - 2) + '" y="' + (y(1.5) - 4).toFixed(1) + '" text-anchor="end">' + U.esc(opts.toxicLabel || 'toxic 1.5') + '</text>';
    s += '<line class="ref base" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(f.baseline).toFixed(1) + '" y2="' + y(f.baseline).toFixed(1) + '"/>';
    var path = '';
    for (var h = 0; h <= hours; h++) path += (h ? ' ' : '') + x(h).toFixed(1) + ',' + y(f.hourly[h]).toFixed(1);
    s += '<polyline class="series thin" points="' + path + '"/>';
    f.troughs.forEach(function (v, d) {
      var hh = d * 24 + 12;
      if (hh > hours) return;
      var cls = v >= 1.5 ? 'bad' : v > f.target.high ? 'warn' : 'ok';
      s += '<circle class="pt ' + cls + '" cx="' + x(hh).toFixed(1) + '" cy="' + y(v).toFixed(1) + '" r="4"><title>Day ' + d + ': ' + v.toFixed(2) + ' mmol/L</title></circle>';
      if (d % 2 === 0) s += '<text x="' + x(hh).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle">' + (opts.dayLabel || 'd') + d + '</text>';
    });
    return s + '</svg>';
  }

  /** Horizontal bars: quality measure vs audit baseline. */
  function bars(items) {
    return '<div class="bars">' + items.map(function (it) {
      return '<div class="barrow"><div class="barlabel">' + U.esc(it.label) + '</div><div class="bartrack" role="img" aria-label="' +
        U.esc(it.label + ': ' + it.value + '% (baseline ' + it.baseline + '%)') + '"><div class="barfill" style="width:' + Math.max(0, Math.min(100, it.value)) +
        '%"></div><div class="barbase" style="left:' + it.baseline + '%" title="Audit baseline ' + it.baseline + '%"></div></div><div class="barval">' +
        Math.round(it.value) + '%</div></div>';
    }).join('') + '</div>';
  }

  root.LC.charts = { line: line, twin: twin, bars: bars };
})(typeof globalThis !== 'undefined' ? globalThis : this);
