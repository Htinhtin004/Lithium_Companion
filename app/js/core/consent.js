/* Lithium Companion - patient sharing choices as a FHIR Consent, and access decisions per role.
 * build() mirrors lcfhir/model.py consent() exactly (a test compares both). */
(function (root, factory) {
  var mod = factory(root);
  root.LC = root.LC || {};
  root.LC.consent = mod;
  if (typeof module === 'object' && module.exports) module.exports = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  var U = root.LC.util, F = root.LC.fhir;

  var DEFAULTS = { gpLabs: true, gpMood: false, pharmacy: true, pharmacyDiagnosis: false, emergency: true, emergencyDiagnosis: true, emergencyContact: true, trustedAlerts: true };
  var LAB_KEYS = ['lithium', 'egfr', 'creatinine_mass', 'sodium', 'calcium', 'tsh'];

  var ROLES = {
    patient: { en: 'Anna (patient)', de: 'Anna (Patientin)', actor: 'Patient/anna', agent: 'Anna Muster (patient)' },
    psychiatrist: { en: 'Psychiatrist Dr. Weber', de: 'Psychiaterin Dr. Weber', actor: 'Practitioner/dr-weber', agent: 'Dr. med. Julia Weber (psychiatrist)', purpose: 'TREAT' },
    gp: { en: 'GP Dr. Koch', de: 'Hausarzt Dr. Koch', actor: 'Practitioner/dr-koch', agent: 'Dr. med. Thomas Koch (GP)', purpose: 'TREAT' },
    pharmacist: { en: 'Pharmacist', de: 'Apotheke', actor: 'Organization/apotheke-am-markt', agent: 'Apotheke am Markt (pharmacist)', purpose: 'TREAT' },
    emergency: { en: 'Emergency doctor (abroad)', de: 'Notärztin (Ausland)', actor: null, agent: 'Emergency department, Lisbon (break-glass)', purpose: 'ETREAT' },
    trusted: { en: 'Ben (trusted person)', de: 'Ben (Vertrauensperson)', actor: 'RelatedPerson/ben', agent: 'Ben Muster (trusted person)', purpose: 'TREAT' }
  };

  function rt() { return Array.prototype.slice.call(arguments).map(function (n) { return F.coding('resource_types', n); }); }

  function build(pid, choices, when, trusted) {
    var c = {};
    Object.keys(DEFAULTS).forEach(function (k) { c[k] = choices && k in choices ? !!choices[k] : DEFAULTS[k]; });
    trusted = trusted === undefined ? 'ben' : trusted;
    var labs = LAB_KEYS.map(function (k) { return F.cc(F.loinc(k)); });
    var mood = [F.cc(F.local('mood-rating')), F.cc(F.loinc('sleep')), F.cc(F.loinc('phq9_total'))];
    var ircp = F.cc(F.coding('part_type', 'IRCP', 'information recipient'));
    var treat = [F.coding('act_reason', 'TREAT', 'treatment')];
    var etreat = [F.coding('act_reason', 'ETREAT', 'Emergency Treatment')];
    function permit(id, actor, purpose, classes, codes) {
      var p = { id: id, type: 'permit' };
      if (actor) p.actor = [{ role: ircp, reference: actor }];
      p.purpose = purpose;
      if (classes) p['class'] = rt.apply(null, classes);
      if (codes) p.code = codes;
      return p;
    }
    var weber = F.ref('Practitioner', 'dr-weber'), koch = F.ref('Practitioner', 'dr-koch');
    var pharmacy = F.ref('Organization', 'apotheke-am-markt');
    var rules = [
      permit('psychiatrist', weber, treat),
      permit('gp-records', koch, treat, ['Condition', 'MedicationStatement', 'MedicationRequest', 'Flag', 'AllergyIntolerance', 'CarePlan', 'Goal', 'DetectedIssue'])
    ];
    if (c.gpLabs) rules.push(permit('gp-labs', koch, treat, ['Observation'], labs));
    if (c.gpMood) rules.push(permit('gp-mood', koch, treat, ['Observation'], mood));
    if (c.pharmacy) {
      rules.push(permit('pharmacy-records', pharmacy, treat, ['MedicationStatement', 'MedicationRequest', 'Flag', 'AllergyIntolerance', 'DetectedIssue']));
      rules.push(permit('pharmacy-labs', pharmacy, treat, ['Observation'], labs));
      if (c.pharmacyDiagnosis) rules.push(permit('pharmacy-diagnosis', pharmacy, treat, ['Condition']));
    }
    if (c.emergency) {
      rules.push(permit('emergency', null, etreat, ['MedicationStatement', 'Flag', 'AllergyIntolerance', 'CarePlan']));
      rules.push(permit('emergency-labs', null, etreat, ['Observation'], labs.concat([F.cc(F.loinc('weight'))])));
      if (c.emergencyDiagnosis) rules.push(permit('emergency-diagnosis', null, etreat, ['Condition']));
      if (c.emergencyContact && trusted) rules.push(permit('emergency-contact', null, etreat, ['RelatedPerson']));
    }
    if (c.trustedAlerts && trusted) rules.push(permit('trusted-alerts', F.ref('RelatedPerson', trusted), treat, ['RiskAssessment']));
    return {
      resourceType: 'Consent', id: pid + '-consent', status: 'active',
      scope: F.cc(F.coding('consent_scope', 'patient-privacy', 'Privacy Consent')),
      category: [F.cc(F.loinc('consent_doc'))], patient: F.ref('Patient', pid),
      dateTime: when || U.dateTime(new Date()), performer: [F.ref('Patient', pid)],
      policyRule: F.cc(F.coding('act_code', 'OPTIN', 'opt-in'), 'GDPR Art. 9(2)(a) explicit consent'),
      provision: { type: 'deny', provision: rules }
    };
  }

  /** Read the toggles back from a Consent resource. */
  function parse(consent) {
    var ids = ((consent && consent.provision && consent.provision.provision) || []).map(function (p) { return p.id; });
    if (!consent) return U.clone(DEFAULTS);
    return {
      gpLabs: ids.indexOf('gp-labs') >= 0, gpMood: ids.indexOf('gp-mood') >= 0, pharmacy: ids.indexOf('pharmacy-records') >= 0,
      pharmacyDiagnosis: ids.indexOf('pharmacy-diagnosis') >= 0, emergency: ids.indexOf('emergency') >= 0,
      emergencyDiagnosis: ids.indexOf('emergency-diagnosis') >= 0, emergencyContact: ids.indexOf('emergency-contact') >= 0, trustedAlerts: ids.indexOf('trusted-alerts') >= 0
    };
  }

  function actorMatches(p, roleKey) {
    var role = ROLES[roleKey];
    if (p.actor) return !!role.actor && p.actor.some(function (a) { return a.reference && a.reference.reference === role.actor; });
    return (p.purpose || []).some(function (x) { return x.code === role.purpose; });
  }

  function matches(p, roleKey, res) {
    if (!actorMatches(p, roleKey)) return false;
    if (p['class'] && !p['class'].some(function (c) { return c.code === res.resourceType; })) return false;
    if (p.code) {
      var codes = F.codesOf(res.code);
      if (!p.code.some(function (cc) { return cc.coding.some(function (c) { return codes.indexOf(c.code) >= 0; }); })) return false;
    }
    return true;
  }

  /** May `roleKey` see `res` under this Consent? Deny by default; any permit includes demographics. */
  function allows(consent, roleKey, res) {
    if (roleKey === 'patient') return true;
    var rules = (consent && consent.provision && consent.provision.provision) || [];
    if (res.resourceType === 'Patient') return rules.some(function (p) { return actorMatches(p, roleKey); });
    return rules.some(function (p) { return matches(p, roleKey, res); });
  }

  /** SMART on FHIR v2 scopes that implement the Consent for a role (shown in the role lens). */
  function scopes(consent, roleKey) {
    if (roleKey === 'patient') return ['patient/*.rs'];
    var rules = (consent && consent.provision && consent.provision.provision) || [];
    var out = [];
    rules.forEach(function (p) {
      var probe = (p['class'] || [{ code: '*' }]).map(function (c) { return c.code; });
      if (!actorMatches(p, roleKey)) return;
      probe.forEach(function (type) {
        var s = 'patient/' + type + '.rs';
        if (p.code) s += '?code=' + p.code.map(function (cc) { return cc.coding[0].system.replace('http://', '').replace('https://', '') + '|' + cc.coding[0].code; }).join(',');
        if (out.indexOf(s) < 0) out.push(s);
      });
    });
    if (out.length) out.unshift('patient/Patient.r');
    return out;
  }

  return { DEFAULTS: DEFAULTS, ROLES: ROLES, build: build, parse: parse, allows: allows, scopes: scopes };
});
