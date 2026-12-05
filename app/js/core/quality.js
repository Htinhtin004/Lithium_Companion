/* Lithium Companion - clinic quality measure as a FHIR MeasureReport. Mirrors lcfhir/quality.py.
 * Standards: lithium level within 6 months (3 if high risk), eGFR and TSH within 6 months.
 * Baseline: UK primary-care audit, 30 % / 55 % / 50 % of patients met these standards. */
(function (root, factory) {
  var mod = factory(root);
  root.LC = root.LC || {};
  root.LC.quality = mod;
  if (typeof module === 'object' && module.exports) module.exports = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  var U = root.LC.util, F = root.LC.fhir, SEED = root.LC_SEED;

  var STANDARDS = [
    { id: 'lithium', key: 'lithium', baseline: 30, en: 'Lithium level within 6 months (3 if high risk)', de: 'Lithiumspiegel in 6 Monaten (3 bei hohem Risiko)' },
    { id: 'renal', key: 'egfr', baseline: 55, en: 'eGFR within 6 months', de: 'eGFR in 6 Monaten' },
    { id: 'thyroid', key: 'tsh', baseline: 50, en: 'TSH within 6 months', de: 'TSH in 6 Monaten' }
  ];

  function highRisk(store, pid, today) {
    var p = store.get('Patient/' + pid);
    if (U.age(p.birthDate, today) >= 65) return true;
    var egfr = F.latest(store, pid, F.loincCode('egfr'));
    if (egfr && F.value(egfr) < 60) return true;
    return F.activeDrugs(store, pid).some(function (m) { return !!F.interactingClass(F.atcOf(m)); });
  }

  function evaluate(store, today) {
    var pids = store.all('Patient').map(function (p) { return p.id; });
    var out = {};
    STANDARDS.forEach(function (s) {
      out[s.id] = pids.filter(function (pid) {
        var last = F.latest(store, pid, F.loincCode(s.key));
        if (!last) return false;
        var window = s.id === 'lithium' && highRisk(store, pid, today) ? 91 : 182;
        return U.dayDiff(U.parse(last.effectiveDateTime), today) <= window;
      });
    });
    return { pids: pids, met: out };
  }

  function measureReport(store, today) {
    var ev = evaluate(store, today);
    var den = ev.pids.length;
    return {
      resourceType: 'MeasureReport', id: 'lithium-monitoring-' + U.date(today), status: 'complete', type: 'summary',
      measure: SEED.base + '/Measure/lithium-monitoring', date: U.dateTime(new Date()),
      period: { start: U.date(U.addDays(today, -182)), end: U.date(today) },
      reporter: { reference: 'Organization/pia-potsdam' },
      group: STANDARDS.map(function (s) {
        var num = ev.met[s.id].length;
        return {
          id: s.id, code: F.cc(F.local('monitoring-standard'), s.en),
          population: [
            { code: F.cc(F.coding('measure_pop', 'denominator', 'Denominator')), count: den },
            { code: F.cc(F.coding('measure_pop', 'numerator', 'Numerator')), count: num }
          ],
          measureScore: F.qty(den ? U.round(100 * num / den, 1) : 0, '%')
        };
      })
    };
  }

  return { STANDARDS: STANDARDS, highRisk: highRisk, evaluate: evaluate, measureReport: measureReport };
});
