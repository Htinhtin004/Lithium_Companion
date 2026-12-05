/* Lithium Companion - small utilities shared by every module (browser and Node). */
(function (root, factory) {
  var mod = factory(root);
  root.LC = root.LC || {};
  root.LC.util = mod;
  if (typeof module === 'object' && module.exports) module.exports = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DAY = 86400000;

  function clone(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  /** Parse a FHIR date or dateTime. Date-only values become local midnight. */
  function parse(value) {
    if (!value) return null;
    if (value instanceof Date) return value;
    var m = /^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/.exec(value);
    if (m) return new Date(+m[1], m[2] ? +m[2] - 1 : 0, m[3] ? +m[3] : 1);
    var d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }

  function offset(d) {
    var mins = -d.getTimezoneOffset();
    var sign = mins >= 0 ? '+' : '-';
    mins = Math.abs(mins);
    return sign + pad(Math.floor(mins / 60)) + ':' + pad(mins % 60);
  }

  /** FHIR dateTime with the local UTC offset, seconds precision. */
  function dateTime(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' +
      pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + offset(d);
  }

  function date(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }

  function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }

  function addHours(d, h) { return new Date(d.getTime() + h * 3600000); }

  /** Whole calendar days from a to b (b - a), robust across DST changes. */
  function dayDiff(a, b) {
    return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / DAY);
  }

  function hoursBetween(a, b) { return (parse(b).getTime() - parse(a).getTime()) / 3600000; }

  function round(x, digits) {
    var f = Math.pow(10, digits || 0);
    return Math.round(x * f + (x >= 0 ? 1e-9 : -1e-9)) / f;
  }

  function age(birthDate, today) {
    var b = parse(birthDate), t = today || new Date();
    var a = t.getFullYear() - b.getFullYear();
    if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) a--;
    return a;
  }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  var counter = 0;
  function uid(prefix) {
    counter += 1;
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + counter.toString(36) +
      Math.floor(Math.random() * 1296).toString(36);
  }

  /** RFC 4122 version 4 UUID (crypto when available). */
  function uuid() {
    var c = (typeof crypto !== 'undefined' && crypto.getRandomValues) ? crypto : null;
    var b = new Array(16);
    for (var i = 0; i < 16; i++) b[i] = c ? c.getRandomValues(new Uint8Array(1))[0] : Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = b.map(function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  /** Stable JSON (sorted keys) for comparisons in tests. */
  function canonical(x) {
    if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']';
    if (x && typeof x === 'object') {
      return '{' + Object.keys(x).sort().map(function (k) { return JSON.stringify(k) + ':' + canonical(x[k]); }).join(',') + '}';
    }
    return JSON.stringify(x);
  }

  return {
    DAY: DAY, clone: clone, pad: pad, parse: parse, dateTime: dateTime, date: date, startOfDay: startOfDay,
    addDays: addDays, addHours: addHours, dayDiff: dayDiff, hoursBetween: hoursBetween, round: round,
    age: age, esc: esc, uid: uid, uuid: uuid, canonical: canonical, offset: offset
  };
});
