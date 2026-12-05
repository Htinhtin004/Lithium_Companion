/* Lithium Companion - International Patient Summary builder ("Lithium Passport").
 * Same algorithm as lcfhir/ips.py (server $summary). withholdDiagnosis removes every trace of the
 * psychiatric diagnosis (Problems section emptyReason "withheld"). */
(function (root, factory) {
  var mod = factory(root);
  root.LC = root.LC || {};
  root.LC.ips = mod;
  if (typeof module === 'object' && module.exports) module.exports = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  var U = root.LC.util, F = root.LC.fhir, SEED = root.LC_SEED;
  var IPS = 'http://hl7.org/fhir/uv/ips/StructureDefinition/';
  var RESULT_KEYS = ['lithium', 'egfr', 'creatinine_mass', 'sodium', 'calcium', 'tsh'];

  function div(inner) { return { status: 'generated', div: '<div xmlns="http://www.w3.org/1999/xhtml">' + inner + '</div>' }; }
  function table(rows, head) {
    return '<table><thead><tr>' + head.map(function (h) { return '<th>' + U.esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + U.esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') +
      '</tbody></table>';
  }
  function valueText(o) {
    if (o.valueQuantity) return o.valueQuantity.value + ' ' + (o.valueQuantity.unit || o.valueQuantity.code);
    if ('valueInteger' in o) return String(o.valueInteger);
    if ('valueBoolean' in o) return String(o.valueBoolean);
    return '';
  }
  function section(key, title, entries, rows, head, emptyReason, note) {
    var s = { title: title, code: F.cc(F.loinc(key)) };
    if (entries.length) {
      s.text = div((note ? '<p>' + U.esc(note) + '</p>' : '') + table(rows, head));
      s.entry = entries.map(function (r) { return { reference: r.resourceType + '/' + r.id }; });
    } else {
      s.text = div('<p>' + U.esc(note || 'No information available.') + '</p>');
      var er = emptyReason || ['unavailable', 'Unavailable'];
      s.emptyReason = F.cc(F.coding('empty_reason', er[0], er[1]));
    }
    return s;
  }

  function references(node, out) {
    out = out || [];
    if (Array.isArray(node)) node.forEach(function (v) { references(v, out); });
    else if (node && typeof node === 'object') {
      if (typeof node.reference === 'string' && node.reference.indexOf('/') > 0 && !/^(http|urn:|#)/.test(node.reference)) out.push(node.reference);
      Object.keys(node).forEach(function (k) { references(node[k], out); });
    }
    return out;
  }

  function build(store, pid, opts) {
    opts = opts || {};
    var timestamp = opts.timestamp || U.dateTime(new Date());
    var patient = store.get('Patient/' + pid);
    function of(type) { return store.forPatient(pid, type).map(U.clone); }
    function strip(r) { delete r.meta; return r; }

    var conditions = of('Condition').filter(function (c) { return F.codesOf(c.clinicalStatus).indexOf('resolved') < 0; });
    var meds = of('MedicationStatement').filter(function (m) { return m.status === 'active'; });
    var allergies = of('AllergyIntolerance');
    var flags = of('Flag').filter(function (f) { return f.status === 'active'; });
    var careplans = of('CarePlan').filter(function (c) { return c.status === 'active'; });
    var results = RESULT_KEYS.map(function (k) { return F.latest(store, pid, F.loincCode(k)); }).filter(Boolean).map(U.clone);
    results.forEach(function (o) { delete o.basedOn; delete o.derivedFrom; delete o.hasMember; });
    var weight = F.latest(store, pid, F.loincCode('weight'));
    var vitals = weight ? [U.clone(weight)] : [];

    if (opts.withholdDiagnosis) {
      conditions = [];
      meds.forEach(function (m) { delete m.reasonReference; delete m.reasonCode; });
      careplans.forEach(function (c) { delete c.addresses; });
    }
    var sections = [
      section('sec_problems', 'Problems', conditions, conditions.map(function (c) { return [F.text(c.code), F.text(c.clinicalStatus)]; }), ['Problem', 'Status'],
        opts.withholdDiagnosis ? ['withheld', 'Information Withheld'] : null,
        opts.withholdDiagnosis ? "Withheld at the patient's request (Consent)." : null),
      section('sec_allergies', 'Allergies and Intolerances', allergies, allergies.map(function (a) { return [F.text(a.code)]; }), ['Allergy or intolerance']),
      section('sec_meds', 'Medication Summary', meds, meds.map(function (m) { return [F.text(m.medicationCodeableConcept), (m.dosage && m.dosage[0].text) || '']; }), ['Medication', 'Dosage']),
      section('sec_alerts', 'Alerts', flags, flags.map(function (f) { return [F.text(f.code)]; }), ['Alert']),
      section('sec_results', 'Results', results, results.map(function (o) { return [F.text(o.code), valueText(o), F.when(o).slice(0, 10)]; }), ['Test', 'Result', 'Date']),
      section('sec_vitals', 'Vital Signs', vitals, vitals.map(function (o) { return [F.text(o.code), valueText(o), F.when(o).slice(0, 10)]; }), ['Vital sign', 'Value', 'Date']),
      section('sec_plan', 'Plan of Care', careplans, [].concat.apply([], careplans.map(function (c) {
        return (c.activity || []).map(function (a) { return [a.detail.code.coding[0].display, a.detail.scheduledPeriod.start]; });
      })), ['Planned test', 'Due'])
    ];

    var content = [U.clone(patient)].concat(conditions, allergies, meds, flags, results, vitals, careplans);
    var extra = [];
    var device = store.get('Device/lithium-companion-app');
    if (device) extra.push(U.clone(device));
    var seen = {};
    content.concat(extra).forEach(function (r) { seen[r.resourceType + '/' + r.id] = true; });
    var queue = content.slice();
    while (queue.length) {
      var res = queue.pop();
      references(res).forEach(function (t) {
        var type = t.split('/')[0];
        if (!seen[t] && store.get(t) && ['Goal', 'Practitioner', 'Organization', 'Device'].indexOf(type) >= 0) {
          seen[t] = true;
          var found = U.clone(store.get(t));
          extra.push(found);
          queue.push(found);
        }
      });
    }
    var compId = U.uuid(), bundleId = U.uuid();
    var composition = {
      resourceType: 'Composition', id: compId, meta: { profile: [IPS + 'Composition-uv-ips'] },
      text: div('<p>International Patient Summary (Lithium Passport) for ' + U.esc(F.name(patient)) + '</p>'),
      status: 'final', type: F.cc(F.loinc('ips_doc')), subject: { reference: 'Patient/' + pid }, date: timestamp,
      author: [{ reference: 'Device/lithium-companion-app' }], title: 'International Patient Summary - Lithium Passport',
      confidentiality: opts.withholdDiagnosis ? 'N' : 'R', section: sections
    };
    var entries = [composition].concat(content, extra).map(function (r) {
      if (r !== composition) {
        strip(r);
        var seedRes = SEED.resources.filter(function (s) { return s.resourceType === r.resourceType && s.id === r.id; })[0];
        if (seedRes && seedRes.meta && seedRes.meta.profile) r.meta = { profile: seedRes.meta.profile.slice() };
      }
      return { fullUrl: SEED.base + '/' + r.resourceType + '/' + r.id, resource: r };
    });
    return {
      resourceType: 'Bundle', id: bundleId, meta: { profile: [IPS + 'Bundle-uv-ips'] },
      identifier: { system: 'urn:ietf:rfc:3986', value: 'urn:uuid:' + bundleId },
      type: 'document', timestamp: timestamp, entry: entries
    };
  }

  /** Structural checks shown in the Interop Lab (mirror of lcfhir/validate.py IPS rules). */
  function check(bundle) {
    var results = [];
    function add(ok, label) { results.push({ ok: !!ok, label: label }); }
    var entries = bundle.entry || [];
    var comp = entries[0] && entries[0].resource;
    add(bundle.type === 'document', 'Bundle.type is "document"');
    add(bundle.identifier && bundle.timestamp, 'Bundle has identifier and timestamp');
    add(comp && comp.resourceType === 'Composition', 'First entry is a Composition');
    add(comp && comp.type.coding[0].code === '60591-5', 'Composition.type is LOINC 60591-5 Patient summary Document');
    var codes = comp ? comp.section.map(function (s) { return s.code.coding[0].code; }) : [];
    add(['11450-4', '48765-2', '10160-0'].every(function (c) { return codes.indexOf(c) >= 0; }), 'Required sections present: Problems, Allergies, Medications');
    add(comp && comp.section.every(function (s) { return s.text && (!!s.entry !== !!s.emptyReason); }), 'Every section has narrative and entries or an emptyReason');
    var present = {};
    entries.forEach(function (e) { present[e.resource.resourceType + '/' + e.resource.id] = true; });
    var unresolved = [];
    entries.forEach(function (e) { references(e.resource).forEach(function (r) { if (!present[r]) unresolved.push(r); }); });
    add(!unresolved.length, 'All references resolve inside the document' + (unresolved.length ? ' (missing: ' + unresolved.join(', ') + ')' : ''));
    add(entries.every(function (e) { return e.fullUrl; }), 'Every entry has a fullUrl');
    var units = true;
    JSON.stringify(bundle, function (k, v) {
      if (v && typeof v === 'object' && v.system === SEED.systems.ucum && v.unit && v.code !== v.unit) units = false;
      return v;
    });
    add(units, 'Every quantity uses a UCUM code');
    return results;
  }

  function diagnosisLeaks(bundle) {
    var txt = JSON.stringify(bundle);
    return ['13746004', '371596008', 'F31', 'ipolar', 'Condition/'].filter(function (m) { return txt.indexOf(m) >= 0; });
  }

  return { build: build, check: check, references: references, diagnosisLeaks: diagnosisLeaks };
});
