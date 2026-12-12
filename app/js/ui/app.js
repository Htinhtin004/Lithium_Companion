/* Lithium Companion v2 - user interface (vanilla JS, no build step, no third-party code).
 * Views: Overview, Patient app, Clinic, Point of care (role lens), Interop Lab, guided 5-minute story.
 * All dynamic text is HTML-escaped (U.esc). Data lives in an in-browser FHIR store and, optionally,
 * on a FHIR R4 server (the bundled Python server or any HAPI FHIR). */
(function (root) {
  'use strict';
  var LC = root.LC, U = LC.util, F = LC.fhir, R = LC.rules, TW = LC.twin, IPS = LC.ips, C = LC.consent, Q = LC.quality, CH = LC.charts;
  var SEED = root.LC_SEED;
  var STORAGE_KEY = 'lithium-companion-v2';
  var PID = 'anna';

  // ------------------------------------------------------------------ state
  var state = {
    tab: 'overview', lang: 'en', lens: false, phoneTab: 'today', clinicPid: 'anna', role: 'pharmacist',
    labTab: 'resources', inspect: null, toast: null, storyOpen: false, story: 0, storyDone: {},
    heatSim: false, weather: { status: 'idle' }, checkin: { mood: 0, sleep: 7.5, symptoms: {} },
    twin: { scenario: {}, dose: null }, pocDrug: 'M01AE01', pocResult: null, ipsVariant: 'full',
    server: { url: defaultServer(), status: 'idle', message: '', auto: false, lastPull: null },
    tx: { status: 'idle', rows: [] }, labValue: '0.72', weightValue: '', labExtra: { egfr: '88', calcium: '2.40', tsh: '2.10' }, resourceType: 'Observation', showFilter: ''
  };
  var store = load();

  function defaultServer() {
    try {
      if (/^https?:$/.test(location.protocol) && /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.port) return location.origin + '/fhir';
    } catch (e) { /* not in a browser */ }
    return 'http://localhost:8080/fhir';
  }

  function load() {
    try {
      var saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (saved && saved.day === U.date(new Date()) && saved.resources && saved.resources.length) {
        var s = new F.Store(saved.resources);
        state.lang = saved.lang || 'en';
        return s;
      }
    } catch (e) { /* storage unavailable */ }
    return F.seedStore(new Date());
  }
  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ day: U.date(new Date()), lang: state.lang, resources: store.all() })); } catch (e) { /* ignore */ }
  }
  function reset() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    store = F.seedStore(new Date());
    wireStore();
    state.heatSim = false; state.story = 0; state.storyDone = {}; state.pocResult = null; state.twin = { scenario: {}, dose: null };
    state.checkin = { mood: 0, sleep: 7.5, symptoms: {} }; state.inspect = null;
    toast(L('Demo reset to the seed data', 'Demo auf Ausgangsdaten zurückgesetzt'));
  }

  // ------------------------------------------------------------------ helpers
  function L(en, de) { return state.lang === 'de' && de !== undefined ? de : en; }
  function T(obj) { return obj ? (state.lang === 'de' && obj.de ? obj.de : obj.en) : ''; }
  var esc = U.esc;
  function fmtDate(d, opts) { d = U.parse(d); return d ? d.toLocaleDateString(state.lang === 'de' ? 'de-DE' : 'en-GB', opts || { day: 'numeric', month: 'short', year: 'numeric' }) : '—'; }
  function fmtTime(d) { d = U.parse(d); return d ? d.toLocaleTimeString(state.lang === 'de' ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'; }
  function fmtDateTime(d) { return fmtDate(d, { day: 'numeric', month: 'short' }) + ' ' + fmtTime(d); }
  function relDays(n) {
    if (n === 0) return L('today', 'heute');
    if (n === 1) return L('tomorrow', 'morgen');
    if (n === -1) return L('yesterday', 'gestern');
    return n > 0 ? L('in ' + n + ' days', 'in ' + n + ' Tagen') : L(-n + ' days ago', 'vor ' + -n + ' Tagen');
  }
  function lensChip(coding) {
    if (!state.lens || !coding) return '';
    return '<span class="lens" title="' + esc(coding.system) + '">' + esc(F.systemLabel(coding.system)) + ' ' + esc(coding.code) + '</span>';
  }
  function refChip(ref) {
    return '<button class="refchip" data-action="inspect" data-key="' + esc(ref) + '">' + esc(ref) + '</button>';
  }
  function levelWord(level) {
    return { green: L('All good', 'Alles gut'), info: L('Note', 'Hinweis'), amber: L('Take care', 'Achtsam sein'), red: L('Act now', 'Jetzt handeln') }[level];
  }
  function toast(msg) {
    state.toast = msg;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { state.toast = null; render(); }, 3200);
  }
  function now() { return new Date(); }
  function ctx() {
    var heat = null;
    if (state.heatSim) heat = { maxTemp: 33, source: 'simulated' };
    else if (state.weather.status === 'ok') heat = { maxTemp: state.weather.max, source: 'Open-Meteo' };
    return { now: now(), heat: heat, heatThreshold: 30 };
  }
  function put(res, actor, note) { var saved = store.put(res, { actor: actor, note: note }); pushToServer(saved); return saved; }
  function patient(pid) { return store.get('Patient/' + (pid || PID)); }
  function download(name, obj) {
    var blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/fhir+json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function json(obj) {
    var s = esc(JSON.stringify(obj, null, 2));
    s = s.replace(/(&quot;[^&]*?&quot;)(\s*:)/g, '<span class="jk">$1</span>$2')
      .replace(/(:\s*)(&quot;.*?&quot;)/g, '$1<span class="js">$2</span>')
      .replace(/(:\s*)(-?\d+(?:\.\d+)?)/g, '$1<span class="jn">$2</span>')
      .replace(/(:\s*)(true|false)/g, '$1<span class="jb">$2</span>');
    return '<pre class="json">' + s + '</pre>';
  }

  // ------------------------------------------------------------------ weather (Open-Meteo, city coordinates only)
  function fetchWeather() {
    if (state.weather.status !== 'idle') return; // stop after an error, otherwise render() retries forever
    if (typeof fetch === 'undefined') return;
    state.weather = { status: 'loading' };
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=52.40&longitude=13.07&daily=temperature_2m_max&timezone=Europe%2FBerlin&forecast_days=3';
    fetch(url).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (d) {
      var temps = d.daily.temperature_2m_max;
      state.weather = { status: 'ok', max: Math.max.apply(null, temps), days: d.daily.time, temps: temps };
      render();
    }).catch(function (e) { state.weather = { status: 'error', message: String(e.message || e) }; render(); });
  }

  // ------------------------------------------------------------------ server sync
  var pushQueue = [];
  function pushToServer(res) {
    if (!state.server.auto || state.server.status !== 'ok') return;
    pushQueue.push(res);
    setTimeout(flushPush, 50);
  }
  function flushPush() {
    var batch = pushQueue.splice(0);
    batch.forEach(function (res) {
      var body = U.clone(res); delete body.meta;
      fetch(state.server.url + '/' + res.resourceType + '/' + res.id, { method: 'PUT', headers: fhirHeaders(), body: JSON.stringify(body) })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); store.log('PUT', res.resourceType + '/' + res.id, 'FHIR server', L('synced', 'synchronisiert')); })
        .catch(function (e) { state.server.message = L('Push failed: ', 'Senden fehlgeschlagen: ') + e.message; render(); });
    });
  }
  function fhirHeaders() {
    return { 'Accept': 'application/fhir+json', 'Content-Type': 'application/fhir+json', 'X-Requesting-Agent': 'Lithium Companion web app' };
  }
  function serverCall(method, path, body) {
    return fetch(state.server.url + path, { method: method, headers: fhirHeaders(), body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error((j.issue && j.issue[0].diagnostics) || ('HTTP ' + r.status)); return j; }); });
  }
  function serverTest() {
    state.server.status = 'loading'; render();
    serverCall('GET', '/metadata').then(function (cs) {
      state.server.status = 'ok';
      state.server.message = L('Connected: ', 'Verbunden: ') + (cs.software ? cs.software.name : (cs.title || cs.name || 'FHIR server')) + ' · FHIR ' + cs.fhirVersion;
      render();
    }).catch(function (e) { state.server.status = 'error'; state.server.message = L('Cannot reach server: ', 'Server nicht erreichbar: ') + e.message; render(); });
  }
  function serverUpload() {
    serverCall('POST', '', store.toTransaction()).then(function (b) {
      state.server.message = L('Transaction accepted: ', 'Transaktion angenommen: ') + b.entry.length + L(' resources', ' Ressourcen');
      store.log('POST', 'Bundle (transaction)', 'FHIR server', b.entry.length + ' entries');
      render();
    }).catch(function (e) { state.server.message = L('Upload failed: ', 'Hochladen fehlgeschlagen: ') + e.message; render(); });
  }
  function serverPull(silent) {
    var q = '/Observation?patient=' + PID + (state.server.lastPull ? '&_lastUpdated=gt' + encodeURIComponent(state.server.lastPull) : '');
    var started = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    return serverCall('GET', q).then(function (b) {
      var added = 0;
      (b.entry || []).forEach(function (e) {
        var key = e.resource.resourceType + '/' + e.resource.id;
        if (!store.get(key)) { store.put(e.resource, { actor: 'FHIR server', note: L('received', 'empfangen') }); added++; }
      });
      state.server.lastPull = started;
      if (added || !silent) { state.server.message = L('Pulled ', 'Abgerufen: ') + added + L(' new Observation(s)', ' neue Observation(s)'); toast(state.server.message); }
      render();
    }).catch(function (e) { state.server.message = L('Pull failed: ', 'Abruf fehlgeschlagen: ') + e.message; render(); });
  }
  var autoTimer = null;
  function setAuto(on) {
    state.server.auto = on;
    clearInterval(autoTimer);
    if (on) autoTimer = setInterval(function () { if (state.server.status === 'ok') serverPull(true); }, 5000);
  }

  // ------------------------------------------------------------------ terminology live check (tx.fhir.org)
  function txCheck() {
    var items = [];
    SEED.valueSets.forEach(function (vs) {
      vs.compose.include.forEach(function (inc) {
        if (inc.system === SEED.systems.lc) return;
        inc.concept.forEach(function (c) { items.push({ vs: vs.title, system: inc.system, code: c.code, display: c.display }); });
      });
    });
    var seen = {};
    items = items.filter(function (i) { var k = i.system + '|' + i.code; if (seen[k]) return false; seen[k] = true; return true; });
    state.tx = { status: 'loading', rows: items.map(function (i) { return Object.assign({ result: '…' }, i); }) };
    render();
    var idx = 0, active = 0;
    function next() {
      if (idx >= state.tx.rows.length) { if (!active) { state.tx.status = 'done'; render(); } return; }
      var row = state.tx.rows[idx++]; active++;
      var url = 'https://tx.fhir.org/r4/CodeSystem/$validate-code?url=' + encodeURIComponent(row.system) + '&code=' + encodeURIComponent(row.code);
      fetch(url, { headers: { Accept: 'application/fhir+json' } }).then(function (r) { return r.json(); }).then(function (p) {
        var get = function (n) { return (p.parameter || []).filter(function (x) { return x.name === n; })[0]; };
        var ok = get('result') && get('result').valueBoolean;
        var disp = get('display') ? get('display').valueString : '';
        row.result = ok ? (disp && row.display && disp !== row.display && row.system !== SEED.systems.ucum ? 'valid (display: ' + disp + ')' : 'valid') : 'NOT VALID';
        row.ok = !!ok;
      }).catch(function () { row.result = L('blocked (CORS/offline) – run tools/check_terminology.py', 'blockiert (CORS/offline) – tools/check_terminology.py nutzen'); row.ok = null; })
        .then(function () { active--; render(); next(); });
    }
    for (var k = 0; k < 6; k++) next();
  }

  // ------------------------------------------------------------------ actions (patient)
  function logDose(minutesAgo) {
    var at = new Date(Date.now() - (minutesAgo || 0) * 60000);
    var mg = F.currentDose(store, PID) || 800;
    var r = put(F.administration(PID, mg, at), 'Patient app', L('dose taken', 'Einnahme'));
    toast(L('Dose saved as MedicationAdministration', 'Einnahme als MedicationAdministration gespeichert'));
    return r;
  }
  function saveCheckin() {
    var day = U.date(now());
    var n = 0;
    put(F.moodObs(PID, state.checkin.mood, day), 'Patient app', 'check-in'); n++;
    put(F.sleepObs(PID, state.checkin.sleep, day), 'Patient app', 'check-in'); n++;
    SYMPTOMS.forEach(function (k) {
      var id = PID + '-' + k + '-' + day, existing = store.get('Observation/' + id);
      if (state.checkin.symptoms[k]) { put(F.symptomObs(PID, k, day), 'Patient app', 'check-in'); n++; }
      else if (existing && existing.status !== 'entered-in-error') {
        var copy = U.clone(existing); copy.status = 'entered-in-error'; put(copy, 'Patient app', L('symptom withdrawn', 'Symptom zurückgenommen'));
      }
    });
    toast(L('Check-in saved as ' + n + ' coded Observations', 'Check-in als ' + n + ' codierte Observations gespeichert'));
    maybeNotifyRisk();
  }
  /** When the day turns red, store a RiskAssessment (shared with the trusted person if consented). */
  function maybeNotifyRisk() {
    var res = R.evaluate(store, PID, ctx());
    if (res.level === 'red') {
      var ra = F.riskAssessment(PID, res, now());
      put(ra, 'Rules engine', L('risk day red', 'Risikotag rot'));
      var consent = store.get('Consent/' + PID + '-consent');
      if (C.parse(consent).trustedAlerts) put(F.auditEvent(C.ROLES.trusted.agent + ' – notified', PID, 'R', ['TREAT', 'treatment']), 'Rules engine', L('trusted person notified', 'Vertrauensperson informiert'));
    }
    return res;
  }
  /** One blood draw, four ServiceRequests (lithium, eGFR, calcium, TSH) tied together by one requisition identifier. */
  /** Weight is a patient measurement (vital sign), not a lab test: it is logged in the app and moves its own CarePlan date. */
  function logWeight() {
    var kg = parseFloat(state.weightValue);
    if (!isFinite(kg) || kg < 30 || kg > 250) { toast(L('Enter a weight between 30 and 250 kg', 'Gewicht zwischen 30 und 250 kg eingeben')); return; }
    var at = now();
    put(F.weightObs(PID, kg, at), 'Patient app', L('weight', 'Gewicht'));
    var next = advanceCarePlan(PID, '29463-7', at);
    state.weightValue = '';
    toast(L('Weight saved as Observation', 'Gewicht als Observation gespeichert') + (next ? ' · ' + L('next weight check ', 'nächste Gewichtskontrolle ') + fmtDate(next) : ''));
  }
  function createLabOrder() {
    var dose = F.lastDose(store, PID);
    var req = { system: SEED.base + '/sid/requisition', value: 'REQ-' + U.date(now()).replace(/-/g, '') + '-' + Math.random().toString(36).replace(/[^a-z0-9]/g, '').slice(0, 4).toUpperCase() };
    var tests = [['lithium_trough', 'Take blood 10–14 h after the evening dose; the last dose time travels with this order.'],
      ['egfr', 'Same blood draw.'], ['calcium', 'Same blood draw.'], ['tsh', 'Same blood draw.']];
    tests.forEach(function (t) {
      var sr = F.serviceRequest(PID, t[0], 'routine', F.ref('Patient', PID), t[0] === 'lithium_trough' && dose ? [F.ref('MedicationAdministration', dose.id)] : [], t[1]);
      sr.requisition = req;
      put(sr, 'Patient app', L('lab order', 'Laborauftrag'));
    });
    toast(L('4 ServiceRequests created, one requisition ', '4 ServiceRequests erstellt, eine Anforderung ') + req.value);
  }
  function setConsent(key, value) {
    var current = store.get('Consent/' + PID + '-consent');
    var choices = C.parse(current);
    choices[key] = value;
    put(C.build(PID, choices, U.dateTime(now())), 'Patient app', L('sharing changed', 'Freigabe geändert'));
    toast(L('Consent updated (new version)', 'Einwilligung aktualisiert (neue Version)'));
  }

  // ------------------------------------------------------------------ actions (clinic / lab / point of care)
  /** After a valid result, move the CarePlan activity for that test to (result date + its interval). */
  function advanceCarePlan(pid, loincCode, resultTime) {
    var cp = U.clone(store.get('CarePlan/' + pid + '-careplan'));
    if (!cp) return null;
    var next = null;
    cp.activity.forEach(function (a) {
      if (F.codesOf(a.detail.code)[0] !== loincCode) return;
      var m = /every (\d+) months?/i.exec(a.detail.description || '');
      var months = m ? +m[1] : (/week/i.test(a.detail.description || '') && !/re-check/i.test(a.detail.description || '') ? 0 : 3);
      var d = new Date(resultTime.getFullYear(), resultTime.getMonth(), resultTime.getDate());
      if (months) d.setMonth(d.getMonth() + months); else d.setDate(d.getDate() + 7);
      a.detail.scheduledPeriod.start = U.date(d);
      a.detail.description = months ? 'Every ' + months + ' months' : 'Every week';
      next = d;
    });
    if (next) put(cp, 'MVZ Labor Potsdam', L('next test date updated', 'nächster Termin aktualisiert'));
    return next;
  }
  /** Results for the other tests of the same requisition: one Observation each, order completed, CarePlan date moved. */
  function postCompanions(pid, orders, sample) {
    var n = 0, byCode = { '98979-8': 'egfr', '2000-8': 'calcium', '3016-3': 'tsh' };
    orders.forEach(function (o) {
      var key = byCode[F.codesOf(o.code)[0]];
      if (!key) return;
      var v = parseFloat(state.labExtra[key]);
      if (!isFinite(v)) return;
      var obs = F.labResult(pid, key, v, U.dateTime(sample));
      obs.basedOn = [F.ref('ServiceRequest', o.id)];
      if (o.requisition) obs.identifier = [Object.assign({ use: 'secondary' }, o.requisition)];
      var done = U.clone(o); done.status = 'completed';
      put(done, 'MVZ Labor Potsdam', L('order completed', 'Auftrag erledigt'));
      put(obs, 'MVZ Labor Potsdam', L('lab result', 'Laborwert'));
      put(F.provenance([obs], F.ref('Organization', 'labor-potsdam')), 'MVZ Labor Potsdam', 'Provenance');
      advanceCarePlan(pid, F.codesOf(o.code)[0], sample);
      n++;
    });
    return n;
  }
  function postLab(pid, mmol, useNow) {
    var dose = F.lastDose(store, pid);
    var sample = now();
    if (dose && !useNow) {
      var planned = U.addHours(U.parse(dose.effectiveDateTime), 12.08);
      if (planned < sample) sample = planned;
    }
    var obs = F.lithiumLab(pid, mmol, U.dateTime(sample), dose ? dose.effectiveDateTime : null, F.goalRange(store, pid));
    var activeOrders = store.forPatient(pid, 'ServiceRequest').filter(function (s) { return s.status === 'active'; }).sort(F.byTime);
    var order = activeOrders.filter(function (s) { return F.codesOf(s.code)[0] === '74806-1'; }).pop() || activeOrders.filter(function (s) { return F.codesOf(s.code)[0] === '74806-1' || F.codesOf(s.code)[0] === '14334-7'; }).pop();
    if (order && order.requisition) obs.identifier = [Object.assign({ use: 'secondary' }, order.requisition)];
    if (order) { obs.basedOn = [F.ref('ServiceRequest', order.id)]; var done = U.clone(order); done.status = 'completed'; put(done, 'MVZ Labor Potsdam', L('order completed', 'Auftrag erledigt')); }
    put(obs, 'MVZ Labor Potsdam', L('lab result', 'Laborwert'));
    put(F.provenance([obs], F.ref('Organization', 'labor-potsdam')), 'MVZ Labor Potsdam', 'Provenance');
    var others = postCompanions(pid, activeOrders, sample);
    var nextDue = F.troughOf(obs).status === 'valid-trough' ? advanceCarePlan(pid, '74806-1', sample) : null;
    if (others) {
      var validTrough = F.troughOf(obs).status === 'valid-trough';
      toast(L('Lab results received: lithium + ', 'Laborwerte empfangen: Lithium + ') + others + L(' other tests · CarePlan dates updated', ' weitere Tests · Kontrolltermine aktualisiert') +
        (validTrough ? '' : ' · ' + L('lithium was not a valid 10–14 h trough, so its test stays due', 'Lithium war kein gültiger 10–14-h-Talspiegel, die Kontrolle bleibt fällig')));
      return obs;
    }
    if (nextDue) { toast(L('Lab Observation received: ', 'Laborwert empfangen: ') + mmol + ' mmol/L · ' + L('next lithium test due ', 'nächste Lithiumkontrolle ') + fmtDate(nextDue)); return obs; }
    toast(L('Lab Observation received: ', 'Laborwert empfangen: ') + mmol + ' mmol/L (' + F.troughOf(obs).status + ')');
    return obs;
  }
  function changeDose(pid, mg) {
    var li = F.latest(store, pid, F.loincCode('lithium'));
    put(F.lithiumDoseChange(pid, mg, F.ref('Practitioner', 'dr-weber'), li), 'Dr. Weber', L('dose change', 'Dosisänderung'));
    var cp = U.clone(store.get('CarePlan/' + pid + '-careplan'));
    if (cp) {
      cp.activity.forEach(function (a) {
        var code = F.codesOf(a.detail.code)[0];
        if (code === '74806-1' || code === '14334-7') { a.detail.scheduledPeriod.start = U.date(U.addDays(now(), 7)); a.detail.description = 'Re-check 7 days after dose change, then every 3 months'; }
      });
      put(cp, 'Dr. Weber', L('re-check in 7 days', 'Kontrolle in 7 Tagen'));
    }
    toast(L('New MedicationRequest (' + mg + ' mg) and re-check in 7 days', 'Neue Verordnung (' + mg + ' mg) und Kontrolle in 7 Tagen'));
  }
  function checkDrug(pid, atcCode, actor) {
    var drug = DRUGS.filter(function (d) { return d.atc === atcCode; })[0];
    var cls = F.interactingClass(atcCode);
    var li = F.lithiumStatement(store, pid);
    var result = { drug: drug, cls: cls };
    if (cls && li) {
      var req = F.medicationRequest(pid, atcCode, drug.text, { display: actor }, 'draft', 'proposal');
      put(req, actor, L('proposed', 'vorgeschlagen'));
      var di = F.detectedIssue(pid, [F.ref('MedicationStatement', li.id), F.ref('MedicationRequest', req.id)],
        drug.text + ' (ATC ' + atcCode + ', class ' + cls + ' ' + R.CLASS_NAMES[cls].en + ') reduces renal lithium clearance and can raise the lithium level. ' + drug.alt.en);
      put(di, 'Rules engine', 'DetectedIssue');
      result.issue = di; result.request = req;
      var model = TW.patientModel(store, pid);
      var sc = {}; sc[{ M01A: 'nsaid', C09A: 'acei', C09B: 'acei', C09C: 'arb', C09D: 'arb', C03A: 'thiazide' }[cls]] = true;
      result.forecast = TW.forecast(model, sc);
    }
    put(F.auditEvent(actor, pid, 'R', ['TREAT', 'treatment']), actor, L('interaction check', 'Wechselwirkungsprüfung'));
    state.pocResult = result;
    return result;
  }
  function resolveIssue(issueId, requestId, actor, choice) {
    var di = U.clone(store.get('DetectedIssue/' + issueId));
    if (!di) return;
    di.status = 'final';
    di.mitigation = [{ action: F.cc(F.sct('med_review'), choice), date: U.dateTime(now()), author: { display: actor } }];
    put(di, actor, L('mitigated', 'entschärft'));
    if (requestId) {
      var req = U.clone(store.get('MedicationRequest/' + requestId));
      if (req) { req.status = 'cancelled'; req.statusReason = { text: choice }; put(req, actor, L('cancelled', 'storniert')); }
    }
    toast(L('DetectedIssue resolved: ', 'DetectedIssue erledigt: ') + choice);
  }

  // ------------------------------------------------------------------ static data for views
  var SYMPTOMS = ['tremor', 'diarrhea', 'vomiting', 'ataxia', 'dysarthria', 'drowsy', 'confusion', 'fever', 'thirst', 'polyuria'];
  var SYMPTOM_TEXT = {
    tremor: ['Shaky hands (new or worse)', 'Zittern (neu oder stärker)', '✋'], diarrhea: ['Diarrhoea', 'Durchfall', '💧'],
    vomiting: ['Vomiting', 'Erbrechen', '🤢'], ataxia: ['Unsteady walking', 'Unsicherer Gang', '🚶'],
    dysarthria: ['Slurred speech', 'Verwaschene Sprache', '💬'], drowsy: ['Unusually drowsy', 'Ungewöhnlich müde', '😴'],
    confusion: ['Confused', 'Verwirrt', '❓'], fever: ['Fever', 'Fieber', '🌡'], thirst: ['Very thirsty', 'Starker Durst', '🥤'],
    polyuria: ['Passing a lot of urine', 'Viel Wasserlassen', '🚻']
  };
  var DRUGS = [
    { atc: 'M01AE01', text: 'Ibuprofen 400 mg tablet (OTC)', alt: { en: 'Consider paracetamol; if an NSAID is essential, arrange a lithium level within about a week.', de: 'Paracetamol erwägen; falls NSAR nötig, Lithiumspiegel in etwa einer Woche.' } },
    { atc: 'M01AE02', text: 'Naproxen 250 mg tablet (OTC)', alt: { en: 'Consider paracetamol instead.', de: 'Stattdessen Paracetamol erwägen.' } },
    { atc: 'M01AB05', text: 'Diclofenac 50 mg tablet', alt: { en: 'Consider paracetamol or a topical option after review.', de: 'Paracetamol oder nach Prüfung topische Option erwägen.' } },
    { atc: 'C09AA05', text: 'Ramipril 5 mg tablet', alt: { en: 'If an ACE inhibitor is needed, halve the monitoring interval and check the level in 5–7 days.', de: 'Wenn ACE-Hemmer nötig: Kontrolle in 5–7 Tagen, dann engmaschig.' } },
    { atc: 'C09CA06', text: 'Candesartan 8 mg tablet', alt: { en: 'Check the lithium level in 5–7 days after starting.', de: 'Lithiumspiegel 5–7 Tage nach Beginn kontrollieren.' } },
    { atc: 'C03AA03', text: 'Hydrochlorothiazide 25 mg tablet', alt: { en: 'Prefer a non-thiazide option; if used, close level monitoring.', de: 'Andere Option bevorzugen; sonst engmaschige Kontrolle.' } },
    { atc: 'N02BE01', text: 'Paracetamol 500 mg tablet (OTC)', alt: { en: '', de: '' } }
  ];

  // ------------------------------------------------------------------ story (5-minute demo)
  var STORY = [
    { title: ['Meet Anna', 'Das ist Anna'], tab: 'patient', phone: 'today',
      say: ['Anna, 34, has bipolar I disorder and has taken lithium for four years. Today everything is green: her last level was a valid 12-hour trough inside her personal target.', 'Anna, 34, hat eine Bipolar-I-Störung und nimmt seit vier Jahren Lithium. Heute ist alles grün: Ihr letzter Spiegel war ein gültiger 12-h-Talspiegel im Zielbereich.'],
      run: function () { state.heatSim = false; } },
    { title: ['20-second check-in', '20-Sekunden-Check-in'], tab: 'patient', phone: 'today',
      say: ['Three taps: mood, sleep, symptoms. Each answer becomes a coded FHIR Observation (local mood code, LOINC 93832-4 sleep, SNOMED CT findings). Watch the wire on the right.', 'Drei Klicks: Stimmung, Schlaf, Symptome. Jede Antwort wird eine codierte FHIR-Observation. Rechts sieht man den Datenfluss.'],
      run: function () { state.checkin = { mood: 0, sleep: 7, symptoms: {} }; saveCheckin(); } },
    { title: ['Heatwave forecast', 'Hitzewelle angekündigt'], tab: 'patient', phone: 'today',
      say: ['A 33 °C day is forecast. The rules engine adds a preventive amber alert: drink more, avoid saunas.', 'Ein 33-°C-Tag ist angekündigt. Die Regel-Engine gibt eine vorbeugende gelbe Warnung: mehr trinken, keine Sauna.'],
      run: function () { state.heatSim = true; } },
    { title: ['Ibuprofen at the walk-in clinic', 'Ibuprofen in der Notfallpraxis'], tab: 'poc', role: 'gp',
      say: ['Anna sprains her ankle. The doctor proposes ibuprofen. Because lithium is in her IPS, a DetectedIssue fires at the point of prescribing, and the Lithium Twin shows the expected rise.', 'Anna verstaucht sich den Knöchel. Ibuprofen wird vorgeschlagen. Weil Lithium in ihrer IPS steht, entsteht beim Verordnen ein DetectedIssue; der Lithium-Zwilling zeigt den erwarteten Anstieg.'],
      run: function () { state.role = 'gp'; checkDrug(PID, 'M01AE01', 'Walk-in clinic Dr. Neumann'); } },
    { title: ['Paracetamol instead', 'Stattdessen Paracetamol'], tab: 'poc', role: 'gp',
      say: ['The doctor chooses paracetamol. The DetectedIssue is closed with a coded mitigation; the ibuprofen proposal is cancelled.', 'Die Ärztin wählt Paracetamol. Das DetectedIssue wird mit codierter Maßnahme geschlossen; der Ibuprofen-Vorschlag storniert.'],
      run: function () { var r = state.pocResult; if (r && r.issue) resolveIssue(r.issue.id, r.request.id, 'Walk-in clinic Dr. Neumann', 'Paracetamol chosen instead of ibuprofen'); } },
    { title: ['Diarrhoea, then tremor', 'Durchfall, dann Zittern'], tab: 'patient', phone: 'today',
      say: ['Anna reports diarrhoea, later a new tremor. Heat + diarrhoea + tremor: no single clinician saw all three, but the engine combines them into RED and stores a RiskAssessment. Ben, her trusted person, is notified because Anna consented.', 'Anna meldet Durchfall, später neues Zittern. Hitze + Durchfall + Zittern: Keine einzelne Ärztin sah alles, die Engine kombiniert es zu ROT und speichert ein RiskAssessment. Ben wird informiert, weil Anna zugestimmt hat.'],
      run: function () { state.checkin = { mood: -1, sleep: 6, symptoms: { diarrhea: true, tremor: true } }; saveCheckin(); } },
    { title: ['Urgent level: 1.1 mmol/L', 'Notfallspiegel: 1,1 mmol/l'], tab: 'clinic', clinic: 'anna',
      say: ['The lab posts a coded Observation (LOINC 14334-7, UCUM mmol/L) with the time of last dose (LOINC 29637-6): a valid trough, 1.1 mmol/L. Dr. Weber sees it at the top of her risk-sorted list.', 'Das Labor sendet eine codierte Observation mit Zeitpunkt der letzten Einnahme (LOINC 29637-6): gültiger Talspiegel, 1,1 mmol/l. Dr. Weber sieht Anna oben in ihrer Risikoliste.'],
      run: function () {
        var order = F.serviceRequest(PID, 'lithium_trough', 'urgent', F.ref('Practitioner', 'dr-weber'), [], 'Suspected lithium toxicity (risk day red)');
        put(order, 'Dr. Weber', L('urgent order', 'Notfallauftrag'));
        postLab(PID, 1.1); state.clinicPid = PID;
      } },
    { title: ['Dose adjusted, re-check in 7 days', 'Dosis angepasst, Kontrolle in 7 Tagen'], tab: 'clinic', clinic: 'anna',
      say: ['Dr. Weber uses the Lithium Twin: on 600 mg the forecast trough falls from 1.1 to about 0.8 mmol/L within a week (the 1.1 was measured while Anna was dehydrated, so the real value is likely lower). She issues a new MedicationRequest; the CarePlan schedules a re-check in 7 days.', 'Dr. Weber nutzt den Lithium-Zwilling: Mit 600 mg sinkt der prognostizierte Talspiegel binnen einer Woche von 1,1 auf etwa 0,8 mmol/l (die 1,1 wurde bei Austrocknung gemessen, real eher niedriger). Neue Verordnung; der CarePlan plant eine Kontrolle in 7 Tagen.'],
      run: function () { state.twin = { scenario: {}, dose: 600 }; changeDose(PID, 600); } },
    { title: ['One passport, every prescriber', 'Ein Pass für alle Behandelnden'], tab: 'poc', role: 'pharmacist',
      say: ['The pharmacy sees lithium, the latest level and the drugs to avoid – but not the diagnosis, because Anna chose so. Every look is an AuditEvent Anna can see. The same IPS works in an emergency department abroad.', 'Die Apotheke sieht Lithium, den letzten Spiegel und zu meidende Mittel – aber nicht die Diagnose, weil Anna es so wollte. Jeder Zugriff ist ein AuditEvent. Dieselbe IPS funktioniert in einer Notaufnahme im Ausland.'],
      run: function () { state.role = 'pharmacist'; state.heatSim = false; } }
  ];
  function runStory(i) {
    var step = STORY[i];
    step.run();
    state.storyDone[i] = true;
    state.story = Math.min(i + 1, STORY.length - 1);
    state.tab = step.tab;
    if (step.phone) state.phoneTab = step.phone;
    if (step.role) state.role = step.role;
    if (step.clinic) state.clinicPid = step.clinic;
  }

  // ------------------------------------------------------------------ views: shell
  function header() {
    var tabs = [['overview', L('Overview', 'Überblick')], ['patient', L('Patient app', 'Patienten-App')], ['clinic', L('Clinic', 'Praxis')],
      ['poc', L('Point of care', 'Versorgung')], ['lab', L('Interop Lab', 'Interop-Labor')]];
    return '<header class="top"><div class="brand"><span class="elem" aria-hidden="true"><sup>3</sup>Li</span><span>Lithium Companion</span></div>' +
      '<nav class="tabs" aria-label="' + L('Main', 'Hauptmenü') + '">' + tabs.map(function (t) {
        return '<button data-action="tab" data-tab="' + t[0] + '"' + (state.tab === t[0] ? ' aria-current="page"' : '') + '>' + t[1] + '</button>';
      }).join('') + '</nav><div class="tools">' +
      '<button class="pill' + (state.storyOpen ? ' on' : '') + '" data-action="story-toggle">▶ ' + L('5-min story', '5-Min-Story') + '</button>' +
      '<button class="pill' + (state.lens ? ' on' : '') + '" data-action="lens" aria-pressed="' + state.lens + '" title="' + L('Show codes everywhere', 'Codes überall anzeigen') + '">{ } ' + L('Code lens', 'Code-Linse') + '</button>' +
      '<button class="pill" data-action="lang">' + (state.lang === 'en' ? 'DE' : 'EN') + '</button>' +
      '<button class="pill ghost" data-action="reset">' + L('Reset', 'Zurücksetzen') + '</button></div></header>';
  }
  function storyPanel() {
    if (!state.storyOpen) return '';
    return '<aside class="story" aria-label="' + L('Guided demo', 'Geführte Demo') + '"><div class="story-head"><strong>' + L("Anna's risky week", 'Annas riskante Woche') +
      '</strong><button class="x" data-action="story-toggle" aria-label="close">×</button></div><ol>' + STORY.map(function (s, i) {
        var cls = state.storyDone[i] ? 'done' : (i === state.story ? 'current' : '');
        return '<li class="' + cls + '"><div class="st">' + esc(s.title[state.lang === 'de' ? 1 : 0]) + '</div>' +
          (i === state.story || state.storyDone[i] ? '<p>' + esc(s.say[state.lang === 'de' ? 1 : 0]) + '</p>' : '') +
          (i === state.story && !state.storyDone[i] ? '<button class="btn primary small" data-action="story-run" data-i="' + i + '">' + L('Run step', 'Schritt ausführen') + ' ' + (i + 1) + '</button>' : '') + '</li>';
      }).join('') + '</ol><p class="muted small">' + L('Each step writes real FHIR resources. Turn on the Code lens to see every code.', 'Jeder Schritt schreibt echte FHIR-Ressourcen. Mit der Code-Linse sieht man alle Codes.') + '</p></aside>';
  }
  function footer() {
    return '<footer class="foot"><p>' + L('Prototype for teaching (HPI Digital Health Interoperability 2026/27). Pseudonymous demo data only. Thresholds are draft and need clinical sign-off. Not a medical device; never change a dose without your doctor.',
      'Lehr-Prototyp (HPI Digital Health Interoperability 2026/27). Nur pseudonyme Demodaten. Schwellenwerte sind Entwürfe und brauchen ärztliche Freigabe. Kein Medizinprodukt; Dosis nie ohne Ärztin ändern.') + '</p></footer>';
  }

  // ------------------------------------------------------------------ view: overview
  function overview() {
    var cards = [
      ['⏱', L('Trough Clock', 'Talspiegel-Uhr'), L('Every lithium level carries the time of the last dose (LOINC 29637-6). The app tells Anna when to give blood and flags levels that are not a 12-hour trough.', 'Jeder Lithiumwert trägt den Zeitpunkt der letzten Einnahme (LOINC 29637-6). Die App sagt, wann Blut abgenommen werden soll, und markiert ungültige Talspiegel.')],
      ['🧬', L('Lithium Twin', 'Lithium-Zwilling'), L('A pharmacokinetic what-if model calibrated on the patient\'s own trough: "What happens with ibuprofen? With 600 mg?" Saved as a FHIR RiskAssessment.', 'Ein pharmakokinetisches Was-wäre-wenn-Modell, kalibriert am eigenen Talspiegel. Gespeichert als FHIR RiskAssessment.')],
      ['🚦', L('Risk-day engine', 'Risikotag-Engine'), L('Heat, symptoms, new drugs, kidney and thyroid trends become one green/amber/red signal – each alert lists the FHIR resources behind it.', 'Hitze, Symptome, neue Medikamente, Nieren- und Schilddrüsentrends werden ein Ampelsignal – mit den FHIR-Ressourcen dahinter.')],
      ['🛂', L('One IPS, every prescriber', 'Eine IPS für alle'), L('The Lithium Passport is an HL7 IPS document. A role lens shows what the GP, pharmacy, emergency doctor or trusted person may see under Anna\'s Consent.', 'Der Lithium-Pass ist ein HL7-IPS-Dokument. Eine Rollenlinse zeigt, was Hausarzt, Apotheke, Notärztin oder Vertrauensperson laut Einwilligung sehen dürfen.')],
      ['📈', L('Quality you can measure', 'Messbare Qualität'), L('A live MeasureReport shows how many patients meet lithium, kidney and thyroid monitoring standards – against the 30/55/50 % audit baseline.', 'Ein MeasureReport zeigt live, wie viele Patienten die Kontrollstandards erfüllen – gegenüber 30/55/50 % im Audit.')],
      ['🔬', L('Interop Lab', 'Interop-Labor'), L('Browse every resource, build the IPS, check codes live on tx.fhir.org and sync with a real FHIR R4 server.', 'Alle Ressourcen ansehen, IPS bauen, Codes live auf tx.fhir.org prüfen und mit einem echten FHIR-R4-Server synchronisieren.')]
    ];
    return '<section class="hero"><p class="eyebrow">' + L('For people on lithium, their psychiatrist, GP and pharmacy', 'Für Menschen mit Lithium, ihre Psychiaterin, Hausarztpraxis und Apotheke') + '</p>' +
      '<h1>' + L('The safety layer around lithium.', 'Die Sicherheitsschicht rund um Lithium.') + '</h1>' +
      '<p class="lead">' + L('Lithium is the gold-standard mood stabiliser, but it works only inside a narrow window: 0.6–0.8 mmol/L for maintenance, toxicity from about 1.5. Heat, diarrhoea, ibuprofen or ramipril can push a stable patient over the edge within days. The knowledge exists – the coordination does not.',
        'Lithium ist der Goldstandard der Phasenprophylaxe, wirkt aber nur in einem engen Fenster: 0,6–0,8 mmol/l, Vergiftung ab etwa 1,5. Hitze, Durchfall, Ibuprofen oder Ramipril können innerhalb von Tagen gefährlich werden. Das Wissen ist da – die Koordination fehlt.') + '</p>' +
      '<div class="cta"><button class="btn primary big" data-action="story-start">▶ ' + L("Start the 5-minute story", '5-Minuten-Story starten') + '</button>' +
      '<button class="btn big" data-action="tab" data-tab="patient">' + L('Open patient app', 'Patienten-App öffnen') + '</button>' +
      '<button class="btn big" data-action="tab" data-tab="clinic">' + L('Open clinic', 'Praxis öffnen') + '</button></div></section>' +
      '<section class="stats"><div class="stat"><b>30 %</b><span>' + L('of patients met NICE lithium-level standards in a UK primary-care audit', 'erfüllten im britischen Hausarzt-Audit die Lithiumspiegel-Standards') + '</span></div>' +
      '<div class="stat"><b>55 %</b><span>' + L('met kidney-monitoring standards', 'erfüllten die Nierenkontrolle') + '</span></div>' +
      '<div class="stat"><b>50 %</b><span>' + L('met thyroid-monitoring standards', 'erfüllten die Schilddrüsenkontrolle') + '</span></div>' +
      '<div class="stat"><b>4</b><span>' + L('parties share responsibility: patient, psychiatrist, GP, pharmacy', 'Beteiligte teilen sich die Verantwortung: Patientin, Psychiaterin, Hausarzt, Apotheke') + '</span></div></section>' +
      '<section class="grid3">' + cards.map(function (c) { return '<article class="card feature"><div class="ico" aria-hidden="true">' + c[0] + '</div><h3>' + c[1] + '</h3><p>' + c[2] + '</p></article>'; }).join('') + '</section>' +
      '<section class="card standards"><h2>' + L('Built on open standards (Germany-ready)', 'Auf offenen Standards (für Deutschland)') + '</h2><div class="chips">' +
      ['HL7 FHIR R4 (4.0.1)', 'de.basisprofil.r4 1.6.0 (KVNR, ICD-10-GM, BfArM ATC, vital signs)', 'HL7 IPS / EU Patient Summary', 'SNOMED CT', 'LOINC', 'UCUM (German lab units)', 'WHO ATC', 'SMART on FHIR scopes', 'GDPR Art. 9 Consent'].map(function (s) { return '<span class="chip neutral">' + s + '</span>'; }).join('') +
      '</div><table class="map"><thead><tr><th>' + L('Data element', 'Datenelement') + '</th><th>FHIR</th><th>' + L('Coding', 'Kodierung') + '</th></tr></thead><tbody>' +
      [['Patient + KVNR', 'Patient', 'KVZ10 · BCP-47'], [L('Bipolar disorder', 'Bipolare Störung'), 'Condition', 'SNOMED CT 371596008 · ICD-10-GM F31.7'],
        [L('Lithium therapy', 'Lithiumtherapie'), 'MedicationStatement / Request / Administration', 'SNOMED CT 765613007 · ATC N05AN01 · UCUM mg'],
        [L('Lithium level + trough timing', 'Lithiumspiegel + Talspiegel-Zeit'), 'Observation (laboratory) + component', 'LOINC 14334-7 · 29637-6 · UCUM mmol/L, h'],
        [L('Kidney, thyroid, calcium', 'Niere, Schilddrüse, Kalzium'), 'Observation (laboratory)', 'LOINC 98979-8 · 2160-0 · 3016-3 · 2000-8'],
        [L('Symptoms, mood, sleep', 'Symptome, Stimmung, Schlaf'), 'Observation (survey)', 'SNOMED CT findings · LOINC 93832-4 · 44261-6'],
        [L('Target range', 'Zielbereich'), 'Goal', 'LOINC 74806-1 · UCUM mmol/L'], [L('Monitoring schedule', 'Kontrollplan'), 'CarePlan + ServiceRequest', 'SNOMED CT 1285702007 · LOINC'],
        [L('Interaction alert', 'Wechselwirkung'), 'DetectedIssue', 'v3 ActCode DRG · ATC classes'], [L('Risk day · Twin forecast', 'Risikotag · Prognose'), 'RiskAssessment', 'risk-probability · local'],
        [L('Sharing choices', 'Freigaben'), 'Consent', 'v3 OPTIN · IRCP · TREAT/ETREAT'], [L('Who looked', 'Wer hat geschaut'), 'AuditEvent · Provenance', 'audit-event-type'],
        [L('Clinic quality', 'Praxisqualität'), 'MeasureReport', 'measure-population'], ['Lithium Passport', 'Bundle (document) + Composition', 'IPS · LOINC 60591-5']
      ].map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td><code>' + esc(r[1]) + '</code></td><td>' + esc(r[2]) + '</td></tr>'; }).join('') + '</tbody></table></section>';
  }

  // ------------------------------------------------------------------ view: patient app
  function banner(res) {
    var top = res.alerts[0];
    var body = top ? '<b>' + esc(T(top.title)) + '</b><p>' + esc(T(top.action)) + '</p>' :
      '<b>' + L('Levels, symptoms and medicines look fine.', 'Spiegel, Symptome und Medikamente sehen gut aus.') + '</b>';
    var more = res.alerts.length ? '<details><summary>' + L('Why? Show the data behind this', 'Warum? Daten anzeigen') + ' (' + res.alerts.length + ')</summary><ul class="alerts">' +
      res.alerts.map(function (a) { return '<li class="' + a.level + '"><span class="rule">' + a.rule + '</span> ' + esc(T(a.title)) + '<div>' + a.evidence.map(refChip).join(' ') + '</div></li>'; }).join('') + '</ul></details>' : '';
    return '<div class="banner ' + res.level + '" role="status"><div class="lvl">' + levelWord(res.level) + '</div>' + body + more + '</div>';
  }
  function troughClock() {
    var dose = F.lastDose(store, PID);
    if (!dose) return '<div class="card"><h3>' + L('Trough Clock', 'Talspiegel-Uhr') + '</h3><p>' + L('No dose logged yet.', 'Noch keine Einnahme erfasst.') + '</p></div>';
    var t = U.parse(dose.effectiveDateTime), h = (Date.now() - t.getTime()) / 3600000;
    var w = SEED.troughWindow, start = U.addHours(t, w[0]), end = U.addHours(t, w[1]);
    var inWin = h >= w[0] && h <= w[1];
    var pct = Math.max(0, Math.min(1, h / 24));
    var R0 = 52, circ = 2 * Math.PI * R0;
    function arc(a0, a1, cls) {
      return '<circle class="' + cls + '" r="' + R0 + '" cx="64" cy="64" stroke-dasharray="' + (circ * (a1 - a0)).toFixed(1) + ' ' + circ.toFixed(1) +
        '" stroke-dashoffset="' + (-circ * a0).toFixed(1) + '" transform="rotate(-90 64 64)"/>';
    }
    var svg = '<svg viewBox="0 0 128 128" class="clock" role="img" aria-label="' + L('Hours since last dose', 'Stunden seit Einnahme') + ': ' + h.toFixed(1) + '">' +
      '<circle class="track" r="' + R0 + '" cx="64" cy="64"/>' + arc(w[0] / 24, w[1] / 24, 'win') + arc(0, pct, 'elapsed') +
      '<text x="64" y="62" text-anchor="middle" class="big">' + (h < 99 ? h.toFixed(1) : '99+') + ' h</text><text x="64" y="80" text-anchor="middle" class="small">' + L('since dose', 'seit Einnahme') + '</text></svg>';
    var msg = inWin ? L('Now is a valid trough window – a good time for a lithium blood test.', 'Jetzt ist ein gültiges Talspiegel-Fenster – guter Zeitpunkt für eine Blutabnahme.')
      : h < w[0] ? L('Valid blood-draw window: ', 'Gültiges Abnahmefenster: ') + fmtDateTime(start) + '–' + fmtTime(end)
        : L('Window passed. Next window: 10–14 h after your next dose.', 'Fenster vorbei. Nächstes: 10–14 h nach der nächsten Einnahme.');
    return '<div class="card clockcard"><div>' + svg + '</div><div><h3>' + L('Trough Clock', 'Talspiegel-Uhr') + lensChip(F.loinc('time_last_dose')) + '</h3>' +
      '<p class="small">' + L('Last dose', 'Letzte Einnahme') + ': <b>' + fmtDateTime(t) + '</b> (' + esc(F.text(dose.medicationCodeableConcept).replace(' prolonged-release tablet', '')) + ', ' + dose.dosage.dose.value + ' mg)</p>' +
      '<p class="' + (inWin ? 'ok' : '') + '">' + msg + '</p><div class="row"><button class="btn primary" data-action="dose" data-min="0">💊 ' + L('I took my lithium', 'Lithium genommen') + '</button>' +
      '</div><div class="row" style="margin-top:8px;align-items:center;gap:8px"><label class="small muted" for="doseTime">' + L('Or taken at', 'Oder eingenommen um') + '</label>' +
      '<input type="time" id="doseTime" value="' + new Date(Date.now() - 3600000).toTimeString().slice(0, 5) + '" style="padding:8px 10px;border:1px solid #cfd8d5;border-radius:10px;font:inherit;background:#fff;color:#14201e;color-scheme:light">' +
      '<button class="btn small" data-action="dose-at">' + L('Log this time', 'Zeit speichern') + '</button></div></div></div>';
  }
  function weatherCard() {
    var w = state.weather, txt;
    if (state.heatSim) txt = '<b>33 °C</b> ' + L('(simulated heatwave)', '(simulierte Hitzewelle)');
    else if (w.status === 'ok') txt = L('Potsdam, next 3 days: max ', 'Potsdam, nächste 3 Tage: max. ') + '<b>' + Math.round(w.max) + ' °C</b> <span class="muted small">(Open-Meteo)</span>';
    else if (w.status === 'loading') txt = L('Loading forecast…', 'Lade Vorhersage…');
    else if (w.status === 'error') txt = L('Forecast unavailable offline.', 'Vorhersage offline nicht verfügbar.');
    else txt = '';
    return '<div class="card weather"><div>☀️ ' + txt + '</div><label class="switch"><input type="checkbox" data-action="heat"' + (state.heatSim ? ' checked' : '') + '> ' + L('Simulate heatwave', 'Hitzewelle simulieren') + '</label></div>';
  }
  function checkinCard() {
    var c = state.checkin;
    var done = store.get('Observation/' + PID + '-mood-' + U.date(now()));
    var moods = [-3, -2, -1, 0, 1, 2, 3];
    return '<div class="card"><h3>' + L('Daily check-in', 'Täglicher Check-in') + (done ? ' <span class="chip green">' + L('done today', 'heute erledigt') + '</span>' : '') + '</h3>' +
      '<div class="lbl">' + L('Mood', 'Stimmung') + lensChip(F.local('mood-rating')) + '</div><div class="mood" role="group">' + moods.map(function (m) {
        return '<button data-action="mood" data-v="' + m + '" aria-pressed="' + (c.mood === m) + '">' + (m > 0 ? '+' + m : m) + '</button>';
      }).join('') + '</div><div class="moodlbl"><span>' + L('very low', 'sehr gedrückt') + '</span><span>' + L('very high', 'sehr gehoben') + '</span></div>' +
      '<div class="lbl">' + L('Sleep last night', 'Schlaf letzte Nacht') + lensChip(F.loinc('sleep')) + '</div><div class="row"><input type="range" min="2" max="12" step="0.5" value="' + c.sleep + '" data-action="sleep" aria-label="sleep hours"><b>' + c.sleep + ' h</b></div>' +
      '<div class="lbl">' + L('Noticed today?', 'Heute bemerkt?') + '</div><div class="symptoms">' + SYMPTOMS.map(function (k) {
        var t = SYMPTOM_TEXT[k];
        return '<button data-action="symptom" data-k="' + k + '" aria-pressed="' + !!c.symptoms[k] + '"><span aria-hidden="true">' + t[2] + '</span> ' + esc(state.lang === 'de' ? t[1] : t[0]) + lensChip(F.sct(k)) + '</button>';
      }).join('') + '</div><button class="btn primary wide" data-action="checkin">' + L('Save check-in', 'Check-in speichern') + '</button></div>';
  }
  function phoneToday() {
    var res = R.evaluate(store, PID, ctx());
    var hour = now().getHours();
    var greet = hour < 11 ? L('Good morning', 'Guten Morgen') : hour < 18 ? L('Hello', 'Hallo') : L('Good evening', 'Guten Abend');
    return '<h2 class="hello">' + greet + ', Anna</h2>' + banner(res) + troughClock() + weatherCard() + checkinCard();
  }
  function phoneTests() {
    var cp = store.get('CarePlan/' + PID + '-careplan');
    var due = cp ? R.dueTests(cp, now()) : [];
    var li = F.series(store, PID, F.loincCode('lithium'));
    var target = F.goalRange(store, PID);
    var dt = F.doseTime(store, PID);
    return '<h2>' + L('My tests', 'Meine Kontrollen') + '</h2><div class="card"><ul class="due">' + due.slice().reverse().map(function (d) {
      var cls = d.days > 14 ? 'red' : d.days >= 0 ? 'amber' : d.days > -14 ? 'info' : 'green';
      return '<li><span class="dot ' + cls + '"></span><div><b>' + esc(d.short) + '</b>' + lensChip({ system: SEED.systems.loinc, code: d.code }) + '<div class="small muted">' + esc(d.every) + '</div></div><div class="right">' + fmtDate(d.due) + '<div class="small">' + relDays(-d.days) + '</div></div></li>';
    }).join('') + '</ul></div><div class="card"><h3>' + L('My weight', 'Mein Gewicht') + lensChip(F.loinc('weight')) + '</h3><p class="small muted">' + L('Weight is not a blood test: you log it yourself. Last: ', 'Gewicht ist kein Bluttest: Sie tragen es selbst ein. Zuletzt: ') + (function () { var w = F.latest(store, PID, F.loincCode('weight')); return w ? '<b>' + F.value(w) + ' kg</b> (' + fmtDate(w.effectiveDateTime) + ')' : '—'; })() + '</p>' +
      '<div class="row" style="align-items:center;gap:8px"><input type="number" step="0.1" min="30" max="250" placeholder="kg" style="width:90px;padding:8px 10px;border:1px solid #cfd8d5;border-radius:10px;font:inherit;background:#fff;color:#14201e;color-scheme:light" value="' + esc(state.weightValue) + '" data-action="weightvalue" aria-label="weight kg"> kg <button class="btn small" data-action="weight">' + L('Save weight', 'Gewicht speichern') + '</button></div></div><div class="card coach"><h3>' + L('Blood-test coach', 'Blutabnahme-Coach') + '</h3><ol><li>' + L('Take your evening dose at ', 'Abenddosis um ') + '<b>' + dt + '</b>' + L(' as usual.', ' wie gewohnt.') + '</li><li>' +
      L('Next morning, give blood between ', 'Am nächsten Morgen Blutabnahme zwischen ') + '<b>' + addClock(dt, 10) + '–' + addClock(dt, 14) + '</b>' + L(' (ideally ', ' (ideal ') + addClock(dt, 12) + ').</li><li>' +
      L('Take your next dose only after the blood test.', 'Nächste Dosis erst nach der Abnahme.') + '</li></ol><button class="btn" data-action="order">' + L('Create lab order with my dose time', 'Laborauftrag mit Einnahmezeit erstellen') + '</button></div>' +
      '<div class="card"><h3>' + L('My lithium levels', 'Meine Lithiumwerte') + lensChip(F.loinc('lithium')) + '</h3>' + CH.line({
        points: li.map(function (o) { var t = F.troughOf(o), v = F.value(o); return { t: U.parse(o.effectiveDateTime), v: v, cls: t.status !== 'valid-trough' ? 'hollow' : v >= 1.5 ? 'bad' : v > target.high || v < target.low ? 'warn' : 'ok', title: v + ' mmol/L · ' + t.status }; }),
        band: target, lines: [{ v: 1.5, label: L('toxic', 'toxisch'), cls: 'bad' }], title: 'Lithium', lang: state.lang, yMin: 0, height: 170
      }) + '<p class="small muted">' + L('Green band: your target. Hollow dot: not a valid 12-hour trough.', 'Grünes Band: Ihr Zielbereich. Hohler Punkt: kein gültiger 12-h-Talspiegel.') + '</p></div>';
  }
  function addClock(hhmm, hours) {
    var p = hhmm.split(':'), m = (+p[0] * 60 + +p[1] + hours * 60) % 1440;
    return U.pad(Math.floor(m / 60)) + ':' + U.pad(m % 60);
  }
  // ------------------------------------------------------------------ Lithium Passport
  var TROUGH_WORDS = {
    'valid-trough': ['valid 12-h trough', 'gültiger 12-h-Talspiegel'], 'outside-window': ['outside the 10–14 h window', 'außerhalb des 10–14-h-Fensters'],
    'timing-unknown': ['dose time unknown', 'Einnahmezeit unbekannt']
  };
  function troughWord(status, lang) { var w = TROUGH_WORDS[status] || [status, status]; return lang === 'de' ? w[1] : w[0]; }
  /** Facts shared by the readable card and the QR text, so both always say the same. */
  function passportFacts(bundle) {
    var choices = C.parse(store.get('Consent/' + PID + '-consent'));
    var li = F.latest(store, PID, F.loincCode('lithium'));
    var cond = bundle.entry.filter(function (e) { return e.resource.resourceType === 'Condition'; })[0];
    var allergies = bundle.entry.filter(function (e) { return e.resource.resourceType === 'AllergyIntolerance'; }).map(function (e) { return F.text(e.resource.code); });
    var rp = store.forPatient(PID, 'RelatedPerson')[0];
    var phone = rp && rp.telecom ? rp.telecom.filter(function (t) { return t.system === 'phone'; })[0] : null;
    var icd = cond ? cond.resource.code.coding.filter(function (c) { return /icd-10/.test(c.system); })[0] : null;
    return {
      p: patient(), dose: F.currentDose(store, PID), target: F.goalRange(store, PID), li: li,
      liDays: li ? U.dayDiff(U.parse(li.effectiveDateTime), now()) : null, trough: li ? F.troughOf(li).status : null,
      diagnosis: cond ? { text: F.text(cond.resource.code), icd: icd ? icd.code : '' } : null,
      allergies: allergies,
      contact: choices.emergency && choices.emergencyContact && rp ? { name: F.name(rp), relation: (rp.relationship && F.text(rp.relationship[0]).split(',')[0]) || '', phone: phone ? phone.value : '' } : null,
      created: U.date(now())
    };
  }
  /** Bilingual (German / English) plain text for the offline QR code: readable by any phone camera, in Germany and abroad. */
  function passportText(bundle) {
    var f = passportFacts(bundle);
    var lines = [
      // kept short on purpose: every byte makes the QR code denser and harder to scan from a phone screen
      'LITHIUM-PASS (HL7 IPS)',
      F.name(f.p) + ' *' + f.p.birthDate + ' KVNR ' + f.p.identifier[0].value,
      'LITHIUM ' + f.dose + ' mg/Tag/day (ATC N05AN01)',
      f.li ? 'Spiegel/Level ' + F.value(f.li) + ' mmol/L ' + F.when(f.li).slice(0, 10) + ' (' + f.trough + ')' : 'Kein Spiegel/No level',
      'Ziel/Target ' + f.target.low + '-' + f.target.high + '; toxisch/toxic >=1.5 mmol/L',
      'MEIDEN/AVOID: NSAR/NSAID, ACE-Hemmer/ACEi, Sartane/ARB, Thiazide',
      'Intox: Lithium stop, Spiegel/level + U&E',
      f.diagnosis ? 'Diagnose/Diagnosis: ' + (f.diagnosis.icd ? 'ICD-10-GM ' + f.diagnosis.icd : f.diagnosis.text) : 'Diagnose zurückgehalten/Diagnosis withheld',
      'Allergien/Allergies: ' + (f.allergies.length && !/no known/i.test(f.allergies.join()) ? f.allergies.join(', ') : 'keine/none')
    ];
    if (f.contact) lines.push('Notfall/Emergency: ' + f.contact.name + (f.contact.phone ? ' ' + f.contact.phone : ''));
    lines.push('Stand/Created ' + f.created);
    return lines.join('\n');
  }
  // patient-friendly names for the LOINC codes in the passport (the full LOINC name stays in the IPS JSON)
  var PASS_NAMES = { '14334-7': ['Lithium level', 'Lithiumspiegel'], '74806-1': ['Lithium level (12-h trough)', 'Lithiumspiegel (12-h-Talspiegel)'],
    '98979-8': ['Kidney function (eGFR)', 'Nierenfunktion (eGFR)'], '2160-0': ['Creatinine', 'Kreatinin'], '2951-2': ['Sodium', 'Natrium'],
    '2000-8': ['Calcium', 'Kalzium'], '3016-3': ['Thyroid (TSH)', 'Schilddrüse (TSH)'], '29463-7': ['Body weight', 'Körpergewicht'] };
  var PRETTY_UNITS = { 'mL/min/{1.73_m2}': 'mL/min/1.73 m²', 'm[IU]/L': 'mIU/L' };
  function passName(concept) { var n = PASS_NAMES[F.codesOf(concept)[0]]; return n ? (state.lang === 'de' ? n[1] : n[0]) : F.text(concept); }
  /** Human-readable summary of what one IPS section contains. */
  function sectionItems(sec, bundle) {
    if (!sec.entry) {
      var withheld = F.codesOf(sec.emptyReason).indexOf('withheld') >= 0;
      return '<div class="small muted">' + (withheld ? L('Hidden – you chose not to share your diagnosis.', 'Verborgen – Sie haben die Diagnose nicht freigegeben.') : esc(F.text(sec.emptyReason))) + '</div>';
    }
    var byRef = {};
    bundle.entry.forEach(function (e) { byRef[e.resource.resourceType + '/' + e.resource.id] = e.resource; });
    var items = [].concat.apply([], sec.entry.map(function (en) {
      var r = byRef[en.reference];
      if (!r) return [];
      if (r.resourceType === 'MedicationStatement') return [F.text(r.medicationCodeableConcept) + (r.dosage && r.dosage[0].text ? ' – ' + r.dosage[0].text : '')];
      if (r.resourceType === 'CarePlan') {
        return (r.activity || []).map(function (a) { return passName(a.detail.code) + ' – ' + L('due ', 'fällig ') + fmtDate(a.detail.scheduledPeriod.start); });
      }
      if (r.resourceType === 'Observation') {
        var u = r.valueQuantity ? (r.valueQuantity.unit || r.valueQuantity.code) : '', unit = u ? ' ' + (PRETTY_UNITS[u] || u) : '';
        var lithium = F.codesOf(r.code).indexOf(F.loincCode('lithium')) >= 0;
        return [passName(r.code) + ': ' + F.value(r) + unit + (lithium ? ' (' + troughWord(F.troughOf(r).status, state.lang) + ')' : '') + ' · ' + fmtDate(F.when(r))];
      }
      return [F.text(r.code)];
    }));
    return '<ul class="items">' + items.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>';
  }
  function phonePassport() {
    var choices = C.parse(store.get('Consent/' + PID + '-consent'));
    var bundle = IPS.build(store, PID, { withholdDiagnosis: !choices.emergencyDiagnosis });
    state.lastIps = bundle;
    var f = passportFacts(bundle);
    var text = passportText(bundle), svg;
    try { svg = LC.qr.toSvg(LC.qr.encode(text, 'M'), { label: L('Lithium Passport QR code', 'QR-Code Lithium-Pass') }); } catch (e) { svg = '<p>' + esc(e.message) + '</p>'; }
    var comp = bundle.entry[0].resource;
    // freshness: an old or untimed level makes the passport misleading in an emergency
    var warn = [];
    if (!f.li) warn.push(L('No lithium level on record yet. Book a blood test.', 'Noch kein Lithiumspiegel gespeichert. Bitte Blutabnahme vereinbaren.'));
    else {
      if (f.liDays > 91) warn.push(L('Your last level is ' + f.liDays + ' days old (more than 3 months). Emergency teams would see an outdated value – book a blood test.', 'Ihr letzter Spiegel ist ' + f.liDays + ' Tage alt (über 3 Monate). Notfallteams sähen einen veralteten Wert – bitte Blutabnahme vereinbaren.'));
      if (f.trough !== 'valid-trough') warn.push(L('Your last level was not a valid 12-hour trough (' + troughWord(f.trough, 'en') + '), so it is hard to interpret.', 'Ihr letzter Spiegel war kein gültiger 12-h-Talspiegel (' + troughWord(f.trough, 'de') + ') und ist schwer zu deuten.'));
    }
    function hidden(t) { return { html: '<i>' + esc(t) + '</i>' }; }
    var card = [
      [L('Name', 'Name'), F.name(f.p) + ', *' + fmtDate(f.p.birthDate)],
      [L('Takes', 'Nimmt'), 'Lithium carbonate ' + f.dose + ' mg ' + L('per day', 'pro Tag')],
      [L('Last level', 'Letzter Spiegel'), f.li ? F.value(f.li) + ' mmol/L · ' + fmtDate(f.li.effectiveDateTime) + ' · ' + troughWord(f.trough, state.lang) : '—'],
      [L('Target', 'Zielbereich'), f.target.low + '–' + f.target.high + ' mmol/L · ' + L('toxic from 1.5', 'toxisch ab 1,5')],
      [L('Avoid', 'Meiden'), L('NSAIDs (e.g. ibuprofen), ACE inhibitors, sartans, thiazides – unless the level is checked', 'NSAR (z. B. Ibuprofen), ACE-Hemmer, Sartane, Thiazide – nur mit Spiegelkontrolle')],
      [L('If toxicity is suspected', 'Bei Verdacht auf Vergiftung'), L('withhold lithium, urgent level + electrolytes', 'Lithium pausieren, Notfall-Spiegel + Elektrolyte')],
      [L('Diagnosis', 'Diagnose'), f.diagnosis ? f.diagnosis.text + (f.diagnosis.icd ? ' (ICD-10-GM ' + f.diagnosis.icd + ')' : '') : hidden(L('hidden by you', 'von Ihnen verborgen'))],
      [L('Allergies', 'Allergien'), f.allergies.length ? f.allergies.join(', ') : L('none known', 'keine bekannt')],
      [L('Emergency contact', 'Notfallkontakt'), f.contact ? f.contact.name + (f.contact.relation ? ' (' + f.contact.relation + ')' : '') + (f.contact.phone ? ' · ' + f.contact.phone : '') : hidden(L('not shared', 'nicht freigegeben'))]
    ];
    return '<h2>' + L('My Lithium Passport', 'Mein Lithium-Pass') + '</h2>' +
      (warn.length ? '<div class="card passwarn" role="alert">' + warn.map(function (w) { return '<p>⚠ ' + esc(w) + '</p>'; }).join('') + '</div>' : '') +
      '<div class="card passport"><div class="qr">' + svg + '</div><p class="small muted">' +
      L('Works offline: any phone camera reads the emergency summary (German + English). The full IPS document is shared via FHIR.', 'Funktioniert offline: jede Handykamera liest die Notfallzusammenfassung (Deutsch + Englisch). Die vollständige IPS wird per FHIR geteilt.') + '</p>' +
      '<h3>' + L('What a paramedic sees when scanning', 'Das sieht der Rettungsdienst beim Scannen') + '</h3><table class="passcard"><tbody>' + card.map(function (r) {
        return '<tr><th>' + esc(r[0]) + '</th><td>' + (typeof r[1] === 'object' ? r[1].html : esc(r[1])) + '</td></tr>';
      }).join('') + '</tbody></table><p class="small muted">' + L('Created ', 'Stand ') + fmtDate(f.created) + ' · ' + L('the QR code holds a short German + English version of this card.', 'der QR-Code enthält eine Kurzfassung dieser Karte auf Deutsch und Englisch.') + '</p>' +
      '<label class="switch"><input type="checkbox" data-action="consent" data-k="emergencyDiagnosis"' + (choices.emergencyDiagnosis ? ' checked' : '') + '> ' + L('Show my diagnosis in the passport', 'Diagnose im Pass zeigen') + '</label>' +
      '<label class="switch"><input type="checkbox" data-action="consent" data-k="emergencyContact"' + (choices.emergencyContact ? ' checked' : '') + '> ' + L('Show Ben as my emergency contact', 'Ben als Notfallkontakt zeigen') + '</label>' +
      '<button class="btn small" data-action="passport-text">' + (state.showQrText ? L('Hide QR text', 'QR-Text ausblenden') : L('Show exact QR text', 'Genauen QR-Text zeigen')) + '</button>' +
      (state.showQrText ? '<pre class="qrtext">' + esc(text) + '</pre>' : '') + '</div>' +
      '<div class="card"><h3>IPS ' + L('sections', 'Abschnitte') + '</h3><ul class="sections">' + comp.section.map(function (s) {
        var n = s.entry ? s.entry.length : 0;
        return '<li><div class="shead"><b>' + esc(s.title) + '</b><span class="small muted">' + (s.entry ? n + ' ' + (n === 1 ? L('entry', 'Eintrag') : L('entries', 'Einträge')) : '') + lensChip(s.code.coding[0]) + '</span></div>' + sectionItems(s, bundle) + '</li>';
      }).join('') + '</ul><div class="row"><button class="btn small" data-action="inspect-ips">' + L('View IPS JSON', 'IPS-JSON ansehen') + '</button><button class="btn small" data-action="download-ips">' + L('Download IPS', 'IPS herunterladen') + '</button></div></div>';
  }
  function phonePrivacy() {
    var consent = store.get('Consent/' + PID + '-consent');
    var c = C.parse(consent);
    var rows = [
      ['gpLabs', L('GP Dr. Koch sees my lab results', 'Hausarzt Dr. Koch sieht meine Laborwerte')],
      ['gpMood', L('GP also sees my mood and sleep diary', 'Hausarzt sieht auch mein Stimmungs- und Schlaftagebuch')],
      ['pharmacy', L('My pharmacy sees lithium, levels and drugs to avoid', 'Apotheke sieht Lithium, Spiegel und zu meidende Mittel')],
      ['pharmacyDiagnosis', L('My pharmacy also sees my diagnosis', 'Apotheke sieht auch meine Diagnose')],
      ['emergency', L('Emergency teams may open my passport (also abroad)', 'Notfallteams dürfen meinen Pass öffnen (auch im Ausland)')],
      ['emergencyDiagnosis', L('…including my diagnosis', '…einschließlich Diagnose')],
      ['emergencyContact', L('…and Ben as my emergency contact', '…und Ben als Notfallkontakt')],
      ['trustedAlerts', L('Tell Ben (trusted person) about red alerts', 'Ben (Vertrauensperson) bei roter Warnung informieren')]
    ];
    var audits = store.all('AuditEvent').filter(function (a) { return (a.entity || []).some(function (e) { return e.what && e.what.reference === 'Patient/' + PID; }); }).sort(F.byTime).reverse().slice(0, 8);
    return '<h2>' + L('Sharing & privacy', 'Freigaben & Datenschutz') + '</h2><div class="card"><p class="small muted">' + L('Psychiatrist Dr. Weber always sees everything (treatment contract). Everything else is your choice and is stored as a FHIR Consent.', 'Psychiaterin Dr. Weber sieht alles (Behandlungsvertrag). Alles andere entscheiden Sie – gespeichert als FHIR Consent.') + '</p>' +
      rows.map(function (r) { return '<label class="switch"><input type="checkbox" data-action="consent" data-k="' + r[0] + '"' + (c[r[0]] ? ' checked' : '') + '> ' + r[1] + '</label>'; }).join('') +
      '<button class="btn small" data-action="inspect" data-key="Consent/' + PID + '-consent">Consent JSON</button></div>' +
      '<div class="card"><h3>' + L('Who looked at my data', 'Wer hat meine Daten angesehen') + '</h3>' + (audits.length ? '<ul class="audit">' + audits.map(function (a) {
        return '<li><b>' + esc(a.agent[0].who.display || a.agent[0].who.reference) + '</b><span class="small muted">' + fmtDateTime(a.recorded) + '</span></li>';
      }).join('') + '</ul>' : '<p class="muted small">' + L('No access yet today.', 'Heute noch kein Zugriff.') + '</p>') + '</div>' +
      '<div class="card"><h3>' + L('My agreement while well', 'Meine Vereinbarung in gesunden Zeiten') + '</h3><p class="small">' + L('If my mood is very high for 3 days, the app may remind me to call Dr. Weber and may not be switched off for 7 days. (Advance agreement, reviewed every 6 months.)', 'Wenn meine Stimmung 3 Tage sehr gehoben ist, darf mich die App an einen Anruf bei Dr. Weber erinnern und 7 Tage nicht abgeschaltet werden. (Vorausverfügung, halbjährlich überprüft.)') + '</p>' +
      '<button class="btn small" data-action="export">' + L('Export all my data (FHIR Bundle)', 'Alle meine Daten exportieren (FHIR-Bundle)') + '</button></div>';
  }
  function wirePanel() {
    var items = store.wire.slice(0, 12);
    var sel = state.inspect ? store.get(state.inspect) : null;
    return '<aside class="wire"><h3>' + L('What just happened in FHIR', 'Was gerade in FHIR passiert ist') + '</h3>' + (items.length ? '<ul>' + items.map(function (w) {
      return '<li><span class="m ' + w.method + '">' + w.method + '</span> <button class="link" data-action="inspect" data-key="' + esc(w.key) + '">' + esc(w.key) + '</button><div class="small muted">' + esc(w.actor) + (w.note ? ' · ' + esc(w.note) : '') + ' · ' + fmtTime(w.time) + '</div></li>';
    }).join('') + '</ul>' : '<p class="muted small">' + L('Use the app – every action appears here as a FHIR interaction.', 'Nutzen Sie die App – jede Aktion erscheint hier als FHIR-Interaktion.') + '</p>') +
      (sel ? '<div class="inspector"><div class="row between"><b>' + esc(state.inspect) + '</b><button class="x" data-action="inspect-close" aria-label="close">×</button></div>' + codesTable(sel) + json(sel) + '</div>' : '') + '</aside>';
  }
  function codesTable(res) {
    var rows = [];
    JSON.stringify(res, function (k, v) {
      if (v && typeof v === 'object' && typeof v.system === 'string' && typeof v.code === 'string' && rows.length < 14) {
        rows.push([F.systemLabel(v.system), v.code, v.display || F.describe(v.system, v.code) || '']);
      }
      return v;
    });
    if (!rows.length) return '';
    return '<table class="codes"><tbody>' + rows.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td><code>' + esc(r[1]) + '</code></td><td>' + esc(r[2]) + '</td></tr>'; }).join('') + '</tbody></table>';
  }
  function patientView() {
    var tabs = [['today', L('Today', 'Heute')], ['tests', L('Tests', 'Kontrollen')], ['passport', L('Passport', 'Pass')], ['privacy', L('Privacy', 'Freigaben')]];
    var body = state.phoneTab === 'tests' ? phoneTests() : state.phoneTab === 'passport' ? phonePassport() : state.phoneTab === 'privacy' ? phonePrivacy() : phoneToday();
    return '<section class="phone-stage"><div class="phone"><div class="phone-head"><span>Lithium Companion</span><span>' + fmtTime(now()) + '</span></div><div class="phone-body">' + body +
      '</div><nav class="phone-tabs">' + tabs.map(function (t) { return '<button data-action="phone" data-t="' + t[0] + '"' + (state.phoneTab === t[0] ? ' aria-current="page"' : '') + '>' + t[1] + '</button>'; }).join('') + '</nav></div>' + wirePanel() + '</section>';
  }

  // ------------------------------------------------------------------ view: clinic
  function clinicView() {
    var c = ctx();
    var pts = store.all('Patient').map(function (p) {
      var res = R.evaluate(store, p.id, p.id === PID ? c : { now: c.now });
      return { p: p, res: res, li: F.latest(store, p.id, F.loincCode('lithium')) };
    }).sort(function (a, b) { return b.res.rank - a.res.rank || b.res.alerts.length - a.res.alerts.length || F.name(a.p).localeCompare(F.name(b.p)); });
    var ev = Q.evaluate(store, now());
    var bars = Q.STANDARDS.map(function (s) { return { label: T(s), value: ev.pids.length ? 100 * ev.met[s.id].length / ev.pids.length : 0, baseline: s.baseline }; });
    var sel = pts.filter(function (x) { return x.p.id === state.clinicPid; })[0] || pts[0];
    return '<section class="quality card"><div><h2>' + L('Monitoring standards met (live MeasureReport)', 'Erfüllte Kontrollstandards (live MeasureReport)') + '</h2><p class="small muted">' +
      L('Bar: this clinic today. Line: UK audit baseline (30 / 55 / 50 %).', 'Balken: diese Praxis heute. Strich: britisches Audit (30 / 55 / 50 %).') + '</p></div>' + CH.bars(bars) +
      '<button class="btn small" data-action="measure">MeasureReport JSON</button></section><section class="clinic"><div class="plist" role="list">' +
      pts.map(function (x) {
        var t = x.li ? F.troughOf(x.li) : null;
        var since = x.li ? U.dayDiff(U.parse(x.li.effectiveDateTime), now()) : null;
        return '<button class="prow" role="listitem" data-action="clinic-pick" data-pid="' + x.p.id + '" aria-current="' + (x.p.id === sel.p.id) + '"><span class="stripe ' + x.res.level + '"></span><div><b>' + esc(F.name(x.p)) + '</b> <span class="muted small">' + U.age(x.p.birthDate, now()) + ' ' + L('y', 'J.') + '</span><div class="small">' +
          esc(x.res.alerts[0] ? T(x.res.alerts[0].title) : L('No alerts', 'Keine Warnungen')) + '</div></div><div class="right small">' + (x.li ? '<b>' + F.value(x.li) + '</b> mmol/L<div class="' + (t.status === 'valid-trough' ? 'ok' : 'warnt') + '">' +
          (t.status === 'valid-trough' ? L('valid trough', 'Talspiegel ok') : L('not a trough', 'kein Talspiegel')) + '</div><div class="muted">' + relDays(-since) + '</div>' : '—') + '</div></button>';
      }).join('') + '</div><div class="detail">' + clinicDetail(sel.p, sel.res) + '</div></section>';
  }
  function clinicDetail(p, res) {
    var pid = p.id;
    var cond = store.forPatient(pid, 'Condition')[0];
    var target = F.goalRange(store, pid);
    var dose = F.currentDose(store, pid);
    function chart(key, title, band, lines, unitLabel) {
      var s = F.series(store, pid, F.loincCode(key));
      return '<div class="card"><h4>' + title + lensChip(F.loinc(key)) + ' <span class="muted small">' + esc(unitLabel) + '</span></h4>' + CH.line({
        points: s.map(function (o) {
          var v = F.value(o), interp = o.interpretation ? o.interpretation[0].coding[0].code : 'N';
          var cls = key === 'lithium' && F.troughOf(o).status !== 'valid-trough' ? 'hollow' : interp === 'HH' ? 'bad' : interp === 'N' ? 'ok' : 'warn';
          return { t: U.parse(o.effectiveDateTime), v: v, cls: cls, title: fmtDate(o.effectiveDateTime) + ': ' + v };
        }), band: band, lines: lines, title: title, lang: state.lang, height: 160, yMin: key === 'lithium' ? 0 : undefined
      }) + '</div>';
    }
    var issues = store.forPatient(pid, 'DetectedIssue').sort(F.byTime).reverse();
    var cp = store.get('CarePlan/' + pid + '-careplan');
    return '<div class="card phead"><div><h2>' + esc(F.name(p)) + '</h2><div class="small muted">' + fmtDate(p.birthDate) + ' · KVNR ' + esc(p.identifier[0].value) + lensChip(p.identifier[0].type.coding[0]) + '</div>' +
      (cond ? '<div class="small">' + esc(F.text(cond.code)) + ' ' + cond.code.coding.map(function (c) { return '<span class="chip neutral">' + esc(F.systemLabel(c.system)) + ' ' + esc(c.code) + '</span>'; }).join(' ') + '</div>' : '') +
      '</div><div class="right"><div class="big">' + dose + ' mg</div><div class="small muted">' + L('target', 'Ziel') + ' ' + target.low + '–' + target.high + ' mmol/L</div></div></div>' +
      '<div class="card"><h3>' + L('Alerts', 'Warnungen') + ' <span class="chip ' + res.level + '">' + levelWord(res.level) + '</span></h3>' + (res.alerts.length ? '<ul class="alerts">' + res.alerts.map(function (a) {
        return '<li class="' + a.level + '"><span class="rule">' + a.rule + '</span> <b>' + esc(T(a.title)) + '</b><div class="small">' + esc(T(a.action)) + '</div><div>' + a.evidence.map(refChip).join(' ') + '</div></li>';
      }).join('') + '</ul>' : '<p class="muted">' + L('No alerts.', 'Keine Warnungen.') + '</p>') + '</div>' +
      (issues.length ? '<div class="card"><h3>' + L('Interaction inbox (DetectedIssue)', 'Wechselwirkungen (DetectedIssue)') + '</h3><ul class="issues">' + issues.map(function (d) {
        var req = (d.implicated || []).filter(function (i) { return i.reference.indexOf('MedicationRequest/') === 0; })[0];
        return '<li><span class="chip ' + (d.status === 'preliminary' ? 'amber' : 'green') + '">' + d.status + '</span> ' + esc(d.detail) + (d.mitigation ? '<div class="small ok">✓ ' + esc(d.mitigation[0].action.text || '') + '</div>' : '') +
          (d.status === 'preliminary' ? '<div class="row"><button class="btn small" data-action="resolve" data-id="' + d.id + '" data-req="' + (req ? req.reference.split('/')[1] : '') + '" data-choice="Lithium level arranged in 5-7 days">' + L('Arrange level in 5–7 days', 'Spiegel in 5–7 Tagen') + '</button>' +
            '<button class="btn small" data-action="resolve" data-id="' + d.id + '" data-req="' + (req ? req.reference.split('/')[1] : '') + '" data-choice="Alternative drug chosen">' + L('Choose alternative', 'Alternative wählen') + '</button></div>' : '') + ' ' + refChip('DetectedIssue/' + d.id) + '</li>';
      }).join('') + '</ul></div>' : '') +
      '<div class="charts">' + chart('lithium', 'Lithium', target, [{ v: 1.5, label: L('toxic', 'toxisch'), cls: 'bad' }], 'mmol/L') +
      chart('egfr', 'eGFR (CKD-EPI 2021)', { low: 60, high: null }, [], 'mL/min/1.73m²') + chart('tsh', 'TSH', { low: 0.27, high: 4.2 }, [], 'mIU/L') + chart('calcium', L('Calcium', 'Kalzium'), { low: 2.2, high: 2.6 }, [], 'mmol/L') + '</div>' +
      twinCard(pid) +
      '<div class="card"><h3>' + L('Monitoring plan (CarePlan)', 'Kontrollplan (CarePlan)') + lensChip(F.sct('lithium_monitoring')) + '</h3><table class="map"><tbody>' + (cp ? R.dueTests(cp, now()).map(function (d) {
        return '<tr><td>' + esc(d.label) + lensChip({ system: SEED.systems.loinc, code: d.code }) + '</td><td>' + fmtDate(d.due) + '</td><td class="' + (d.days > 14 ? 'bad' : d.days >= 0 ? 'warnt' : '') + '">' + relDays(-d.days) + '</td></tr>';
      }).join('') : '') + '</tbody></table></div>' +
      '<div class="card"><h3>' + L('Simulate the lab', 'Labor simulieren') + '</h3><div class="row"><input type="number" step="0.01" min="0.1" max="3" value="' + esc(state.labValue) + '" data-action="labvalue" aria-label="lithium mmol/L"> mmol/L ' +
      '</div><div class="row" style="margin-top:8px;align-items:center;gap:8px"><span class="small muted">' + L('Same blood draw, if ordered:', 'Gleiche Blutabnahme, falls bestellt:') + '</span>' +
      ['egfr', 'calcium', 'tsh'].map(function (k) { return '<label class="small">' + { egfr: 'eGFR', calcium: 'Ca', tsh: 'TSH' }[k] + ' <input type="number" step="0.01" style="width:70px" value="' + esc(state.labExtra[k]) + '" data-action="labextra" data-k="' + k + '" aria-label="' + k + '"></label>'; }).join(' ') +
      '</div><div class="row" style="margin-top:8px">' +
      '<button class="btn" data-action="postlab" data-pid="' + pid + '">' + L('Post trough result', 'Talspiegel senden') + '</button><button class="btn small" data-action="postlab" data-pid="' + pid + '" data-now="1">' + L('Post as random-time sample', 'Als Zufallsabnahme senden') + '</button></div></div>';
  }
  function twinCard(pid) {
    var model = TW.patientModel(store, pid);
    var dose = state.twin.dose || model.doseMg;
    var f = TW.forecast(model, state.twin.scenario, dose);
    var keys = Object.keys(TW.FACTORS);
    var change = (f.day7 / f.baseline - 1) * 100;
    var verdict = f.toxic !== null ? L('reaches the toxic range on day ', 'erreicht den toxischen Bereich an Tag ') + f.toxic :
      f.aboveTarget === 0 ? L('stays above the target range', 'bleibt über dem Zielbereich') :
      f.aboveTarget !== null ? L('rises above target from day ', 'steigt ab Tag ') + f.aboveTarget + L('', ' über den Zielbereich') :
        f.day7 < model.target.low ? L('stays below target', 'bleibt unter dem Zielbereich') : L('stays inside the target range', 'bleibt im Zielbereich');
    return '<div class="card twincard"><h3>🧬 ' + L('Lithium Twin – what if?', 'Lithium-Zwilling – was wäre wenn?') + lensChip(F.local('lithium-twin')) + '</h3><p class="small muted">' +
      (model.method === 'calibrated' ? L('Calibrated on the valid trough of ', 'Kalibriert am gültigen Talspiegel vom ') + fmtDate(model.calibratedOn.effectiveDateTime) + ' (' + F.value(model.calibratedOn) + ' mmol/L)' :
        L('No valid trough yet – estimated from eGFR.', 'Noch kein gültiger Talspiegel – Schätzung aus eGFR.')) +
      ' · CL ' + model.clearance.toFixed(2) + ' L/h · V ' + model.V.toFixed(0) + ' L · t½ ' + model.halfLife.toFixed(0) + ' h</p><div class="chips">' + keys.map(function (k) {
        return '<button class="chip toggle" data-action="twin-sc" data-k="' + k + '" aria-pressed="' + !!state.twin.scenario[k] + '">' + esc(T(TW.FACTORS[k])) + '</button>';
      }).join('') + '</div><div class="row"><label>' + L('Daily dose', 'Tagesdosis') + ' <select data-action="twin-dose">' + [400, 600, 800, 1000, 1200].map(function (d) {
        return '<option value="' + d + '"' + (d === dose ? ' selected' : '') + '>' + d + ' mg</option>';
      }).join('') + '</select></label></div>' + CH.twin(f, { toxicLabel: L('toxic 1.5', 'toxisch 1,5'), dayLabel: L('d', 'T') }) +
      '<p><b>' + L('Forecast: ', 'Prognose: ') + '</b>' + L('trough ', 'Talspiegel ') + f.baseline.toFixed(2) + ' → <b>' + f.day7.toFixed(2) + ' mmol/L</b> ' + L('on day 7', 'an Tag 7') + ' (' + (change >= 0 ? '+' : '') + change.toFixed(0) + ' %); ' + verdict + '. ' +
      L('New steady state after about ', 'Neues Fließgleichgewicht nach etwa ') + f.steadyStateDays + L(' days → re-check level on day ', ' Tagen → Kontrolle an Tag ') + f.recheckDays + '.</p>' +
      '<p class="small muted">' + L('Clearance factors: ', 'Clearance-Faktoren: ') + keys.filter(function (k) { return state.twin.scenario[k]; }).map(function (k) { return esc(T(TW.FACTORS[k])) + ' ×' + TW.FACTORS[k].factor + ' (' + esc(TW.FACTORS[k].src) + ')'; }).join('; ') +
      (keys.some(function (k) { return state.twin.scenario[k]; }) ? '' : L('none selected', 'keine gewählt')) + '. ' + L('Illustrative model for discussion – not a dosing instruction.', 'Illustratives Modell zur Besprechung – keine Dosierungsanweisung.') + '</p>' +
      '<div class="row"><button class="btn small" data-action="twin-save" data-pid="' + pid + '">' + L('Save as RiskAssessment', 'Als RiskAssessment speichern') + '</button>' +
      '<button class="btn small primary" data-action="dose-change" data-pid="' + pid + '" data-mg="' + dose + '"' + (dose === F.currentDose(store, pid) ? ' disabled' : '') + '>' + L('Prescribe ', 'Verordnen: ') + dose + ' mg</button></div></div>';
  }

  // ------------------------------------------------------------------ view: point of care (role lens)
  function pocView() {
    var roles = ['psychiatrist', 'gp', 'pharmacist', 'emergency', 'trusted'];
    var consent = store.get('Consent/' + PID + '-consent');
    var role = state.role;
    var visible = store.forPatient(PID).filter(function (r) { return r.resourceType !== 'AuditEvent' && r.resourceType !== 'Provenance' && r.resourceType !== 'Consent'; });
    var byType = {};
    visible.forEach(function (r) {
      var k = r.resourceType + (r.resourceType === 'Observation' ? ' (' + (r.category ? r.category[0].coding[0].code : '') + ')' : '');
      byType[k] = byType[k] || { yes: 0, no: 0 };
      byType[k][C.allows(consent, role, r) ? 'yes' : 'no']++;
    });
    var scopes = C.scopes(consent, role);
    var drugPicker = (role === 'gp' || role === 'pharmacist' || role === 'emergency' || role === 'psychiatrist') ?
      '<div class="card"><h3>' + (role === 'pharmacist' ? L('Counter check: OTC or prescription', 'Prüfung am HV-Tisch') : L('Prescribing check', 'Verordnungsprüfung')) + '</h3><div class="row"><select data-action="poc-drug">' + DRUGS.map(function (d) {
        return '<option value="' + d.atc + '"' + (d.atc === state.pocDrug ? ' selected' : '') + '>' + esc(d.text) + ' – ATC ' + d.atc + '</option>';
      }).join('') + '</select><button class="btn primary" data-action="poc-check">' + L('Check against lithium', 'Gegen Lithium prüfen') + '</button></div>' + pocResult() + '</div>' : '';
    return '<section class="poc"><div class="roles" role="tablist">' + roles.map(function (r) {
      return '<button role="tab" data-action="role" data-r="' + r + '" aria-selected="' + (role === r) + '">' + esc(T(C.ROLES[r])) + '</button>';
    }).join('') + '</div><div class="pocgrid"><div>' + drugPicker + roleSummary(role, consent) + '</div><div><div class="card"><h3>' + L('What this role may see (Consent)', 'Was diese Rolle sehen darf (Consent)') + '</h3><table class="map"><tbody>' +
      Object.keys(byType).sort().map(function (k) {
        var v = byType[k];
        return '<tr><td><code>' + esc(k) + '</code></td><td class="' + (v.yes ? 'ok' : 'bad') + '">' + (v.yes ? '✓ ' + v.yes : '') + '</td><td class="muted">' + (v.no ? '✕ ' + v.no + ' ' + L('hidden', 'verborgen') : '') + '</td></tr>';
      }).join('') + '</tbody></table><h4>SMART on FHIR scopes</h4>' + (scopes.length ? '<ul class="scopes">' + scopes.map(function (s) { return '<li><code>' + esc(s) + '</code></li>'; }).join('') + '</ul>' : '<p class="bad">' + L('No access under the current Consent.', 'Kein Zugriff laut aktueller Einwilligung.') + '</p>') +
      '<p class="small muted">' + L("Change Anna's choices in the patient app → Privacy.", 'Annas Freigaben in der Patienten-App → Freigaben ändern.') + '</p></div></div></div></section>';
  }
  function pocResult() {
    var r = state.pocResult;
    if (!r) return '';
    if (!r.cls) return '<div class="result green">✓ ' + esc(r.drug.text) + ': ' + L('no lithium-relevant class (ATC ', 'keine lithiumrelevante Klasse (ATC ') + esc(r.drug.atc) + '). ' + L('Suitable alternative.', 'Geeignete Alternative.') + '</div>';
    var f = r.forecast;
    var issue = store.get('DetectedIssue/' + r.issue.id);
    return '<div class="result amber"><b>⚠ ' + esc(r.drug.text) + '</b> – ' + L('class ', 'Klasse ') + esc(r.cls) + ' (' + esc(T(R.CLASS_NAMES[r.cls])) + ') ' + L('interacts with lithium.', 'interagiert mit Lithium.') +
      '<p>' + esc(T(r.drug.alt)) + '</p>' + (f ? '<p class="small">🧬 ' + L('Lithium Twin: trough ', 'Lithium-Zwilling: Talspiegel ') + f.baseline.toFixed(2) + ' → <b>' + f.day7.toFixed(2) + ' mmol/L</b> ' + L('after 7 days', 'nach 7 Tagen') + '.</p>' : '') +
      '<div>' + refChip('DetectedIssue/' + r.issue.id) + ' ' + refChip('MedicationRequest/' + r.request.id) + '</div>' +
      (issue && issue.status === 'preliminary' ? '<div class="row"><button class="btn small primary" data-action="resolve" data-id="' + r.issue.id + '" data-req="' + r.request.id + '" data-choice="Paracetamol chosen instead">' + L('Use paracetamol instead', 'Stattdessen Paracetamol') + '</button>' +
        '<button class="btn small" data-action="resolve" data-id="' + r.issue.id + '" data-req="" data-choice="Prescribed with lithium level in 5-7 days">' + L('Prescribe + level in 5–7 days', 'Verordnen + Spiegel in 5–7 Tagen') + '</button></div>' : '<div class="small ok">✓ ' + L('Resolved', 'Erledigt') + ': ' + esc(issue && issue.mitigation ? issue.mitigation[0].action.text : '') + '</div>') + '</div>';
  }
  function roleSummary(role, consent) {
    var p = patient();
    var allowed = function (r) { return r && C.allows(consent, role, r); };
    var li = F.latest(store, PID, F.loincCode('lithium'));
    var cond = store.forPatient(PID, 'Condition')[0];
    var med = F.lithiumStatement(store, PID);
    var flag = store.forPatient(PID, 'Flag')[0];
    var risk = store.forPatient(PID, 'RiskAssessment').filter(function (r) { return F.codesOf(r.code).indexOf('risk-day') >= 0; }).sort(F.byTime).pop();
    if (!allowed(p)) return '<div class="card"><h3>' + esc(T(C.ROLES[role])) + '</h3><p class="bad">' + L('No access: Anna has not shared data with this role.', 'Kein Zugriff: Anna hat keine Daten für diese Rolle freigegeben.') + '</p></div>';
    var rows = [];
    rows.push([L('Patient', 'Patient'), esc(F.name(p)) + ', *' + esc(p.birthDate)]);
    rows.push([L('Medication', 'Medikation'), allowed(med) ? esc(F.text(med.medicationCodeableConcept)) + ', ' + F.currentDose(store, PID) + ' mg/d' : '<span class="muted">' + L('hidden', 'verborgen') + '</span>']);
    rows.push([L('Alert', 'Hinweis'), allowed(flag) ? '<b class="bad">' + esc(F.text(flag.code)) + '</b>' : '<span class="muted">' + L('hidden', 'verborgen') + '</span>']);
    rows.push([L('Last lithium', 'Letzter Lithiumwert'), allowed(li) ? F.value(li) + ' mmol/L · ' + fmtDate(li.effectiveDateTime) + ' · ' + F.troughOf(li).status : '<span class="muted">' + L('hidden', 'verborgen') + '</span>']);
    rows.push([L('Diagnosis', 'Diagnose'), allowed(cond) ? esc(F.text(cond.code)) : '<span class="muted">' + L('withheld by patient (Consent)', 'von der Patientin zurückgehalten (Consent)') + '</span>']);
    if (role === 'trusted') rows.push([L('Latest risk day', 'Letzter Risikotag'), allowed(risk) ? esc(risk.prediction[0].qualitativeRisk.coding[0].display) + ' · ' + fmtDateTime(risk.occurrenceDateTime) : L('no red alert', 'keine rote Warnung')]);
    var extra = role === 'emergency' ? '<div class="result red"><b>' + L('Suspected lithium toxicity?', 'Verdacht auf Lithiumvergiftung?') + '</b> ' + L('Withhold lithium, take an urgent level plus urea and electrolytes, get specialist advice. Avoid NSAIDs, ACE inhibitors, ARBs, thiazides.', 'Lithium pausieren, Notfallspiegel plus Harnstoff und Elektrolyte, Fachrat einholen. NSAR, ACE-Hemmer, Sartane, Thiazide meiden.') + '</div>' : '';
    return '<div class="card"><h3>' + esc(T(C.ROLES[role])) + L(' sees', ' sieht') + '</h3><table class="map"><tbody>' + rows.map(function (r) { return '<tr><th>' + r[0] + '</th><td>' + r[1] + '</td></tr>'; }).join('') + '</tbody></table>' + extra +
      '<button class="btn small" data-action="poc-open">' + L('Open record (writes AuditEvent)', 'Akte öffnen (schreibt AuditEvent)') + '</button></div>';
  }

  // ------------------------------------------------------------------ view: interop lab
  function labView() {
    var tabs = [['resources', L('Resources', 'Ressourcen')], ['ips', 'IPS $summary'], ['terminology', L('Terminology', 'Terminologie')], ['server', 'FHIR server']];
    var body = state.labTab === 'ips' ? labIps() : state.labTab === 'terminology' ? labTerminology() : state.labTab === 'server' ? labServer() : labResources();
    return '<section class="lab"><div class="roles">' + tabs.map(function (t) { return '<button data-action="labtab" data-t="' + t[0] + '" aria-selected="' + (state.labTab === t[0]) + '">' + t[1] + '</button>'; }).join('') + '</div>' + body + '</section>';
  }
  function labResources() {
    var all = store.all();
    var counts = {};
    all.forEach(function (r) { counts[r.resourceType] = (counts[r.resourceType] || 0) + 1; });
    var types = Object.keys(counts).sort();
    var list = store.all(state.resourceType).slice().sort(F.byTime).reverse().slice(0, 80);
    var sel = state.inspect ? store.get(state.inspect) : null;
    return '<div class="labgrid"><div class="card"><h3>' + all.length + ' ' + L('resources', 'Ressourcen') + ' · ' + types.length + ' ' + L('types', 'Typen') + '</h3><div class="chips">' + types.map(function (t) {
      return '<button class="chip toggle" data-action="rtype" data-t="' + t + '" aria-pressed="' + (state.resourceType === t) + '">' + t + ' ' + counts[t] + '</button>';
    }).join('') + '</div><ul class="rlist">' + list.map(function (r) {
      return '<li><button class="link" data-action="inspect" data-key="' + esc(r.resourceType + '/' + r.id) + '">' + esc(r.id) + '</button> <span class="small muted">' + esc(F.text(r.code) || F.text(r.medicationCodeableConcept) || '') + '</span></li>';
    }).join('') + '</ul><div class="row"><button class="btn small" data-action="export">' + L('Download transaction Bundle', 'Transaktions-Bundle herunterladen') + '</button></div></div>' +
      '<div class="card">' + (sel ? '<div class="row between"><b>' + esc(state.inspect) + '</b><button class="x" data-action="inspect-close">×</button></div>' + codesTable(sel) + json(sel) : '<p class="muted">' + L('Select a resource.', 'Ressource auswählen.') + '</p>') + '</div></div>';
  }
  function labIps() {
    var withhold = state.ipsVariant === 'withheld';
    var bundle = IPS.build(store, PID, { withholdDiagnosis: withhold });
    state.lastIps = bundle;
    var checks = IPS.check(bundle);
    var leaks = withhold ? IPS.diagnosisLeaks(bundle) : [];
    if (withhold) checks.push({ ok: !leaks.length, label: L('No trace of the diagnosis anywhere in the document', 'Keine Spur der Diagnose im Dokument') + (leaks.length ? ' (' + leaks.join(', ') + ')' : '') });
    return '<div class="labgrid"><div class="card"><h3>Patient/anna/$summary</h3><div class="roles"><button data-action="ipsvar" data-v="full" aria-selected="' + !withhold + '">' + L('Full', 'Vollständig') + '</button><button data-action="ipsvar" data-v="withheld" aria-selected="' + withhold + '">' + L('Diagnosis withheld', 'Diagnose zurückgehalten') + '</button></div>' +
      '<ul class="checks">' + checks.map(function (c) { return '<li class="' + (c.ok ? 'ok' : 'bad') + '">' + (c.ok ? '✓' : '✕') + ' ' + esc(c.label) + '</li>'; }).join('') + '</ul>' +
      '<table class="map"><thead><tr><th>' + L('Section', 'Abschnitt') + '</th><th>LOINC</th><th>' + L('Entries', 'Einträge') + '</th></tr></thead><tbody>' + bundle.entry[0].resource.section.map(function (s) {
        return '<tr><td>' + esc(s.title) + '</td><td><code>' + s.code.coding[0].code + '</code></td><td>' + (s.entry ? s.entry.map(function (e) { return refChip(e.reference); }).join(' ') : '<i>' + esc(F.text(s.emptyReason)) + '</i>') + '</td></tr>';
      }).join('') + '</tbody></table><p class="small muted">' + bundle.entry.length + ' ' + L('entries · profiles: Bundle-uv-ips, Composition-uv-ips, Patient-uv-ips … · validate with the HL7 Validator in CI', 'Einträge · Profile: Bundle-uv-ips … · Validierung mit dem HL7-Validator in CI') + '</p>' +
      '<button class="btn small" data-action="download-ips">' + L('Download', 'Herunterladen') + '</button></div><div class="card">' + json(bundle) + '</div></div>';
  }
  function labTerminology() {
    var tx = state.tx;
    var okCount = tx.rows.filter(function (r) { return r.ok === true; }).length;
    return '<div class="card"><h3>' + L('ValueSets and CodeSystem', 'ValueSets und CodeSystem') + '</h3><p class="small muted">' + L('LOINC names what was measured, UCUM its unit, SNOMED CT findings, diagnosis and product, ATC drug classes, ICD-10-GM the German diagnosis code. A local CodeSystem only where no standard code exists.',
      'LOINC benennt die Messung, UCUM die Einheit, SNOMED CT Befunde, Diagnose und Produkt, ATC Wirkstoffklassen, ICD-10-GM die deutsche Diagnose. Lokales CodeSystem nur ohne Standardcode.') + '</p>' +
      '<div class="row"><button class="btn primary" data-action="txcheck"' + (tx.status === 'loading' ? ' disabled' : '') + '>' + L('Check every code live on tx.fhir.org', 'Alle Codes live auf tx.fhir.org prüfen') + '</button>' +
      (tx.rows.length ? '<span>' + okCount + ' / ' + tx.rows.length + ' ' + L('valid', 'gültig') + '</span>' : '') + '</div>' +
      (tx.rows.length ? '<table class="map small"><thead><tr><th>ValueSet</th><th>' + L('System', 'System') + '</th><th>Code</th><th>Display</th><th>tx.fhir.org</th></tr></thead><tbody>' + tx.rows.map(function (r) {
        return '<tr><td>' + esc(r.vs) + '</td><td>' + esc(F.systemLabel(r.system)) + '</td><td><code>' + esc(r.code) + '</code></td><td>' + esc(r.display) + '</td><td class="' + (r.ok === true ? 'ok' : r.ok === false ? 'bad' : 'muted') + '">' + esc(r.result) + '</td></tr>';
      }).join('') + '</tbody></table>' : '') + '</div>' +
      [SEED.codeSystem].concat(SEED.valueSets).map(function (vs) {
        var concepts = vs.resourceType === 'CodeSystem' ? vs.concept : vs.compose.include[0].concept;
        var system = vs.resourceType === 'CodeSystem' ? vs.url : vs.compose.include[0].system;
        return '<details class="card"><summary><b>' + esc(vs.title) + '</b> <span class="muted small">' + vs.resourceType + ' · ' + esc(F.systemLabel(system)) + ' · ' + concepts.length + ' ' + L('concepts', 'Konzepte') + '</span></summary><p class="small">' + esc(vs.description) + '</p><p class="small"><code>' + esc(vs.url) + '</code></p><table class="map small"><tbody>' +
          concepts.map(function (c) { return '<tr><td><code>' + esc(c.code) + '</code></td><td>' + esc(c.display) + '</td></tr>'; }).join('') + '</tbody></table>' + json(vs) + '</details>';
      }).join('');
  }
  function labServer() {
    var s = state.server;
    return '<div class="card"><h3>' + L('Exchange with a real FHIR R4 server', 'Austausch mit einem echten FHIR-R4-Server') + '</h3><p class="small muted">' +
      L('Run the bundled server: ', 'Mitgelieferten Server starten: ') + '<code>python server/fhir_server.py</code> ' + L('(or any HAPI FHIR R4 server). Then post a lab result from a terminal: ', '(oder einen HAPI-FHIR-R4-Server). Dann Laborwert aus dem Terminal senden: ') + '<code>python tools/lab_feed.py --value 1.1</code></p>' +
      '<div class="row"><input type="url" value="' + esc(s.url) + '" data-action="server-url" aria-label="FHIR base URL" class="grow"><button class="btn" data-action="server-test">' + L('Connect', 'Verbinden') + '</button></div>' +
      '<p class="' + (s.status === 'ok' ? 'ok' : s.status === 'error' ? 'bad' : 'muted') + '">' + esc(s.message || L('Not connected (the app works offline with its in-browser store).', 'Nicht verbunden (die App funktioniert offline mit dem Browser-Speicher).')) + '</p>' +
      '<div class="row"><button class="btn" data-action="server-upload"' + (s.status !== 'ok' ? ' disabled' : '') + '>' + L('Upload all (transaction)', 'Alles hochladen (Transaktion)') + '</button>' +
      '<button class="btn" data-action="server-pull"' + (s.status !== 'ok' ? ' disabled' : '') + '>' + L('Pull new lab results', 'Neue Laborwerte abrufen') + '</button>' +
      '<label class="switch"><input type="checkbox" data-action="server-auto"' + (s.auto ? ' checked' : '') + (s.status !== 'ok' ? ' disabled' : '') + '> ' + L('Auto-sync every 5 s', 'Auto-Sync alle 5 s') + '</label></div></div>' +
      '<div class="card"><h3>' + L('Interactions log', 'Interaktionsprotokoll') + '</h3><ul class="rlist">' + store.wire.slice(0, 25).map(function (w) {
        return '<li><span class="m ' + w.method + '">' + w.method + '</span> ' + esc(w.key) + ' <span class="small muted">' + esc(w.actor) + ' · ' + fmtTime(w.time) + '</span></li>';
      }).join('') + '</ul></div>';
  }

  // ------------------------------------------------------------------ render + events
  var app;
  function render() {
    if (!app) return;
    var main = state.tab === 'patient' ? patientView() : state.tab === 'clinic' ? clinicView() : state.tab === 'poc' ? pocView() : state.tab === 'lab' ? labView() : overview();
    var scrollY = window.scrollY;
    document.documentElement.lang = state.lang;
    app.innerHTML = header() + '<div class="layout' + (state.storyOpen ? ' with-story' : '') + '"><main id="main">' + main + footer() + '</main>' + storyPanel() + '</div>' +
      (state.toast ? '<div class="toast" role="status">' + esc(state.toast) + '</div>' : '');
    window.scrollTo(0, scrollY);
    save();
    if (state.tab === 'patient') fetchWeather();
  }

  function onClick(e) {
    var el = e.target.closest('[data-action]');
    if (!el || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && el.type !== 'button')) return;
    var a = el.dataset.action, d = el.dataset;
    switch (a) {
      case 'tab': state.tab = d.tab; window.scrollTo(0, 0); break;
      case 'lang': state.lang = state.lang === 'en' ? 'de' : 'en'; break;
      case 'lens': state.lens = !state.lens; break;
      case 'reset': reset(); break;
      case 'story-toggle': state.storyOpen = !state.storyOpen; break;
      case 'story-start': reset(); state.storyOpen = true; state.tab = 'patient'; state.phoneTab = 'today'; break;
      case 'story-run': runStory(+d.i); break;
      case 'phone': state.phoneTab = d.t; break;
      case 'dose': logDose(+d.min); break;
      case 'dose-at': (function () { var v = (document.getElementById('doseTime') || {}).value; if (!v) return; var t = v.split(':'), at = new Date(); at.setHours(+t[0], +t[1], 0, 0); if (at > new Date()) at = new Date(at.getTime() - 86400000); logDose(Math.round((Date.now() - at.getTime()) / 60000)); })(); break;
      case 'mood': state.checkin.mood = +d.v; break;
      case 'symptom': state.checkin.symptoms[d.k] = !state.checkin.symptoms[d.k]; break;
      case 'checkin': saveCheckin(); break;
      case 'order': createLabOrder(); break;
      case 'weight': logWeight(); break;
      case 'inspect': state.inspect = d.key; if (state.tab !== 'patient' && state.tab !== 'lab') { state.tab = 'lab'; state.labTab = 'resources'; state.resourceType = d.key.split('/')[0]; } break;
      case 'inspect-close': state.inspect = null; break;
      case 'inspect-ips': state.tab = 'lab'; state.labTab = 'ips'; break;
      case 'passport-text': state.showQrText = !state.showQrText; break;
      case 'download-ips': download('IPS-' + PID + '.json', state.lastIps || IPS.build(store, PID)); break;
      case 'export': download('lithium-companion-' + U.date(now()) + '.json', store.toTransaction()); break;
      case 'clinic-pick': state.clinicPid = d.pid; state.twin = { scenario: {}, dose: null }; break;
      case 'measure': state.inspect = null; download('MeasureReport.json', Q.measureReport(store, now())); break;
      case 'resolve': resolveIssue(d.id, d.req, state.tab === 'clinic' ? 'Dr. Weber' : T(C.ROLES[state.role]), d.choice); break;
      case 'twin-sc': state.twin.scenario[d.k] = !state.twin.scenario[d.k]; break;
      case 'twin-save': (function () {
        var model = TW.patientModel(store, d.pid), dose = state.twin.dose || model.doseMg;
        var f = TW.forecast(model, state.twin.scenario, dose);
        var sc = Object.keys(state.twin.scenario).filter(function (k) { return state.twin.scenario[k]; }).join(', ') || 'no change';
        var ra = F.twinAssessment(d.pid, f, sc + ', ' + dose + ' mg/day');
        put(ra, 'Dr. Weber', 'Lithium Twin'); state.inspect = 'RiskAssessment/' + ra.id; toast(L('Forecast saved as RiskAssessment', 'Prognose als RiskAssessment gespeichert'));
      })(); break;
      case 'dose-change': changeDose(d.pid, +d.mg); state.twin.dose = null; break;
      case 'postlab': postLab(d.pid, Math.max(0.05, parseFloat(state.labValue) || 0.7), !!d.now); break;
      case 'role': state.role = d.r; state.pocResult = null; break;
      case 'poc-check': checkDrug(PID, state.pocDrug, C.ROLES[state.role].agent); break;
      case 'poc-open': put(F.auditEvent(C.ROLES[state.role].agent, PID, 'R', state.role === 'emergency' ? ['ETREAT', 'Emergency Treatment'] : ['TREAT', 'treatment']), C.ROLES[state.role].agent, 'AuditEvent');
        toast(L('Access logged – Anna can see it under Privacy', 'Zugriff protokolliert – Anna sieht ihn unter Freigaben')); break;
      case 'labtab': state.labTab = d.t; break;
      case 'rtype': state.resourceType = d.t; break;
      case 'ipsvar': state.ipsVariant = d.v; break;
      case 'txcheck': txCheck(); break;
      case 'server-test': serverTest(); return;
      case 'server-upload': serverUpload(); return;
      case 'server-pull': serverPull(false); return;
      default: return;
    }
    render();
  }
  function onChange(e) {
    var el = e.target, a = el.dataset && el.dataset.action;
    if (!a) return;
    switch (a) {
      case 'heat': state.heatSim = el.checked; break;
      case 'sleep': state.checkin.sleep = parseFloat(el.value); break;
      case 'consent': setConsent(el.dataset.k, el.checked); break;
      case 'twin-dose': state.twin.dose = +el.value; break;
      case 'poc-drug': state.pocDrug = el.value; state.pocResult = null; break;
      case 'labvalue': state.labValue = el.value; return;
      case 'weightvalue': state.weightValue = el.value; return;
      case 'labextra': state.labExtra[el.getAttribute('data-k')] = el.value; return;
      case 'server-url': state.server.url = el.value.replace(/\/+$/, ''); state.server.status = 'idle'; state.server.message = ''; break;
      case 'server-auto': setAuto(el.checked); break;
      default: return;
    }
    render();
  }
  function onInput(e) {
    var el = e.target;
    if (el.dataset && el.dataset.action === 'sleep') {
      state.checkin.sleep = parseFloat(el.value);
      var b = el.parentNode.querySelector('b'); if (b) b.textContent = state.checkin.sleep + ' h';
    }
  }
  function wireStore() { /* store listeners could drive live updates; render() is called after every action */ }

  function start() {
    app = document.getElementById('app');
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onInput);
    var hash = (location.hash || '').replace('#', '');
    if (['overview', 'patient', 'clinic', 'poc', 'lab'].indexOf(hash) >= 0) state.tab = hash;
    render();
  }

  root.LC.app = { start: start, state: state, getStore: function () { return store; }, runStory: runStory, STORY: STORY, render: render };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(typeof globalThis !== 'undefined' ? globalThis : this);
