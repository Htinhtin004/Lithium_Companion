/* Lithium Companion - terminology helpers, in-browser FHIR store, resource builders and queries.
 * Codes come from LC_SEED (generated from lcfhir/terminology.py), so browser and server always agree. */
(function (root, factory) {
  var mod = factory(root);
  root.LC = root.LC || {};
  root.LC.fhir = mod;
  if (typeof module === 'object' && module.exports) module.exports = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  var U = root.LC.util;
  var SEED = root.LC_SEED;
  var S = SEED.systems;

  // ---------------------------------------------------------------- terminology
  function coding(sysKey, code, display) {
    var c = { system: S[sysKey], code: code };
    if (display) c.display = display;
    return c;
  }
  function loinc(key) { var e = SEED.loinc[key]; if (!e) throw new Error('unknown LOINC key ' + key); return coding('loinc', e[0], e[1]); }
  function sct(key) { var e = SEED.sct[key]; if (!e) throw new Error('unknown SNOMED key ' + key); return coding('sct', e[0], e[1]); }
  function local(code) {
    for (var i = 0; i < SEED.local.length; i++) if (SEED.local[i].code === code) return coding('lc', code, SEED.local[i].display);
    throw new Error('unknown local code ' + code);
  }
  function atc(code) { return coding('atc', code, SEED.atc[code] || SEED.atcClasses[code]); }
  /** BfArM ATC Coding; de.basisprofil.r4 CodingATC requires a version. */
  function atcDe(code) { var c = coding('atc_de', code, SEED.atcDe[code]); c.version = SEED.atcDeVersion; return c; }
  /** Vital sign coded with LOINC + SNOMED CT and tagged with the German vital-sign profile. */
  function vitalObs(id, pid, key, at) {
    var o = obsBase(id, pid, 'vital-signs', cc([loinc(key), sct(SEED.vitalSct[key])]), U.dateTime(at), true);
    return Object.assign({ resourceType: o.resourceType, id: o.id, meta: { profile: [SEED.profiles[key]] } }, o);
  }
  function cc(codings, text) { var o = { coding: [].concat(codings) }; if (text) o.text = text; return o; }
  function qty(value, unit) {
    if (!(unit in SEED.ucum)) throw new Error('unit not in UCUM list: ' + unit);
    return { value: value, unit: unit, system: S.ucum, code: unit };
  }
  function ref(type, id, display) { var r = { reference: type + '/' + id }; if (display) r.display = display; return r; }
  function loincCode(key) { return SEED.loinc[key][0]; }
  function sctCode(key) { return SEED.sct[key][0]; }

  var LITHIUM_MED = {
    coding: [sct('lithium_400_pr'), atc('N05AN01'), atcDe('N05AN01')],
    text: 'Lithium carbonate 400 mg prolonged-release tablet'
  };

  /** Displays for any coded value in the project (for the "code lens"). */
  function describe(system, code) {
    var tables = [['loinc', SEED.loinc], ['sct', SEED.sct], ['icd10gm', SEED.icd10gm]];
    for (var t = 0; t < tables.length; t++) {
      if (system === S[tables[t][0]]) {
        var tab = tables[t][1];
        for (var k in tab) if (tab[k][0] === code) return tab[k][1];
      }
    }
    if (system === S.atc || system === S.atc_de) return SEED.atc[code] || SEED.atcClasses[code] || null;
    if (system === S.ucum) return SEED.ucum[code] || null;
    if (system === S.lc) { for (var i = 0; i < SEED.local.length; i++) if (SEED.local[i].code === code) return SEED.local[i].display; }
    return null;
  }

  function systemLabel(system) {
    var labels = {};
    labels[S.loinc] = 'LOINC'; labels[S.sct] = 'SNOMED CT'; labels[S.ucum] = 'UCUM'; labels[S.atc] = 'ATC';
    labels[S.atc_de] = 'ATC (BfArM)'; labels[S.icd10gm] = 'ICD-10-GM'; labels[S.lc] = 'Local';
    labels[S.kvid] = 'KVNR';
    return labels[system] || system.replace(/^https?:\/\//, '').replace('terminology.hl7.org/CodeSystem/', 'HL7 ');
  }

  // ---------------------------------------------------------------- rebase
  var DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/;
  /** Shift every full date/dateTime string by delta days (birthDate excluded). Mirrors lcfhir/model.py. */
  function rebase(node, delta, key) {
    if (Array.isArray(node)) return node.map(function (v) { return rebase(v, delta, key); });
    if (node && typeof node === 'object') {
      var out = {};
      Object.keys(node).forEach(function (k) { out[k] = rebase(node[k], delta, k); });
      return out;
    }
    if (typeof node === 'string' && delta && key !== 'birthDate') {
      var m = DATE_PREFIX.exec(node);
      if (m) {
        var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
        d.setUTCDate(d.getUTCDate() + delta);
        return d.toISOString().slice(0, 10) + node.slice(10);
      }
    }
    return node;
  }

  // ---------------------------------------------------------------- store
  function Store(resources) {
    this.map = {};
    this.order = [];
    this.wire = [];
    this.listeners = [];
    var self = this;
    (resources || []).forEach(function (r) { self.put(r, { silent: true }); });
  }
  Store.prototype.key = function (r) { return r.resourceType + '/' + r.id; };
  Store.prototype.put = function (res, opts) {
    opts = opts || {};
    var key = this.key(res);
    var prev = this.map[key];
    var copy = U.clone(res);
    copy.meta = copy.meta || {};
    copy.meta.versionId = String(prev && prev.meta && prev.meta.versionId ? +prev.meta.versionId + 1 : 1);
    copy.meta.lastUpdated = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    if (!prev) this.order.push(key);
    this.map[key] = copy;
    if (!opts.silent) {
      this.wire.unshift({ time: new Date(), method: prev ? 'PUT' : 'POST', key: key, actor: opts.actor || 'Patient app', note: opts.note || '' });
      if (this.wire.length > 60) this.wire.length = 60;
      this.emit(key);
    }
    return copy;
  };
  Store.prototype.get = function (key) { return this.map[key] || null; };
  Store.prototype.remove = function (key) {
    if (!this.map[key]) return false;
    delete this.map[key];
    this.order = this.order.filter(function (k) { return k !== key; });
    this.emit(key);
    return true;
  };
  Store.prototype.all = function (type) {
    var self = this;
    return this.order.map(function (k) { return self.map[k]; }).filter(function (r) { return !type || r.resourceType === type; });
  };
  Store.prototype.forPatient = function (pid, type) {
    return this.all(type).filter(function (r) { return patientOf(r) === pid; });
  };
  Store.prototype.on = function (fn) { this.listeners.push(fn); };
  Store.prototype.emit = function (key) { this.listeners.forEach(function (fn) { fn(key); }); };
  Store.prototype.log = function (method, key, actor, note) {
    this.wire.unshift({ time: new Date(), method: method, key: key, actor: actor || '', note: note || '' });
    if (this.wire.length > 60) this.wire.length = 60;
  };
  Store.prototype.toTransaction = function () {
    return {
      resourceType: 'Bundle', type: 'transaction',
      entry: this.all().map(function (r) {
        var res = U.clone(r); delete res.meta.versionId; delete res.meta.lastUpdated;
        if (!Object.keys(res.meta).length) delete res.meta;
        return { fullUrl: SEED.base + '/' + r.resourceType + '/' + r.id, resource: res,
          request: { method: 'PUT', url: r.resourceType + '/' + r.id } };
      })
    };
  };

  function patientOf(r) {
    if (r.resourceType === 'Patient') return r.id;
    var keys = ['subject', 'patient'];
    for (var i = 0; i < keys.length; i++) {
      var ref = r[keys[i]] && r[keys[i]].reference;
      if (ref && ref.indexOf('Patient/') === 0) return ref.slice(8);
    }
    return null;
  }

  /** Load the generated seed, shifted so that the demo's "today" is the real today. */
  function seedStore(today) {
    var anchor = U.parse(SEED.demoToday);
    var delta = U.dayDiff(anchor, today || new Date());
    return new Store(SEED.resources.map(function (r) { return rebase(r, delta); }));
  }

  // ---------------------------------------------------------------- queries
  function codesOf(concept) { return ((concept && concept.coding) || []).map(function (c) { return c.code; }); }
  function hasCode(res, code) { return codesOf(res.code).indexOf(code) >= 0; }
  function when(res) {
    return res.effectiveDateTime || res.occurrenceDateTime || res.authoredOn || res.identifiedDateTime ||
      res.recorded || res.issued || res.dateTime || (res.effectivePeriod && res.effectivePeriod.start) || '';
  }
  function byTime(a, b) {
    var ta = U.parse(when(a)), tb = U.parse(when(b));
    return (ta ? ta.getTime() : 0) - (tb ? tb.getTime() : 0);
  }
  function series(store, pid, code) {
    return store.forPatient(pid, 'Observation').filter(function (o) { return hasCode(o, code) && o.status !== 'entered-in-error'; }).sort(byTime);
  }
  function latest(store, pid, code) { var s = series(store, pid, code); return s.length ? s[s.length - 1] : null; }
  function value(obs) {
    if (!obs) return null;
    if (obs.valueQuantity) return obs.valueQuantity.value;
    if ('valueInteger' in obs) return obs.valueInteger;
    if ('valueBoolean' in obs) return obs.valueBoolean;
    return null;
  }
  function component(obs, code) {
    var comps = (obs && obs.component) || [];
    for (var i = 0; i < comps.length; i++) if (codesOf(comps[i].code).indexOf(code) >= 0) return comps[i];
    return null;
  }
  function troughOf(obs) {
    var c = component(obs, 'trough-status');
    var h = component(obs, 'hours-since-last-dose');
    var d = component(obs, loincCode('time_last_dose'));
    return {
      status: c ? c.valueCodeableConcept.coding[0].code : 'timing-unknown',
      hours: h ? h.valueQuantity.value : null,
      lastDose: d ? d.valueDateTime : null
    };
  }
  function lastDose(store, pid, before) {
    var limit = before ? U.parse(before).getTime() : Infinity;
    var doses = store.forPatient(pid, 'MedicationAdministration').filter(function (m) {
      return m.status === 'completed' && U.parse(m.effectiveDateTime).getTime() <= limit;
    }).sort(byTime);
    return doses.length ? doses[doses.length - 1] : null;
  }
  function goalRange(store, pid) {
    var g = store.get('Goal/' + pid + '-goal');
    try {
      var r = g.target[0].detailRange;
      return { low: r.low.value, high: r.high.value };
    } catch (e) { return { low: 0.6, high: 0.8 }; }
  }
  function lithiumStatement(store, pid) {
    return store.forPatient(pid, 'MedicationStatement').filter(function (m) {
      return m.status === 'active' && codesOf(m.medicationCodeableConcept).indexOf('N05AN01') >= 0;
    })[0] || null;
  }
  /** Current lithium daily dose in mg: newest active MedicationRequest wins over the statement. */
  function currentDose(store, pid) {
    var reqs = store.forPatient(pid, 'MedicationRequest').filter(function (m) {
      return m.status === 'active' && codesOf(m.medicationCodeableConcept).indexOf('N05AN01') >= 0;
    }).sort(byTime);
    try {
      if (reqs.length) return reqs[reqs.length - 1].dosageInstruction[0].doseAndRate[0].doseQuantity.value;
      return lithiumStatement(store, pid).dosage[0].doseAndRate[0].doseQuantity.value;
    } catch (e) { return null; }
  }
  function doseTime(store, pid) {
    try { return lithiumStatement(store, pid).dosage[0].timing.repeat.timeOfDay[0].slice(0, 5); } catch (e) { return '20:00'; }
  }
  function activeDrugs(store, pid) {
    return store.forPatient(pid).filter(function (r) {
      return (r.resourceType === 'MedicationStatement' || r.resourceType === 'MedicationRequest') && r.status === 'active';
    });
  }
  function atcOf(res) {
    var cs = (res.medicationCodeableConcept && res.medicationCodeableConcept.coding) || [];
    for (var i = 0; i < cs.length; i++) if (cs[i].system === S.atc) return cs[i].code;
    return null;
  }
  function interactingClass(atcCode) {
    if (!atcCode) return null;
    var classes = Object.keys(SEED.atcClasses);
    for (var i = 0; i < classes.length; i++) if (atcCode.indexOf(classes[i]) === 0) return classes[i];
    return null;
  }
  function name(patient) {
    var n = (patient && patient.name && patient.name[0]) || {};
    return ((n.given || []).join(' ') + ' ' + (n.family || '')).trim();
  }
  function text(concept) {
    if (!concept) return '';
    if (concept.text) return concept.text;
    var c = (concept.coding || [])[0];
    return c ? (c.display || c.code) : '';
  }

  // ---------------------------------------------------------------- builders
  function obsBase(id, pid, category, codeConcept, effective, performerPatient) {
    var o = {
      resourceType: 'Observation', id: id, status: 'final',
      category: [cc(coding('obs_cat', category, { laboratory: 'Laboratory', survey: 'Survey', 'vital-signs': 'Vital Signs' }[category]))],
      code: codeConcept, subject: ref('Patient', pid), effectiveDateTime: effective
    };
    if (performerPatient) {
      o.performer = [ref('Patient', pid)];
      if (category === 'survey') o.device = ref('Device', 'lithium-companion-app');
    }
    return o;
  }
  function symptomObs(pid, key, day) {
    var o = obsBase(pid + '-' + key + '-' + day, pid, 'survey', cc(sct(key)), day, true);
    o.valueBoolean = true;
    return o;
  }
  function moodObs(pid, rating, day) {
    var o = obsBase(pid + '-mood-' + day, pid, 'survey', cc(local('mood-rating')), day, true);
    o.valueInteger = rating;
    return o;
  }
  function sleepObs(pid, hours, day) {
    var o = obsBase(pid + '-sleep-' + day, pid, 'survey', cc(loinc('sleep')), day, true);
    o.valueQuantity = qty(hours, 'h');
    return o;
  }
  function temperatureObs(pid, celsius, at) {
    var o = vitalObs(pid + '-temp-' + U.uid('t'), pid, 'temperature', at);
    o.valueQuantity = qty(celsius, 'Cel');
    return o;
  }
  function phq9Obs(pid, score, at) {
    var o = obsBase(pid + '-phq9-' + U.uid('q'), pid, 'survey', cc(loinc('phq9_total')), U.dateTime(at), true);
    o.valueInteger = score;
    return o;
  }
  function weightObs(pid, kg, at) {
    var o = vitalObs(pid + '-weight-' + U.uid('w'), pid, 'weight', at);
    o.valueQuantity = qty(kg, 'kg');
    return o;
  }
  function administration(pid, mg, at) {
    return {
      resourceType: 'MedicationAdministration', id: pid + '-dose-' + U.uid('d'), status: 'completed',
      medicationCodeableConcept: U.clone(LITHIUM_MED), subject: ref('Patient', pid), effectiveDateTime: U.dateTime(at),
      performer: [{ actor: ref('Patient', pid) }],
      dosage: { route: cc(sct('oral_route')), dose: qty(mg, 'mg') }
    };
  }
  function troughStatus(lastDoseTime, sampleTime) {
    if (!lastDoseTime) return { hours: null, status: 'timing-unknown' };
    var h = U.round(U.hoursBetween(lastDoseTime, sampleTime), 1);
    var w = SEED.troughWindow;
    return { hours: h, status: h >= w[0] && h <= w[1] ? 'valid-trough' : 'outside-window' };
  }
  function interpretation(v, low, high, critical) {
    var c = critical !== undefined && critical !== null && v >= critical ? ['HH', 'Critical high'] :
      high !== null && high !== undefined && v > high ? ['H', 'High'] :
        low !== null && low !== undefined && v < low ? ['L', 'Low'] : ['N', 'Normal'];
    return [cc(coding('interp', c[0], c[1]))];
  }
  function lithiumLab(pid, mmol, sampleTime, lastDoseTime, target, id) {
    var o = obsBase(id || (pid + '-lithium-' + U.uid('l')), pid, 'laboratory', cc(loinc('lithium')), sampleTime, false);
    o.issued = sampleTime;
    o.performer = [ref('Organization', 'labor-potsdam')];
    o.valueQuantity = qty(mmol, 'mmol/L');
    o.interpretation = interpretation(mmol, target.low, target.high, SEED.toxicLevel);
    o.referenceRange = [{ low: qty(target.low, 'mmol/L'), high: qty(target.high, 'mmol/L'), text: 'Personal maintenance target (Goal)' }];
    var t = troughStatus(lastDoseTime, sampleTime);
    o.component = [];
    if (lastDoseTime) {
      o.component.push({ code: cc(loinc('time_last_dose')), valueDateTime: lastDoseTime });
      o.component.push({ code: cc(local('hours-since-last-dose')), valueQuantity: qty(t.hours, 'h') });
    }
    o.component.push({ code: cc(local('trough-status')), valueCodeableConcept: cc(local(t.status)) });
    return o;
  }
  /** Routine lab result (eGFR, calcium, TSH ...) with value, unit and reference range. */
  var LAB_REF = {
    egfr: { unit: 'mL/min/{1.73_m2}', low: 60, high: null, text: '>= 60 (KDIGO G1-G2)' },
    calcium: { unit: 'mmol/L', low: 2.2, high: 2.6 },
    tsh: { unit: 'm[IU]/L', low: 0.27, high: 4.2 }
  };
  function labResult(pid, key, value, sampleTime) {
    var r = LAB_REF[key];
    var o = obsBase(pid + '-' + key + '-' + U.uid('l'), pid, 'laboratory', cc(loinc(key)), sampleTime, false);
    o.issued = sampleTime;
    o.performer = [ref('Organization', 'labor-potsdam')];
    o.valueQuantity = qty(value, r.unit);
    o.interpretation = interpretation(value, r.low, r.high);
    var rr = { text: r.text || undefined };
    if (r.low !== null) rr.low = qty(r.low, r.unit);
    if (r.high !== null) rr.high = qty(r.high, r.unit);
    o.referenceRange = [rr];
    return o;
  }
  function provenance(targets, who, recorded) {
    return {
      resourceType: 'Provenance', id: 'prov-' + U.uid('p'),
      target: targets.map(function (t) { return ref(t.resourceType, t.id); }),
      recorded: recorded || U.dateTime(new Date()),
      agent: [{ type: cc(coding('prov_type', 'author', 'Author')), who: who }]
    };
  }
  function medicationRequest(pid, atcCode, txt, requester, status, intent) {
    return {
      resourceType: 'MedicationRequest', id: pid + '-rx-' + U.uid('r'), status: status || 'active', intent: intent || 'order',
      medicationCodeableConcept: { coding: [atc(atcCode)], text: txt }, subject: ref('Patient', pid),
      authoredOn: U.dateTime(new Date()), requester: requester, dosageInstruction: [{ text: txt }]
    };
  }
  function lithiumDoseChange(pid, mg, requester, reasonObs) {
    var r = {
      resourceType: 'MedicationRequest', id: pid + '-dose-change-' + U.uid('c'), status: 'active', intent: 'order',
      medicationCodeableConcept: U.clone(LITHIUM_MED), subject: ref('Patient', pid), authoredOn: U.dateTime(new Date()),
      requester: requester,
      dosageInstruction: [{
        text: (mg / 400) + ' x 400 mg (' + mg + ' mg) once daily at 20:00',
        timing: { repeat: { frequency: 1, period: 1, periodUnit: 'd', timeOfDay: ['20:00:00'] } },
        doseAndRate: [{ doseQuantity: qty(mg, 'mg') }]
      }]
    };
    if (reasonObs) r.reasonReference = [ref('Observation', reasonObs.id)];
    return r;
  }
  function detectedIssue(pid, implicated, detail, statusValue) {
    return {
      resourceType: 'DetectedIssue', id: pid + '-ddi-' + U.uid('i'), status: statusValue || 'preliminary',
      code: cc(coding('act_code', 'DRG', 'Drug Interaction Alert')), severity: 'high',
      patient: ref('Patient', pid), identifiedDateTime: U.dateTime(new Date()),
      author: ref('Device', 'lithium-companion-app'),
      implicated: implicated, detail: detail
    };
  }
  function riskAssessment(pid, result, at) {
    var prob = { red: ['high', 'High likelihood'], amber: ['moderate', 'Moderate likelihood'], info: ['low', 'Low likelihood'], green: ['negligible', 'Negligible likelihood'] }[result.level];
    var basis = [];
    result.alerts.forEach(function (a) { (a.evidence || []).forEach(function (e) { if (basis.indexOf(e) < 0) basis.push(e); }); });
    var ra = {
      resourceType: 'RiskAssessment', id: pid + '-riskday-' + U.date(at), status: 'final',
      code: cc(local('risk-day')), subject: ref('Patient', pid), occurrenceDateTime: U.dateTime(at),
      performer: ref('Device', 'lithium-companion-app'),
      prediction: [{
        outcome: { text: result.level === 'red' ? 'Possible lithium toxicity or relapse' : 'Lithium therapy risk' },
        qualitativeRisk: cc(coding('risk_prob', prob[0], prob[1])),
        rationale: result.alerts.map(function (a) { return a.rule + ' ' + a.title.en; }).join('; ') || 'No active alerts'
      }]
    };
    if (basis.length) ra.basis = basis.map(function (b) { return { reference: b }; });
    return ra;
  }
  function twinAssessment(pid, sim, scenarioText) {
    return {
      resourceType: 'RiskAssessment', id: pid + '-twin-' + U.uid('w'), status: 'preliminary',
      method: cc(local('lithium-twin'), 'One-compartment pharmacokinetic model calibrated on the last valid trough (illustrative)'),
      code: cc(local('lithium-twin')), subject: ref('Patient', pid), occurrenceDateTime: U.dateTime(new Date()),
      performer: ref('Device', 'lithium-companion-app'),
      basis: sim.basis.map(function (b) { return { reference: b }; }),
      prediction: [{
        outcome: { text: 'Serum lithium trough on day 7 of scenario: ' + sim.day7.toFixed(2) + ' mmol/L (' + scenarioText + ')' },
        qualitativeRisk: cc(coding('risk_prob', sim.day7 >= SEED.toxicLevel ? 'high' : sim.day7 > sim.target.high ? 'moderate' : 'low',
          sim.day7 >= SEED.toxicLevel ? 'High likelihood' : sim.day7 > sim.target.high ? 'Moderate likelihood' : 'Low likelihood')),
        whenPeriod: { start: U.dateTime(new Date()), end: U.dateTime(U.addDays(new Date(), 14)) },
        rationale: 'Clearance ' + sim.clearance.toFixed(2) + ' L/h x scenario factor ' + sim.factor.toFixed(2) + '; half-life ' + sim.halfLife.toFixed(0) + ' h'
      }],
      note: [{ text: 'Model output for education and discussion. Not a dosing instruction.' }]
    };
  }
  function serviceRequest(pid, loincKey, priority, requester, supporting, noteText) {
    var sr = {
      resourceType: 'ServiceRequest', id: pid + '-order-' + U.uid('o'), status: 'active', intent: 'order', priority: priority || 'routine',
      code: cc(loinc(loincKey)), subject: ref('Patient', pid), authoredOn: U.dateTime(new Date()), requester: requester
    };
    if (supporting && supporting.length) sr.supportingInfo = supporting;
    if (noteText) sr.note = [{ text: noteText }];
    return sr;
  }
  function auditEvent(agentDisplay, pid, action, purpose) {
    var ev = {
      resourceType: 'AuditEvent', id: 'audit-' + U.uid('a'),
      type: coding('audit_type', 'rest', 'RESTful Operation'), action: action || 'R',
      recorded: U.dateTime(new Date()), outcome: '0',
      agent: [{ who: { display: agentDisplay }, requestor: true }],
      source: { observer: ref('Device', 'lithium-companion-app') },
      entity: [{ what: ref('Patient', pid) }]
    };
    if (purpose) ev.purposeOfEvent = [cc(coding('act_reason', purpose[0], purpose[1]))];
    return ev;
  }

  return {
    SEED: SEED, S: S, coding: coding, loinc: loinc, sct: sct, local: local, atc: atc, cc: cc, qty: qty, ref: ref,
    loincCode: loincCode, sctCode: sctCode, LITHIUM_MED: LITHIUM_MED, describe: describe, systemLabel: systemLabel,
    rebase: rebase, Store: Store, seedStore: seedStore, patientOf: patientOf,
    codesOf: codesOf, hasCode: hasCode, when: when, byTime: byTime, series: series, latest: latest, value: value,
    component: component, troughOf: troughOf, lastDose: lastDose, goalRange: goalRange, lithiumStatement: lithiumStatement,
    currentDose: currentDose, doseTime: doseTime, activeDrugs: activeDrugs, atcOf: atcOf, interactingClass: interactingClass,
    name: name, text: text,
    symptomObs: symptomObs, moodObs: moodObs, sleepObs: sleepObs, temperatureObs: temperatureObs, phq9Obs: phq9Obs,
    administration: administration, weightObs: weightObs, troughStatus: troughStatus, interpretation: interpretation, lithiumLab: lithiumLab,
    provenance: provenance, labResult: labResult, LAB_REF: LAB_REF, medicationRequest: medicationRequest, lithiumDoseChange: lithiumDoseChange,
    detectedIssue: detectedIssue, riskAssessment: riskAssessment, twinAssessment: twinAssessment,
    serviceRequest: serviceRequest, auditEvent: auditEvent
  };
});
