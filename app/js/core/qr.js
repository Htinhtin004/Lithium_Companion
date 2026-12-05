/* Lithium Companion - dependency-free QR Code encoder (ISO/IEC 18004), byte mode, versions 1-40.
 * Structure follows Project Nayuki's reference implementation (MIT licence). Used for the offline
 * emergency passport: any phone camera can read the plain-text summary without an app. */
(function (root, factory) {
  var mod = factory();
  root.LC = root.LC || {};
  root.LC.qr = mod;
  if (typeof module === 'object' && module.exports) module.exports = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ECC = { L: { ord: 0, bits: 1 }, M: { ord: 1, bits: 0 }, Q: { ord: 2, bits: 3 }, H: { ord: 3, bits: 2 } };
  var ECC_CODEWORDS_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
  ];
  var NUM_ERROR_CORRECTION_BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
  ];

  function getBit(x, i) { return ((x >>> i) & 1) !== 0; }

  function numRawDataModules(ver) {
    var result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      var numAlign = Math.floor(ver / 7) + 2;
      result -= (25 * numAlign - 10) * numAlign - 55;
      if (ver >= 7) result -= 36;
    }
    return result;
  }

  function numDataCodewords(ver, ecl) {
    return Math.floor(numRawDataModules(ver) / 8) - ECC_CODEWORDS_PER_BLOCK[ecl.ord][ver] * NUM_ERROR_CORRECTION_BLOCKS[ecl.ord][ver];
  }

  /** Maximum payload in bytes for byte mode (used by tests against the ISO capacity table). */
  function byteCapacity(ver, eclName) {
    var bits = numDataCodewords(ver, ECC[eclName]) * 8 - 4 - (ver < 10 ? 8 : 16);
    return Math.floor(bits / 8);
  }

  // Reed-Solomon over GF(2^8) with polynomial 0x11D
  function rsMultiply(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }
  function rsDivisor(degree) {
    var result = [];
    for (var i = 0; i < degree - 1; i++) result.push(0);
    result.push(1);
    var r = 1;
    for (var j = 0; j < degree; j++) {
      for (var k = 0; k < result.length; k++) {
        result[k] = rsMultiply(result[k], r);
        if (k + 1 < result.length) result[k] ^= result[k + 1];
      }
      r = rsMultiply(r, 0x02);
    }
    return result;
  }
  function rsRemainder(data, divisor) {
    var result = divisor.map(function () { return 0; });
    data.forEach(function (b) {
      var factor = b ^ result.shift();
      result.push(0);
      divisor.forEach(function (coef, i) { result[i] ^= rsMultiply(coef, factor); });
    });
    return result;
  }

  function utf8(str) {
    var out = [];
    var s = unescape(encodeURIComponent(str));
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return out;
  }

  function encode(text, eclName) {
    var ecl = ECC[eclName || 'M'];
    var data = utf8(text);
    var ver, capacityBits, dataUsedBits;
    for (ver = 1; ; ver++) {
      capacityBits = numDataCodewords(ver, ecl) * 8;
      dataUsedBits = 4 + (ver < 10 ? 8 : 16) + data.length * 8;
      if (dataUsedBits <= capacityBits) break;
      if (ver >= 40) throw new Error('Data too long for a QR code');
    }
    var bb = [];
    function append(val, len) { for (var i = len - 1; i >= 0; i--) bb.push((val >>> i) & 1); }
    append(0x4, 4);
    append(data.length, ver < 10 ? 8 : 16);
    data.forEach(function (b) { append(b, 8); });
    append(0, Math.min(4, capacityBits - bb.length));
    append(0, (8 - bb.length % 8) % 8);
    for (var pad = 0xEC; bb.length < capacityBits; pad ^= 0xEC ^ 0x11) append(pad, 8);
    var dataCodewords = [];
    while (dataCodewords.length * 8 < bb.length) dataCodewords.push(0);
    bb.forEach(function (b, i) { dataCodewords[i >>> 3] |= b << (7 - (i & 7)); });

    // split into blocks, add ECC, interleave
    var numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecl.ord][ver];
    var blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecl.ord][ver];
    var rawCodewords = Math.floor(numRawDataModules(ver) / 8);
    var numShortBlocks = numBlocks - rawCodewords % numBlocks;
    var shortBlockLen = Math.floor(rawCodewords / numBlocks);
    var blocks = [];
    var div = rsDivisor(blockEccLen);
    for (var i = 0, k = 0; i < numBlocks; i++) {
      var dat = dataCodewords.slice(k, k + shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1));
      k += dat.length;
      var ecc = rsRemainder(dat, div);
      if (i < numShortBlocks) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var allCodewords = [];
    for (var c = 0; c < blocks[0].length; c++) {
      blocks.forEach(function (block, j) {
        if (c !== shortBlockLen - blockEccLen || j >= numShortBlocks) allCodewords.push(block[c]);
      });
    }

    var size = ver * 4 + 17;
    var modules = [], isFunction = [];
    for (var y = 0; y < size; y++) { modules.push(new Array(size).fill(false)); isFunction.push(new Array(size).fill(false)); }
    function setF(x, y, dark) { modules[y][x] = dark; isFunction[y][x] = true; }

    // timing patterns
    for (var t = 0; t < size; t++) { setF(6, t, t % 2 === 0); setF(t, 6, t % 2 === 0); }
    // finder patterns
    function finder(x, y) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var dist = Math.max(Math.abs(dx), Math.abs(dy)), xx = x + dx, yy = y + dy;
        if (xx >= 0 && xx < size && yy >= 0 && yy < size) setF(xx, yy, dist !== 2 && dist !== 4);
      }
    }
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    // alignment patterns
    var alignPos = [];
    if (ver > 1) {
      var numAlign = Math.floor(ver / 7) + 2;
      var step = (ver === 32) ? 26 : Math.ceil((ver * 4 + 4) / (numAlign * 2 - 2)) * 2;
      alignPos = [6];
      for (var pos = size - 7; alignPos.length < numAlign; pos -= step) alignPos.splice(1, 0, pos);
    }
    alignPos.forEach(function (ay, ia) {
      alignPos.forEach(function (ax, ib) {
        if ((ia === 0 && ib === 0) || (ia === 0 && ib === alignPos.length - 1) || (ia === alignPos.length - 1 && ib === 0)) return;
        for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) setF(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      });
    });
    function drawFormat(mask) {
      var d = ecl.bits << 3 | mask, rem = d;
      for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var bits = (d << 10 | rem) ^ 0x5412;
      for (var a = 0; a <= 5; a++) setF(8, a, getBit(bits, a));
      setF(8, 7, getBit(bits, 6)); setF(8, 8, getBit(bits, 7)); setF(7, 8, getBit(bits, 8));
      for (var b = 9; b < 15; b++) setF(14 - b, 8, getBit(bits, b));
      for (var e = 0; e < 8; e++) setF(size - 1 - e, 8, getBit(bits, e));
      for (var f = 8; f < 15; f++) setF(8, size - 15 + f, getBit(bits, f));
      setF(8, size - 8, true);
    }
    drawFormat(0);
    if (ver >= 7) {
      var rem = ver;
      for (var vi = 0; vi < 12; vi++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
      var vbits = ver << 12 | rem;
      for (var bi = 0; bi < 18; bi++) {
        var bit = getBit(vbits, bi), ax2 = size - 11 + bi % 3, ay2 = Math.floor(bi / 3);
        setF(ax2, ay2, bit); setF(ay2, ax2, bit);
      }
    }
    // data placement (zigzag)
    var idx = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var jj = 0; jj < 2; jj++) {
          var xx = right - jj, upward = ((right + 1) & 2) === 0;
          var yy = upward ? size - 1 - vert : vert;
          if (!isFunction[yy][xx] && idx < allCodewords.length * 8) {
            modules[yy][xx] = getBit(allCodewords[idx >>> 3], 7 - (idx & 7));
            idx++;
          }
        }
      }
    }
    function applyMask(mask) {
      for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) {
        var inv;
        switch (mask) {
          case 0: inv = (x + y) % 2 === 0; break;
          case 1: inv = y % 2 === 0; break;
          case 2: inv = x % 3 === 0; break;
          case 3: inv = (x + y) % 3 === 0; break;
          case 4: inv = (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; break;
          case 5: inv = x * y % 2 + x * y % 3 === 0; break;
          case 6: inv = (x * y % 2 + x * y % 3) % 2 === 0; break;
          default: inv = ((x + y) % 2 + x * y % 3) % 2 === 0;
        }
        if (!isFunction[y][x] && inv) modules[y][x] = !modules[y][x];
      }
    }
    function penalty() {
      var result = 0, N1 = 3, N2 = 3, N3 = 40, N4 = 10;
      function finderPenaltyCount(h) {
        var n = h[1];
        var core = n > 0 && h[2] === n && h[3] === n * 3 && h[4] === n && h[5] === n;
        return (core && h[0] >= n * 4 && h[6] >= n ? 1 : 0) + (core && h[6] >= n * 4 && h[0] >= n ? 1 : 0);
      }
      function addHistory(len, h) { if (h[0] === 0) len += size; h.pop(); h.unshift(len); }
      function terminate(color, len, h) {
        if (color) { addHistory(len, h); len = 0; }
        len += size; addHistory(len, h);
        return finderPenaltyCount(h);
      }
      for (var y = 0; y < size; y++) {
        var color = false, run = 0, hist = [0, 0, 0, 0, 0, 0, 0];
        for (var x = 0; x < size; x++) {
          if (modules[y][x] === color) { run++; if (run === 5) result += N1; else if (run > 5) result++; }
          else { addHistory(run, hist); if (!color) result += finderPenaltyCount(hist) * N3; color = modules[y][x]; run = 1; }
        }
        result += terminate(color, run, hist) * N3;
      }
      for (var x2 = 0; x2 < size; x2++) {
        var color2 = false, run2 = 0, hist2 = [0, 0, 0, 0, 0, 0, 0];
        for (var y2 = 0; y2 < size; y2++) {
          if (modules[y2][x2] === color2) { run2++; if (run2 === 5) result += N1; else if (run2 > 5) result++; }
          else { addHistory(run2, hist2); if (!color2) result += finderPenaltyCount(hist2) * N3; color2 = modules[y2][x2]; run2 = 1; }
        }
        result += terminate(color2, run2, hist2) * N3;
      }
      for (var y3 = 0; y3 < size - 1; y3++) for (var x3 = 0; x3 < size - 1; x3++) {
        var cc = modules[y3][x3];
        if (cc === modules[y3][x3 + 1] && cc === modules[y3 + 1][x3] && cc === modules[y3 + 1][x3 + 1]) result += N2;
      }
      var dark = 0;
      modules.forEach(function (row) { row.forEach(function (m) { if (m) dark++; }); });
      var total = size * size;
      var kk = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
      result += kk * N4;
      return result;
    }
    var bestMask = 0, minPenalty = Infinity;
    for (var m = 0; m < 8; m++) {
      applyMask(m); drawFormat(m);
      var p = penalty();
      if (p < minPenalty) { bestMask = m; minPenalty = p; }
      applyMask(m);
    }
    applyMask(bestMask); drawFormat(bestMask);
    return { version: ver, size: size, mask: bestMask, modules: modules };
  }

  /** SVG markup with a 4-module quiet zone. */
  function toSvg(qr, opts) {
    opts = opts || {};
    var border = 4, dim = qr.size + border * 2, parts = [];
    for (var y = 0; y < qr.size; y++) for (var x = 0; x < qr.size; x++) {
      if (qr.modules[y][x]) parts.push('M' + (x + border) + ',' + (y + border) + 'h1v1h-1z');
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim + '" shape-rendering="crispEdges" role="img" aria-label="' +
      (opts.label || 'QR code') + '"><rect width="100%" height="100%" fill="#fff"/><path d="' + parts.join('') + '" fill="#000"/></svg>';
  }

  return { encode: encode, toSvg: toSvg, byteCapacity: byteCapacity, numRawDataModules: numRawDataModules };
});
