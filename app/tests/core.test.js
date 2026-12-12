/* Lithium Companion - tests for the browser core. Runs in the browser (app/tests.html) and in Node
 * (tests/js/run-node.js, used by GitHub Actions). No test framework needed. */
(function (root) {
  'use strict';
  var LC = root.LC, U = LC.util, F = LC.fhir, R = LC.rules, TW = LC.twin, C = LC.consent, IPS = LC.ips, Q = LC.quality, QR = LC.qr;
  var SEED = root.LC_SEED;
  var tests = [];
  function test(name, fn) { tests.push({ name: name, fn: fn }); }
  function ok(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
  function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'expected equal') + ': got ' + JSON.stringify(a) + ', expected ' + JSON.stringify(b)); }
  function near(a, b, tol, msg) { if (!(Math.abs(a - b) <= tol)) throw new Error((msg || 'expected near') + ': got ' + a + ', expected ' + b + ' ± ' + tol); }

  // The seed is generated for SEED.demoToday; testing on that day keeps every expectation deterministic.
  var TODAY = U.parse(SEED.demoToday + 'T09:00:00+01:00');
  function fresh() { return F.seedStore(TODAY); }

  // ------------------------------------------------------------------ util
  test('util: dateTime has a timezone offset and date is ISO', function () {
    ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(U.dateTime(new Date())), U.dateTime(new Date()));
    ok(/^\d{4}-\d{2}-\d{2}$/.test(U.date(new Date())));
  });
  test('util: esc escapes HTML', function () { eq(U.esc('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;'); });
  test('util: dayDiff counts calendar days', function () { eq(U.dayDiff(U.parse('2026-12-01'), U.parse('2026-12-07')), 6); });

  // ------------------------------------------------------------------ terminology
  test('terminology: every LOINC/SNOMED/ICD-10-GM/ATC code in the seed is in the verified tables', function () {
    var known = {};
    function add(sys, table) { Object.keys(table).forEach(function (k) { known[sys + '|' + table[k][0]] = table[k][1]; }); }
    add(SEED.systems.loinc, SEED.loinc); add(SEED.systems.sct, SEED.sct); add(SEED.systems.icd10gm, SEED.icd10gm);
    Object.keys(SEED.atc).concat(Object.keys(SEED.atcClasses)).forEach(function (c) { known[SEED.systems.atc + '|' + c] = true; known[SEED.systems.atc_de + '|' + c] = true; });
    var unknown = [];
    JSON.stringify(SEED.resources, function (k, v) {
      if (v && typeof v === 'object' && typeof v.system === 'string' && typeof v.code === 'string') {
        var watched = [SEED.systems.loinc, SEED.systems.sct, SEED.systems.icd10gm, SEED.systems.atc, SEED.systems.atc_de].indexOf(v.system) >= 0;
        if (watched && !known[v.system + '|' + v.code]) unknown.push(v.system + '|' + v.code);
      }
      return v;
    });
    eq(unknown.length, 0, 'unknown codes ' + unknown.join(', '));
  });
  test('terminology: every Quantity uses a UCUM code from the project unit list', function () {
    var bad = [];
    JSON.stringify(SEED.resources, function (k, v) {
      if (v && typeof v === 'object' && typeof v.value === 'number' && v.unit !== undefined) {
        if (v.system !== SEED.systems.ucum || !(v.code in SEED.ucum) || v.code !== v.unit) bad.push(JSON.stringify(v));
      }
      return v;
    });
    eq(bad.length, 0, bad.slice(0, 3).join(' '));
  });
  test('terminology: ValueSets only contain codes of their declared system', function () {
    SEED.valueSets.forEach(function (vs) {
      vs.compose.include.forEach(function (inc) {
        inc.concept.forEach(function (c) { ok(F.describe(inc.system, c.code), vs.id + ': ' + inc.system + '|' + c.code + ' unknown'); });
      });
    });
  });

  // ------------------------------------------------------------------ seed and trough logic
  test('seed: rebasing keeps the story relative to today', function () {
    var s = F.seedStore(U.addDays(TODAY, 30));
    var li = F.latest(s, 'anna', F.loincCode('lithium'));
    eq(U.dayDiff(U.parse(li.effectiveDateTime), U.addDays(TODAY, 30)), 17);
    eq(s.get('Patient/anna').birthDate, fresh().get('Patient/anna').birthDate, 'birthDate must not move');
  });
  test('trough: 10-14 h after the dose is valid, otherwise outside window, no dose time is unknown', function () {
    eq(F.troughStatus('2026-12-06T20:00:00+01:00', '2026-12-07T08:00:00+01:00').status, 'valid-trough');
    eq(F.troughStatus('2026-12-06T20:00:00+01:00', '2026-12-07T12:30:00+01:00').status, 'outside-window');
    eq(F.troughStatus(null, '2026-12-07T08:00:00+01:00').status, 'timing-unknown');
  });
  test('trough: lithium Observation carries LOINC 29637-6 time of last dose and a trough-status component', function () {
    var o = F.lithiumLab('anna', 0.7, '2026-12-07T08:00:00+01:00', '2026-12-06T20:00:00+01:00', { low: 0.6, high: 0.8 });
    eq(o.code.coding[0].code, '14334-7');
    eq(o.valueQuantity.code, 'mmol/L');
    eq(o.component[0].code.coding[0].code, '29637-6');
    eq(o.component[1].valueQuantity.value, 12);
    eq(o.component[2].valueCodeableConcept.coding[0].code, 'valid-trough');
    eq(o.interpretation[0].coding[0].code, 'N');
    eq(F.lithiumLab('anna', 1.6, o.effectiveDateTime, null, { low: 0.6, high: 0.8 }).interpretation[0].coding[0].code, 'HH');
  });
  test('fhir: labResult builds a coded routine lab Observation with unit and range', function () {
    var o = F.labResult('anna', 'tsh', 5.1, '2026-12-07T08:00:00+01:00');
    eq(o.code.coding[0].code, '3016-3');
    eq(o.category[0].coding[0].code, 'laboratory');
    eq(o.valueQuantity.code, 'm[IU]/L');
    eq(o.interpretation[0].coding[0].code, 'H');
    eq(F.labResult('anna', 'egfr', 88, o.effectiveDateTime).interpretation[0].coding[0].code, 'N');
    eq(F.labResult('anna', 'calcium', 2.1, o.effectiveDateTime).interpretation[0].coding[0].code, 'L');
  });
  test('fhir: weightObs is a patient-reported vital sign in kg', function () {
    var o = F.weightObs('anna', 70.5, new Date());
    eq(o.code.coding[0].code, '29463-7');
    eq(o.category[0].coding[0].code, 'vital-signs');
    eq(o.valueQuantity.code, 'kg');
    eq(o.performer[0].reference, 'Patient/anna');
  });
  test('fhir: weight and temperature follow the German vital-sign profiles (LOINC + SNOMED CT)', function () {
    var w = F.weightObs('anna', 70.5, new Date());
    eq(w.meta.profile[0], 'http://fhir.de/StructureDefinition/observation-de-vitalsign-koerpergewicht');
    eq(w.code.coding[1].system + '|' + w.code.coding[1].code, 'http://snomed.info/sct|27113001');
    var t = F.temperatureObs('anna', 38.2, new Date());
    eq(t.meta.profile[0], 'http://fhir.de/StructureDefinition/observation-de-vitalsign-koerpertemperatur');
    eq(t.code.coding[1].code, '276885007');
  });
  test('fhir: BfArM ATC coding carries the version required by de.basisprofil.r4', function () {
    var a = F.administration('anna', 800, new Date());
    var de = a.medicationCodeableConcept.coding.filter(function (c) { return c.system === 'http://fhir.de/CodeSystem/bfarm/atc'; })[0];
    eq(de.version, '2026');
  });
  test('seed: Lena\'s latest level was not taken as a 12-hour trough', function () {
    eq(F.troughOf(F.latest(fresh(), 'lena', F.loincCode('lithium'))).status, 'outside-window');
  });

  // ------------------------------------------------------------------ rules
  test('rules: patient levels on the demo day', function () {
    var s = fresh();
    var expect = { anna: 'green', peter: 'amber', lena: 'amber', mehmet: 'amber', jonas: 'green' };
    Object.keys(expect).forEach(function (pid) { eq(R.evaluate(s, pid, { now: TODAY }).level, expect[pid], pid); });
  });
  test('rules: Peter gets the ACE inhibitor and kidney alerts with evidence', function () {
    var res = R.evaluate(fresh(), 'peter', { now: TODAY });
    var rules = res.alerts.map(function (a) { return a.rule; });
    ['R2', 'R8', 'R9'].forEach(function (r) { ok(rules.indexOf(r) >= 0, r + ' missing in ' + rules); });
    res.alerts.forEach(function (a) { ok(a.evidence.length > 0, a.rule + ' has no evidence'); });
  });
  test('rules: a heatwave alone is amber, heat + diarrhoea + tremor is red', function () {
    var s = fresh();
    eq(R.evaluate(s, 'anna', { now: TODAY, heat: { maxTemp: 33 } }).level, 'amber');
    var day = U.date(TODAY);
    s.put(F.symptomObs('anna', 'diarrhea', day)); s.put(F.symptomObs('anna', 'tremor', day));
    var res = R.evaluate(s, 'anna', { now: TODAY, heat: { maxTemp: 33 } });
    eq(res.level, 'red');
    var ra = F.riskAssessment('anna', res, TODAY);
    eq(ra.prediction[0].qualitativeRisk.coding[0].code, 'high');
    ok(ra.basis.length >= 2, 'RiskAssessment.basis lists the evidence');
  });
  test('rules: a level of 1.5 mmol/L or more is red', function () {
    var s = fresh();
    var dose = F.lastDose(s, 'anna');
    s.put(F.lithiumLab('anna', 1.6, U.dateTime(U.addHours(U.parse(dose.effectiveDateTime), 12)), dose.effectiveDateTime, F.goalRange(s, 'anna')));
    eq(R.evaluate(s, 'anna', { now: TODAY }).level, 'red');
  });

  // ------------------------------------------------------------------ Lithium Twin
  test('twin: calibrated model reproduces Anna\'s measured trough', function () {
    var m = TW.patientModel(fresh(), 'anna');
    eq(m.method, 'calibrated');
    near(TW.forecast(m, {}).baseline, 0.72, 0.005);
    near(TW.forecast(m, {}).day7, 0.72, 0.01, 'no change keeps steady state');
  });
  test('twin: NSAID raises and a lower dose lowers the forecast', function () {
    var m = TW.patientModel(fresh(), 'anna');
    var nsaid = TW.forecast(m, { nsaid: true });
    ok(nsaid.day7 > 0.85 && nsaid.day7 < 0.95, 'NSAID day 7 ' + nsaid.day7);
    near(TW.forecast(m, {}, 600).day7, 0.54, 0.02, '600 mg');
    near(TW.scenarioFactor({ nsaid: true, heat: true }), 0.72, 1e-9);
  });
  test('twin: without a valid trough the model falls back to eGFR', function () {
    var s = fresh();
    F.series(s, 'jonas', F.loincCode('lithium')).forEach(function (o) { s.remove('Observation/' + o.id); });
    var m = TW.patientModel(s, 'jonas');
    eq(m.method, 'egfr');
    ok(m.clearance > 0.3 && m.clearance < 3, 'plausible clearance ' + m.clearance);
  });

  // ------------------------------------------------------------------ consent
  test('consent: JS builder equals the Python-generated seed Consent', function () {
    var seeded = SEED.resources.filter(function (r) { return r.resourceType === 'Consent' && r.id === 'anna-consent'; })[0];
    var c = U.clone(seeded); delete c.meta;
    eq(U.canonical(C.build('anna', null, seeded.dateTime)), U.canonical(c));
  });
  test('consent: role decisions follow Anna\'s choices', function () {
    var s = fresh(), consent = s.get('Consent/anna-consent');
    var cond = s.forPatient('anna', 'Condition')[0];
    var li = F.latest(s, 'anna', F.loincCode('lithium'));
    var mood = s.forPatient('anna', 'Observation').filter(function (o) { return F.hasCode(o, 'mood-rating'); })[0];
    ok(C.allows(consent, 'psychiatrist', cond), 'psychiatrist sees diagnosis');
    ok(!C.allows(consent, 'pharmacist', cond), 'pharmacy does not see diagnosis by default');
    ok(C.allows(consent, 'pharmacist', li), 'pharmacy sees lithium level');
    ok(C.allows(consent, 'emergency', cond), 'emergency sees diagnosis by default');
    ok(mood && !C.allows(consent, 'gp', mood), 'GP does not see mood diary by default');
    ok(!C.allows(consent, 'trusted', li), 'trusted person sees no labs');
    var changed = C.build('anna', { pharmacyDiagnosis: true, gpMood: true });
    ok(C.allows(changed, 'pharmacist', cond) && C.allows(changed, 'gp', mood), 'toggles take effect');
    eq(C.parse(changed).pharmacyDiagnosis, true);
    ok(C.scopes(consent, 'pharmacist').indexOf('patient/Patient.r') === 0);
  });

  // ------------------------------------------------------------------ IPS
  test('IPS: full Lithium Passport passes every structural check', function () {
    var b = IPS.build(fresh(), 'anna');
    IPS.check(b).forEach(function (c) { ok(c.ok, c.label); });
    ok(b.entry.some(function (e) { return e.resource.resourceType === 'Condition'; }), 'Condition included');
    eq(b.entry[0].resource.type.coding[0].code, '60591-5');
  });
  test('IPS: diagnosis-withheld variant has no trace of the diagnosis', function () {
    var b = IPS.build(fresh(), 'anna', { withholdDiagnosis: true });
    IPS.check(b).forEach(function (c) { ok(c.ok, c.label); });
    eq(IPS.diagnosisLeaks(b).length, 0, 'leaks ' + IPS.diagnosisLeaks(b).join(','));
    var problems = b.entry[0].resource.section.filter(function (s) { return s.code.coding[0].code === '11450-4'; })[0];
    eq(problems.emptyReason.coding[0].code, 'withheld');
  });

  // ------------------------------------------------------------------ quality
  test('quality: MeasureReport scores on the demo day are 80 / 80 / 60 %', function () {
    var mr = Q.measureReport(fresh(), TODAY);
    eq(mr.group.map(function (g) { return g.measureScore.value; }).join('/'), '80/80/60');
    eq(mr.group[0].population[0].count, 5);
  });

  // ------------------------------------------------------------------ store / transaction
  test('store: transaction Bundle uses PUT with resource URLs', function () {
    var t = fresh().toTransaction();
    eq(t.type, 'transaction');
    ok(t.entry.every(function (e) { return e.request.method === 'PUT' && e.request.url === e.resource.resourceType + '/' + e.resource.id; }));
  });

  // ------------------------------------------------------------------ QR code
  var ISO_BYTE_CAPACITY = {
    L: [17, 32, 53, 78, 106, 134, 154, 192, 230, 271], M: [14, 26, 42, 62, 84, 106, 122, 152, 180, 213],
    Q: [11, 20, 32, 46, 60, 74, 86, 108, 130, 151], H: [7, 14, 24, 34, 44, 58, 64, 84, 98, 119]
  };
  test('QR: byte capacities match the ISO/IEC 18004 table (versions 1-10 and 40)', function () {
    Object.keys(ISO_BYTE_CAPACITY).forEach(function (ecl) {
      ISO_BYTE_CAPACITY[ecl].forEach(function (cap, i) { eq(QR.byteCapacity(i + 1, ecl), cap, ecl + ' v' + (i + 1)); });
    });
    eq(QR.byteCapacity(40, 'L'), 2953); eq(QR.byteCapacity(40, 'M'), 2331); eq(QR.byteCapacity(40, 'Q'), 1663); eq(QR.byteCapacity(40, 'H'), 1273);
  });

  /* Independent mini decoder (written from the ISO/IEC 18004 rules, not from qr.js): reads and
   * BCH-checks format/version information, removes the mask, reads the zig-zag bit stream,
   * de-interleaves the blocks, checks every Reed-Solomon syndrome is zero and parses byte mode. */
  var ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
    11: [6, 30, 54], 12: [6, 32, 58], 13: [6, 34, 62], 14: [6, 26, 46, 66], 15: [6, 26, 48, 70], 16: [6, 26, 50, 74], 17: [6, 30, 54, 78],
    18: [6, 30, 56, 82], 19: [6, 30, 58, 86], 20: [6, 34, 62, 90] };
  // [ECC codewords per block, number of blocks] for level M, versions 1-20 (ISO table 9)
  var M_BLOCKS = { 1: [10, 1], 2: [16, 1], 3: [26, 1], 4: [18, 2], 5: [24, 2], 6: [16, 4], 7: [18, 4], 8: [22, 4], 9: [22, 5], 10: [26, 5],
    11: [30, 5], 12: [22, 8], 13: [22, 9], 14: [24, 9], 15: [24, 10], 16: [28, 10], 17: [28, 11], 18: [26, 13], 19: [26, 14], 20: [26, 16] };
  function bch(value, poly, bits) {
    var rem = value << bits;
    for (var i = 31; i >= bits; i--) if ((rem >>> i) & 1) rem ^= poly << (i - bits);
    return rem;
  }
  function gfMul(a, b) { var r = 0; while (b) { if (b & 1) r ^= a; a <<= 1; if (a & 0x100) a ^= 0x11D; b >>= 1; } return r; }
  function decode(qr) {
    var m = qr.modules, n = m.length, ver = (n - 17) / 4;
    function mod(x, y) { return m[y][x] ? 1 : 0; }
    var fmt = 0, k;
    for (k = 0; k <= 5; k++) fmt |= mod(8, k) << k;
    fmt |= mod(8, 7) << 6; fmt |= mod(8, 8) << 7; fmt |= mod(7, 8) << 8;
    for (k = 9; k < 15; k++) fmt |= mod(14 - k, 8) << k;
    var fmt2 = 0;
    for (k = 0; k < 8; k++) fmt2 |= mod(n - 1 - k, 8) << k;
    for (k = 8; k < 15; k++) fmt2 |= mod(8, n - 15 + k) << k;
    eq(fmt, fmt2, 'both format copies agree');
    var raw = fmt ^ 0x5412, data5 = raw >>> 10;
    eq(raw & 0x3FF, bch(data5, 0x537, 10), 'format BCH');
    eq(data5 >>> 3, 0, 'error correction level M (bits 00)');
    var mask = data5 & 7;
    eq(mod(8, n - 8), 1, 'dark module');
    if (ver >= 7) {
      var v = 0;
      for (k = 0; k < 18; k++) v |= mod(n - 11 + k % 3, Math.floor(k / 3)) << k;
      eq(v >>> 12, ver, 'version information'); eq(v & 0xFFF, bch(ver, 0x1F25, 12), 'version BCH');
    }
    var fn = [];
    for (var y = 0; y < n; y++) { fn.push([]); for (var x = 0; x < n; x++) fn[y].push(false); }
    function mark(x0, y0, w, h) { for (var yy = y0; yy < y0 + h; yy++) for (var xx = x0; xx < x0 + w; xx++) if (xx >= 0 && yy >= 0 && xx < n && yy < n) fn[yy][xx] = true; }
    mark(0, 0, 9, 9); mark(n - 8, 0, 8, 9); mark(0, n - 8, 9, 8);
    mark(6, 0, 1, n); mark(0, 6, n, 1);
    var al = ALIGN[ver];
    al.forEach(function (ay, i) { al.forEach(function (ax, j) {
      if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) return;
      mark(ax - 2, ay - 2, 5, 5);
    }); });
    if (ver >= 7) { mark(n - 11, 0, 3, 6); mark(0, n - 11, 6, 3); }
    var MASKS = [function (x, y) { return (x + y) % 2 === 0; }, function (x, y) { return y % 2 === 0; }, function (x) { return x % 3 === 0; },
      function (x, y) { return (x + y) % 3 === 0; }, function (x, y) { return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; },
      function (x, y) { return x * y % 2 + x * y % 3 === 0; }, function (x, y) { return (x * y % 2 + x * y % 3) % 2 === 0; },
      function (x, y) { return ((x + y) % 2 + x * y % 3) % 2 === 0; }];
    var bits = [];
    for (var right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < n; vert++) for (var jj = 0; jj < 2; jj++) {
        var cx = right - jj, up = ((right + 1) & 2) === 0, cy = up ? n - 1 - vert : vert;
        if (!fn[cy][cx]) bits.push(mod(cx, cy) ^ (MASKS[mask](cx, cy) ? 1 : 0));
      }
    }
    var total = Math.floor(bits.length / 8), cw = [];
    for (k = 0; k < total; k++) { var b = 0; for (var t = 0; t < 8; t++) b = b << 1 | bits[k * 8 + t]; cw.push(b); }
    var eccLen = M_BLOCKS[ver][0], nb = M_BLOCKS[ver][1];
    var shortLen = Math.floor(total / nb), numShort = nb - total % nb;
    var blocks = [];
    for (k = 0; k < nb; k++) blocks.push([]);
    var p = 0, maxData = shortLen - eccLen + (numShort < nb ? 1 : 0);
    for (var c = 0; c < maxData; c++) for (k = 0; k < nb; k++) { if (c < shortLen - eccLen + (k < numShort ? 0 : 1)) blocks[k].push(cw[p++]); }
    for (c = 0; c < eccLen; c++) for (k = 0; k < nb; k++) blocks[k].push(cw[p++]);
    eq(p, total, 'all codewords consumed');
    var dataBytes = [];
    blocks.forEach(function (blk, bi) {
      for (var i = 0, root = 1; i < eccLen; i++, root = gfMul(root, 2)) {
        var s = 0;
        blk.forEach(function (val) { s = gfMul(s, root) ^ val; });
        eq(s, 0, 'Reed-Solomon syndrome ' + i + ' of block ' + bi);
      }
      dataBytes = dataBytes.concat(blk.slice(0, blk.length - eccLen));
    });
    var bitPos = 0;
    function read(len) { var v = 0; for (var i = 0; i < len; i++, bitPos++) v = v << 1 | ((dataBytes[bitPos >> 3] >>> (7 - (bitPos & 7))) & 1); return v; }
    eq(read(4), 4, 'byte mode indicator');
    var count = read(ver < 10 ? 8 : 16), out = [];
    for (k = 0; k < count; k++) out.push(read(8));
    return { version: ver, mask: mask, bytes: out };
  }
  function utf8(s) { return Array.prototype.map.call(unescape(encodeURIComponent(s)), function (ch) { return ch.charCodeAt(0); }); }
  test('QR: independent decoder reads back short, long and non-ASCII payloads (versions 1-13)', function () {
    ['Li', 'LITHIUM PASSPORT', 'Lithium 0,72 mmol/l – Müller, Größe ✓', new Array(120).join('ab'), new Array(80).join('Lithium ')].forEach(function (text) {
      var qr = QR.encode(text, 'M');
      var d = decode(qr);
      eq(JSON.stringify(d.bytes), JSON.stringify(utf8(text)), 'payload of v' + d.version);
    });
  });
  test('QR: the Lithium Passport payload fits and decodes', function () {
    var text = 'LITHIUM-PASS (HL7 IPS)\nAnna Muster *1992-03-14 KVNR A123456780\nLITHIUM 800 mg/Tag/day (ATC N05AN01)\n' +
      'Spiegel/Level 0.72 mmol/L 2026-11-20 (valid-trough)\nZiel/Target 0.6-0.8; toxisch/toxic >=1.5 mmol/L\n' +
      'MEIDEN/AVOID: NSAR/NSAID, ACE-Hemmer/ACEi, Sartane/ARB, Thiazide\nIntox: Lithium stop, Spiegel/level + U&E\n' +
      'Diagnose/Diagnosis: ICD-10-GM F31.7\nAllergien/Allergies: keine/none\nNotfall/Emergency: Ben Muster +49 331 0000000\nStand/Created 2026-12-07';
    var d = decode(QR.encode(text, 'M'));
    ok(d.version <= 16, 'version ' + d.version);
    eq(JSON.stringify(d.bytes), JSON.stringify(utf8(text)));
  });

  // ------------------------------------------------------------------ runner
  function run(report) {
    var passed = 0, failed = [];
    tests.forEach(function (t) {
      try { t.fn(); passed++; report(true, t.name); } catch (e) { failed.push(t.name); report(false, t.name, e); }
    });
    return { passed: passed, failed: failed, total: tests.length };
  }
  root.LC_TESTS = { run: run, tests: tests };
  if (typeof module === 'object' && module.exports) module.exports = root.LC_TESTS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
