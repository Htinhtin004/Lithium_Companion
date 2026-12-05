/* Lithium Companion - risk-day rules engine.
 * Reads only FHIR resources (plus the weather context) and returns green / info / amber / red with
 * plain-language actions in English and German. Every alert lists the resources behind it.
 * Thresholds are draft design proposals (docs/03-rules-and-thresholds.md) and must be confirmed
 * by the clinical team. Alerts never tell a patient to change the dose on their own. */
(function (root, factory) {
  var mod = factory(root);
  root.LC = root.LC || {};
  root.LC.rules = mod;
  if (typeof module === 'object' && module.exports) module.exports = mod;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';
  var U = root.LC.util, F = root.LC.fhir, SEED = root.LC_SEED;
  var RANK = { green: 0, info: 1, amber: 2, red: 3 };
  var TOX = ['tremor', 'diarrhea', 'vomiting', 'ataxia', 'dysarthria', 'drowsy', 'confusion'];
  var DEHYD = ['diarrhea', 'vomiting', 'fever', 'thirst', 'polyuria', 'dehydration'];
  var SEVERE = ['confusion', 'ataxia', 'dysarthria'];
  var CLASS_NAMES = {
    M01A: { en: 'NSAID', de: 'NSAR' }, C09A: { en: 'ACE inhibitor', de: 'ACE-Hemmer' }, C09B: { en: 'ACE inhibitor combination', de: 'ACE-Hemmer-Kombination' },
    C09C: { en: 'ARB (sartan)', de: 'Sartan' }, C09D: { en: 'ARB combination', de: 'Sartan-Kombination' }, C03A: { en: 'thiazide diuretic', de: 'Thiazid-Diuretikum' }
  };

  function alert(rule, level, title, action, evidence) {
    return { rule: rule, level: level, title: title, action: action, evidence: evidence || [] };
  }
  function key(r) { return r.resourceType + '/' + r.id; }
  function symptomKey(code) {
    var all = TOX.concat(DEHYD);
    for (var i = 0; i < all.length; i++) if (SEED.sct[all[i]][0] === code) return all[i];
    return null;
  }

  /** Symptoms reported today or yesterday (patient-reported Observations, valueBoolean true). */
  function recentSymptoms(store, pid, now) {
    var today = U.startOfDay(now);
    return store.forPatient(pid, 'Observation').filter(function (o) {
      if (o.status === 'entered-in-error' || o.valueBoolean !== true) return false;
      var d = U.parse(o.effectiveDateTime);
      var diff = U.dayDiff(d, today);
      return diff >= 0 && diff <= 1 && symptomKey(F.codesOf(o.code)[0]);
    });
  }

  var SHORT = { '74806-1': 'lithium', '14334-7': 'lithium', '98979-8': 'eGFR', '2000-8': 'calcium', '3016-3': 'TSH',
    '29463-7': 'weight', '2951-2': 'sodium', '2160-0': 'creatinine' };

  /** CarePlan activities with days overdue (negative = days until due), soonest first. */
  function dueTests(cp, now) {
    return (cp.activity || []).filter(function (a) { return a.detail.status !== 'completed'; }).map(function (a) {
      var code = F.codesOf(a.detail.code)[0];
      return { code: code, short: SHORT[code] || F.text(a.detail.code), label: F.text(a.detail.code),
        due: U.parse(a.detail.scheduledPeriod.start), days: U.dayDiff(U.parse(a.detail.scheduledPeriod.start), now),
        every: a.detail.description || '' };
    }).sort(function (a, b) { return b.days - a.days; });
  }

  function evaluate(store, pid, ctx) {
    ctx = ctx || {};
    var now = ctx.now || new Date();
    var threshold = ctx.heatThreshold || 30;
    var alerts = [];
    var target = F.goalRange(store, pid);
    var li = F.latest(store, pid, F.loincCode('lithium'));

    // R1-R4 lithium level and sample timing
    if (li) {
      var v = F.value(li), t = F.troughOf(li), ev = [key(li)];
      if (v >= SEED.toxicLevel) {
        alerts.push(alert('R1', 'red', { en: 'Lithium ' + v + ' mmol/L: toxic range', de: 'Lithium ' + v + ' mmol/l: toxischer Bereich' },
          { en: 'Contact your clinic or emergency services now. Do not take the next dose until a doctor has advised you.', de: 'Kontaktieren Sie jetzt Ihre Praxis oder den Notruf. Nächste Dosis erst nach ärztlicher Rücksprache.' }, ev));
      } else if (v > target.high) {
        alerts.push(alert('R2', 'amber', { en: 'Lithium ' + v + ' mmol/L is above your target (' + target.low + '–' + target.high + ')', de: 'Lithium ' + v + ' mmol/l liegt über Ihrem Zielbereich (' + target.low + '–' + target.high + ')' },
          { en: 'Clinician review within days. Check fluids and any new medicines.', de: 'Ärztliche Kontrolle in den nächsten Tagen. Trinkmenge und neue Medikamente prüfen.' }, ev));
      } else if (v < target.low) {
        alerts.push(alert('R3', 'amber', { en: 'Lithium ' + v + ' mmol/L is below your target', de: 'Lithium ' + v + ' mmol/l liegt unter Ihrem Zielbereich' },
          { en: 'Clinic checks adherence and sample timing before any dose change.', de: 'Praxis prüft Einnahme und Abnahmezeitpunkt vor jeder Dosisänderung.' }, ev));
      }
      if (t.status !== 'valid-trough') {
        alerts.push(alert('R4', 'info', { en: 'Last lithium level was not a valid 12-hour trough' + (t.hours !== null ? ' (' + t.hours + ' h after dose)' : ' (dose time unknown)'), de: 'Letzter Lithiumwert war kein gültiger 12-h-Talspiegel' + (t.hours !== null ? ' (' + t.hours + ' h nach Einnahme)' : ' (Einnahmezeit unbekannt)') },
          { en: 'Interpret with caution; repeat 10–14 h after the evening dose.', de: 'Mit Vorsicht bewerten; Kontrolle 10–14 h nach der Abenddosis.' }, ev));
      }
    }

    // R5-R6 symptoms
    var sym = recentSymptoms(store, pid, now);
    var keys = sym.map(function (o) { return symptomKey(F.codesOf(o.code)[0]); });
    var toxKeys = keys.filter(function (k, i) { return TOX.indexOf(k) >= 0 && keys.indexOf(k) === i; });
    var severe = toxKeys.filter(function (k) { return SEVERE.indexOf(k) >= 0; });
    var symEv = sym.map(key);
    if (toxKeys.length >= 2 || severe.length) {
      alerts.push(alert('R5', 'red', { en: 'Possible lithium toxicity: ' + toxKeys.map(function (k) { return SEED.sct[k][1].toLowerCase(); }).join(', '), de: 'Mögliche Lithiumvergiftung: ' + toxKeys.length + ' Warnzeichen' },
        { en: 'Seek urgent medical care today and ask for an urgent lithium level, urea and electrolytes. Follow your agreed crisis plan.', de: 'Heute dringend ärztliche Hilfe suchen und einen Notfall-Lithiumspiegel mit Nierenwerten und Elektrolyten anfordern. Krisenplan befolgen.' }, symEv));
    } else if (toxKeys.length === 1 || keys.some(function (k) { return DEHYD.indexOf(k) >= 0; })) {
      alerts.push(alert('R6', 'amber', { en: 'Warning sign reported: ' + keys.map(function (k) { return SEED.sct[k][1].toLowerCase(); }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(', '), de: 'Warnzeichen gemeldet' },
        { en: 'Drink enough fluids. Contact your clinic if it lasts more than a day; an extra lithium level may be needed.', de: 'Ausreichend trinken. Bei mehr als einem Tag Praxis kontaktieren; evtl. zusätzlicher Lithiumspiegel.' }, symEv));
    }

    // R7 heat
    if (ctx.heat && ctx.heat.maxTemp >= threshold) {
      alerts.push(alert('R7', 'amber', { en: 'Heat day: up to ' + Math.round(ctx.heat.maxTemp) + ' °C forecast', de: 'Hitzetag: bis ' + Math.round(ctx.heat.maxTemp) + ' °C vorhergesagt' },
        { en: 'Drink about 2.5–3 litres, avoid saunas and hard exercise in the heat.', de: 'Etwa 2,5–3 Liter trinken, Sauna und Sport in der Hitze meiden.' }, []));
    }

    // R8 interacting drugs and open DetectedIssues
    F.activeDrugs(store, pid).forEach(function (m) {
      var cls = F.interactingClass(F.atcOf(m));
      if (cls) {
        alerts.push(alert('R8', 'amber', { en: F.text(m.medicationCodeableConcept) + ' (' + CLASS_NAMES[cls].en + ') can raise lithium', de: F.text(m.medicationCodeableConcept) + ' (' + CLASS_NAMES[cls].de + ') kann Lithium erhöhen' },
          { en: 'Arrange a lithium level within about a week or ask for an alternative.', de: 'Lithiumspiegel in etwa einer Woche oder Alternative besprechen.' }, [key(m)]));
      }
    });
    store.forPatient(pid, 'DetectedIssue').filter(function (d) { return d.status === 'preliminary'; }).forEach(function (d) {
      if (!alerts.some(function (a) { return a.rule === 'R8' && d.implicated.some(function (i) { return a.evidence.indexOf(i.reference) >= 0; }); })) {
        alerts.push(alert('R8', 'amber', { en: 'Open interaction alert', de: 'Offene Wechselwirkungswarnung' }, { en: d.detail, de: d.detail }, [key(d)]));
      }
    });

    // R9 kidney
    var egfr = F.series(store, pid, F.loincCode('egfr'));
    if (egfr.length) {
      var last = egfr[egfr.length - 1], lv = F.value(last);
      var tail = egfr.slice(-3).map(F.value);
      var falling = tail.length === 3 && tail[0] > tail[1] && tail[1] > tail[2] && tail[0] - tail[2] >= 5;
      if (lv < 60 || falling) {
        alerts.push(alert('R9', 'amber', { en: 'Kidney function ' + (lv < 60 ? 'reduced' : 'falling') + ': eGFR ' + lv + (falling ? ' (' + tail.join(' → ') + ')' : ''), de: 'Nierenfunktion ' + (lv < 60 ? 'eingeschränkt' : 'fallend') + ': eGFR ' + lv },
          { en: 'Monitor every 3 months' + (lv < 45 ? '; consider nephrology referral.' : '.'), de: 'Kontrolle alle 3 Monate' + (lv < 45 ? '; Nephrologie erwägen.' : '.') }, egfr.slice(-3).map(key)));
      }
    }

    // R10 thyroid and calcium
    [['tsh', 4.2, { en: 'TSH above range (hypothyroidism risk)', de: 'TSH erhöht (Hypothyreose-Risiko)' }],
      ['calcium', 2.6, { en: 'Calcium above range (hyperparathyroidism risk)', de: 'Kalzium erhöht (Hyperparathyreoidismus-Risiko)' }]].forEach(function (x) {
      var o = F.latest(store, pid, F.loincCode(x[0]));
      if (o && F.value(o) > x[1]) {
        alerts.push(alert('R10', 'amber', { en: x[2].en + ': ' + F.value(o), de: x[2].de + ': ' + F.value(o) },
          { en: 'Clinician review.', de: 'Ärztliche Kontrolle.' }, [key(o)]));
      }
    });

    // R11 overdue monitoring (CarePlan)
    var cp = store.get('CarePlan/' + pid + '-careplan');
    if (cp) {
      var due = dueTests(cp, now).filter(function (d) { return d.days >= 0; });
      if (due.length) {
        var worst = Math.max.apply(null, due.map(function (d) { return d.days; }));
        var names = due.map(function (d) { return d.short; }).join(', ');
        alerts.push(alert('R11', worst > 14 ? 'amber' : 'info',
          { en: worst === 0 ? 'Blood test due today: ' + names : 'Monitoring overdue (up to ' + worst + ' days): ' + names,
            de: worst === 0 ? 'Blutabnahme heute fällig: ' + names : 'Kontrolle überfällig (bis ' + worst + ' Tage): ' + names },
          { en: 'Book the blood test 12 h after the evening dose.', de: 'Blutabnahme 12 h nach der Abenddosis vereinbaren.' }, [key(cp)]));
      }
    }

    // R12 mood poles and sleep
    var phq = F.latest(store, pid, F.loincCode('phq9_total'));
    if (phq && F.value(phq) >= 10 && U.dayDiff(U.parse(phq.effectiveDateTime), now) <= 14) {
      alerts.push(alert('R12', 'amber', { en: 'PHQ-9 score ' + F.value(phq) + ' (depressive symptoms)', de: 'PHQ-9-Wert ' + F.value(phq) + ' (depressive Symptome)' },
        { en: 'Contact your care team and use your early-warning plan.', de: 'Behandlungsteam kontaktieren und Frühwarnplan nutzen.' }, [key(phq)]));
    }
    var sleeps = F.series(store, pid, F.loincCode('sleep')).filter(function (o) { return U.dayDiff(U.parse(o.effectiveDateTime), now) <= 2; });
    if (sleeps.length >= 3 && sleeps.slice(-3).every(function (o) { return F.value(o) < 5; })) {
      alerts.push(alert('R12', 'amber', { en: 'Less than 5 h sleep on 3 nights (early sign of mania)', de: 'Unter 5 h Schlaf an 3 Nächten (Frühzeichen Manie)' },
        { en: 'Contact your care team and use your early-warning plan.', de: 'Behandlungsteam kontaktieren und Frühwarnplan nutzen.' }, sleeps.slice(-3).map(key)));
    }

    alerts.sort(function (a, b) { return RANK[b.level] - RANK[a.level]; });
    var level = alerts.length ? alerts[0].level : 'green';
    return { level: level, alerts: alerts, rank: RANK[level] };
  }

  return { evaluate: evaluate, dueTests: dueTests, RANK: RANK, TOX: TOX, DEHYD: DEHYD, CLASS_NAMES: CLASS_NAMES, symptomKey: symptomKey };
});
