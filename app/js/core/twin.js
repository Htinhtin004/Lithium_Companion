/* Lithium Companion - "Lithium Twin": a small, explainable pharmacokinetic what-if model.
 *
 * One-compartment model with first-order absorption (prolonged-release tablet), dosed once daily.
 *   dA_gut/dt = -ka * A_gut            dA/dt = ka * A_gut - (CL / V) * A           C = A / V
 * Dose:       lithium carbonate mg x 2 / 73.89 = mmol lithium (Li2CO3 carries two lithium ions).
 * Volume:     V = 0.7 L/kg body weight (literature range 0.6-0.9 L/kg).
 * Clearance:  calibrated on the patient's last VALID 12-hour trough (bisection on steady state);
 *             without one, CL = 0.22 x eGFR x 0.06 L/h (lithium clearance is about 20-25 % of GFR).
 * Scenarios:  clearance multipliers from published interaction ranges (thiazide, ACE inhibitor,
 *             ARB, NSAID, dehydration, heat). Illustrative only - for teaching and shared
 *             decision-making, never for dosing. Every number is shown with its source.
 */
(function (root, factory) {
  var mod = factory(root);
  root.LC = root.LC || {};
  root.LC.twin = mod;
  if (typeof module === 'object' && module.exports) module.exports = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  var U = root.LC.util, F = root.LC.fhir;

  var MMOL_PER_MG = 2 / 73.89;
  var DT = 0.1; // hours per integration step
  var KA = 0.5; // 1/h, prolonged-release absorption
  var VD_PER_KG = 0.7;
  var FRACTION_OF_GFR = 0.22;

  var FACTORS = {
    thiazide: { factor: 0.70, en: 'Thiazide diuretic', de: 'Thiazid-Diuretikum', src: 'levels rise by about 25-40 %' },
    acei: { factor: 0.75, en: 'ACE inhibitor', de: 'ACE-Hemmer', src: 'levels rise by about 30 %, variable' },
    arb: { factor: 0.80, en: 'ARB (sartan)', de: 'Sartan', src: 'levels rise by about 20-30 %' },
    nsaid: { factor: 0.80, en: 'NSAID (e.g. ibuprofen)', de: 'NSAR (z. B. Ibuprofen)', src: 'levels rise by about 10-40 %' },
    dehydration: { factor: 0.80, en: 'Diarrhoea / vomiting / low fluids', de: 'Durchfall / Erbrechen / wenig Trinken', src: 'reduced GFR and sodium loss' },
    heat: { factor: 0.90, en: 'Heat wave (sweating)', de: 'Hitzewelle (Schwitzen)', src: 'sodium and water loss' }
  };

  function scenarioFactor(scenario) {
    var f = 1;
    Object.keys(FACTORS).forEach(function (k) { if (scenario && scenario[k]) f *= FACTORS[k].factor; });
    return f;
  }

  /** Simulate concentration (mmol/L). schedule(h) returns {cl, doseMmol} for the hour index. */
  function run(params, hours, schedule) {
    var gut = 0, amount = params.startAmount || 0, gutStart = params.startGut || 0;
    gut = gutStart;
    var out = [];
    var steps = Math.round(1 / DT);
    for (var h = 0; h < hours; h++) {
      var s = schedule(h);
      if (s.doseMmol) gut += s.doseMmol;
      out.push(amount / params.V);
      for (var i = 0; i < steps; i++) {
        var absorbed = gut * (1 - Math.exp(-KA * DT));
        gut -= absorbed;
        // exact decay for elimination within the step, absorbed mass added at mid-step
        var k = s.cl / params.V;
        amount = amount * Math.exp(-k * DT) + absorbed * Math.exp(-k * DT / 2);
      }
    }
    return { conc: out, amount: amount, gut: gut };
  }

  /** Steady-state state vector at dose time (after `days` of identical daily dosing). */
  function steadyState(V, cl, doseMmol, days) {
    var sim = run({ V: V }, (days || 12) * 24, function (h) { return { cl: cl, doseMmol: h % 24 === 0 ? doseMmol : 0 }; });
    return sim;
  }

  /** Steady-state concentration 12 h after the dose (the trough a lab should see). */
  function troughAtSteadyState(V, cl, doseMmol) {
    var ss = steadyState(V, cl, doseMmol, 20);
    var day = run({ V: V, startAmount: ss.amount, startGut: ss.gut }, 13, function (h) { return { cl: cl, doseMmol: h === 0 ? doseMmol : 0 }; });
    return day.conc[12];
  }

  /** Find the clearance that reproduces a measured steady-state trough. */
  function calibrate(measured, doseMg, weightKg) {
    var V = VD_PER_KG * weightKg, dose = doseMg * MMOL_PER_MG;
    var lo = 0.05, hi = 8;
    for (var i = 0; i < 40; i++) {
      var mid = (lo + hi) / 2;
      if (troughAtSteadyState(V, mid, dose) > measured) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /** Build the patient model from FHIR data. */
  function patientModel(store, pid) {
    var weightObs = F.latest(store, pid, F.loincCode('weight'));
    var weight = weightObs ? F.value(weightObs) : 70;
    var dose = F.currentDose(store, pid) || 800;
    var basis = [];
    var lithium = F.series(store, pid, F.loincCode('lithium')).filter(function (o) { return F.troughOf(o).status === 'valid-trough'; });
    var calibratedOn = null, cl, method;
    var statementDose = (function () {
      try { return F.lithiumStatement(store, pid).dosage[0].doseAndRate[0].doseQuantity.value; } catch (e) { return dose; }
    })();
    if (lithium.length) {
      calibratedOn = lithium[lithium.length - 1];
      cl = calibrate(F.value(calibratedOn), statementDose, weight);
      method = 'calibrated';
      basis.push('Observation/' + calibratedOn.id);
    } else {
      var egfr = F.latest(store, pid, F.loincCode('egfr'));
      var g = egfr ? F.value(egfr) : 90;
      cl = FRACTION_OF_GFR * g * 0.06;
      method = 'egfr';
      if (egfr) basis.push('Observation/' + egfr.id);
    }
    if (weightObs) basis.push('Observation/' + weightObs.id);
    return {
      weight: weight, V: VD_PER_KG * weight, clearance: cl, doseMg: dose, baseDoseMg: statementDose, method: method,
      calibratedOn: calibratedOn, basis: basis, target: F.goalRange(store, pid),
      halfLife: Math.LN2 * VD_PER_KG * weight / cl
    };
  }

  /** Forecast 14 days of a scenario starting now at steady state on the current dose. */
  function forecast(model, scenario, newDoseMg, days) {
    days = days || 14;
    var factor = scenarioFactor(scenario);
    var baseDose = model.doseMg * MMOL_PER_MG;
    var dose = (newDoseMg || model.doseMg) * MMOL_PER_MG;
    var ss = steadyState(model.V, model.clearance, baseDose, 20);
    var cl = model.clearance * factor;
    var sim = run({ V: model.V, startAmount: ss.amount, startGut: ss.gut }, days * 24 + 13, function (h) {
      return { cl: cl, doseMmol: h % 24 === 0 ? dose : 0 };
    });
    var troughs = [];
    for (var d = 0; d <= days; d++) troughs.push(sim.conc[d * 24 + 12]);
    var baseline = troughAtSteadyState(model.V, model.clearance, baseDose);
    function firstAbove(x) { for (var i = 0; i < troughs.length; i++) if (troughs[i] >= x) return i; return null; }
    var halfLife = Math.LN2 * model.V / cl;
    return {
      hourly: sim.conc.slice(0, days * 24 + 1), troughs: troughs, baseline: baseline,
      day7: troughs[Math.min(7, troughs.length - 1)], day14: troughs[troughs.length - 1],
      factor: factor, clearance: cl, halfLife: halfLife,
      steadyStateDays: Math.ceil(5 * halfLife / 24),
      recheckDays: Math.max(5, Math.min(7, Math.ceil(5 * halfLife / 24))),
      aboveTarget: firstAbove(model.target.high + 1e-9), above1: firstAbove(1.0), toxic: firstAbove(1.5),
      basis: model.basis, target: model.target
    };
  }

  return {
    FACTORS: FACTORS, MMOL_PER_MG: MMOL_PER_MG, VD_PER_KG: VD_PER_KG, FRACTION_OF_GFR: FRACTION_OF_GFR, KA: KA,
    scenarioFactor: scenarioFactor, troughAtSteadyState: troughAtSteadyState, calibrate: calibrate,
    patientModel: patientModel, forecast: forecast
  };
});
