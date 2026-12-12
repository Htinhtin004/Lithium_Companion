"""FHIR R4 resource builders and the pseudonymous demo dataset.

All dates are relative to DEMO_TODAY (Monday 7 December 2026). The web app
shifts every date so that DEMO_TODAY becomes the real current day, which keeps
the demo fresh whenever it is shown.
"""
import datetime as dt
import re

from . import kvnr
from .terminology import (BASE, ICD10GM_VERSION, PROFILES, SYSTEMS, TARGET_DEFAULT, TOXIC_LEVEL, TROUGH_WINDOW_H, VITAL_SCT,
                          atc, atc_de, cc, coding, local, loinc, quantity, sct)

DEMO_TODAY = dt.date(2026, 12, 7)


# --------------------------------------------------------------------------
# time helpers (Europe/Berlin offset without needing the tz database)
# --------------------------------------------------------------------------
def _last_sunday(year, month):
    d = dt.date(year, month + 1, 1) - dt.timedelta(days=1) if month < 12 else dt.date(year, 12, 31)
    return d - dt.timedelta(days=(d.weekday() + 1) % 7)


def berlin_offset(d):
    """+02:00 during EU summer time (last Sunday of March to last Sunday of October)."""
    start, end = _last_sunday(d.year, 3), _last_sunday(d.year, 10)
    return "+02:00" if start <= d < end else "+01:00"


def ts(d, hhmm="08:00"):
    """FHIR dateTime for a local Berlin wall-clock time."""
    if isinstance(d, str):
        d = dt.date.fromisoformat(d)
    return "%sT%s:00%s" % (d.isoformat(), hhmm, berlin_offset(d))


def parse_ts(value):
    return dt.datetime.fromisoformat(value)


def days(n):
    return DEMO_TODAY + dt.timedelta(days=n)


_DATE_PREFIX = re.compile(r"^(\d{4})-(\d{2})-(\d{2})")
NO_SHIFT_KEYS = {"birthDate"}


def rebase(node, delta_days, key=None):
    """Shift every full date/dateTime string by delta_days (birthDate excluded).

    Used by the server and mirrored in the web app (app/js/core/fhir.js) so the
    demo always plays relative to the real current day.
    """
    if isinstance(node, dict):
        return {k: rebase(v, delta_days, k) for k, v in node.items()}
    if isinstance(node, list):
        return [rebase(v, delta_days, key) for v in node]
    if isinstance(node, str) and delta_days and key not in NO_SHIFT_KEYS:
        m = _DATE_PREFIX.match(node)
        if m:
            shifted = dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3))) + dt.timedelta(days=delta_days)
            return shifted.isoformat() + node[10:]
    return node


def ref(rtype, rid, display=None):
    r = {"reference": "%s/%s" % (rtype, rid)}
    if display:
        r["display"] = display
    return r


def narrative(html):
    return {"status": "generated", "div": '<div xmlns="http://www.w3.org/1999/xhtml">%s</div>' % html}


# --------------------------------------------------------------------------
# medication coding
# --------------------------------------------------------------------------
LITHIUM_MED = {
    "coding": [
        sct("lithium_400_pr"),
        atc("N05AN01"),
        atc_de("N05AN01"),
    ],
    "text": "Lithium carbonate 400 mg prolonged-release tablet",
}


def drug(atc_code, text):
    return {"coding": [atc(atc_code)], "text": text}


# --------------------------------------------------------------------------
# resource builders
# --------------------------------------------------------------------------
def patient(pid, family, given, gender, birth, kv9, city="Potsdam", postal="14482", lang="de"):
    return {
        "resourceType": "Patient",
        "id": pid,
        "meta": {"profile": [PROFILES["patient"]]},
        "identifier": [{
            "use": "official",
            "type": cc(coding("idtype_de", "KVZ10", "Krankenversichertennummer")),
            "system": SYSTEMS["kvid"],
            "value": kvnr.make(kv9),
        }],
        "active": True,
        "name": [{"use": "official", "family": family, "given": [given]}],
        "gender": gender,
        "birthDate": birth,
        "address": [{"use": "home", "city": city, "postalCode": postal, "country": "DE"}],
        "communication": [{"language": cc(coding("bcp47", lang)), "preferred": True}],
    }


def practitioner(pid, family, given, specialty_text):
    return {
        "resourceType": "Practitioner",
        "id": pid,
        "name": [{"use": "official", "family": family, "given": [given], "prefix": ["Dr. med."]}],
        "qualification": [{"code": {"text": specialty_text}}],
    }


def organization(oid, name, kind):
    return {"resourceType": "Organization", "id": oid, "active": True, "name": name,
            "type": [{"text": kind}]}


def device_app():
    return {
        "resourceType": "Device",
        "id": "lithium-companion-app",
        "deviceName": [{"name": "Lithium Companion", "type": "user-friendly-name"}],
        "type": {"text": "Software application (patient app and clinician dashboard)"},
        "version": [{"value": "2.0.0"}],
    }


def related_person(rid, patient_id, family, given, relation_text, phone=None):
    rp = {
        "resourceType": "RelatedPerson",
        "id": rid,
        "active": True,
        "patient": ref("Patient", patient_id),
        "relationship": [{"text": relation_text}],
        "name": [{"family": family, "given": [given]}],
    }
    if phone:
        rp["telecom"] = [{"system": "phone", "value": phone, "use": "mobile"}]
    return rp


def condition_bipolar(pid, onset, recorded):
    return {
        "resourceType": "Condition",
        "id": pid + "-bipolar",
        "meta": {"profile": [PROFILES["condition"]]},
        "clinicalStatus": cc(coding("cond_clin", "remission", "Remission")),
        "verificationStatus": cc(coding("cond_ver", "confirmed", "Confirmed")),
        "category": [cc(coding("cond_cat", "problem-list-item", "Problem List Item"))],
        "code": {
            "coding": [
                sct("bipolar1"),
                dict(coding("icd10gm", "F31.7", "Bipolare affektive Störung, gegenwärtig remittiert"), version=ICD10GM_VERSION),
            ],
            "text": "Bipolar I disorder, currently in remission",
        },
        "subject": ref("Patient", pid),
        "onsetDateTime": onset,
        "recordedDate": recorded,
    }


def lithium_statement(pid, mg, start, hhmm="20:00"):
    tablets = mg // 400
    return {
        "resourceType": "MedicationStatement",
        "id": pid + "-lithium",
        "meta": {"profile": ["http://hl7.org/fhir/uv/ips/StructureDefinition/MedicationStatement-uv-ips"]},
        "status": "active",
        "medicationCodeableConcept": LITHIUM_MED,
        "subject": ref("Patient", pid),
        "effectivePeriod": {"start": start},
        "dateAsserted": start,
        "reasonReference": [ref("Condition", pid + "-bipolar")],
        "dosage": [{
            "text": "%d x 400 mg (%d mg) once daily at %s" % (tablets, mg, hhmm),
            "timing": {"repeat": {"frequency": 1, "period": 1, "periodUnit": "d", "timeOfDay": [hhmm + ":00"]}},
            "route": cc(sct("oral_route")),
            "doseAndRate": [{"doseQuantity": quantity(mg, "mg")}],
        }],
    }


def administration(pid, mg, when, n):
    return {
        "resourceType": "MedicationAdministration",
        "id": "%s-dose-%d" % (pid, n),
        "status": "completed",
        "medicationCodeableConcept": LITHIUM_MED,
        "subject": ref("Patient", pid),
        "effectiveDateTime": when,
        "performer": [{"actor": ref("Patient", pid)}],
        "dosage": {"route": cc(sct("oral_route")), "dose": quantity(mg, "mg")},
    }


def goal(pid, low, high, author="dr-weber"):
    return {
        "resourceType": "Goal",
        "id": pid + "-goal",
        "lifecycleStatus": "active",
        "description": {"text": "Serum lithium %.1f-%.1f mmol/L (12-hour trough)" % (low, high)},
        "subject": ref("Patient", pid),
        "target": [{
            "measure": cc(loinc("lithium_trough")),
            "detailRange": {"low": quantity(low, "mmol/L"), "high": quantity(high, "mmol/L")},
        }],
        "expressedBy": ref("Practitioner", author),
    }


def flag_lithium(pid, start):
    return {
        "resourceType": "Flag",
        "id": pid + "-flag",
        "meta": {"profile": ["http://hl7.org/fhir/uv/ips/StructureDefinition/Flag-alert-uv-ips"]},
        "status": "active",
        "category": [cc(coding("flag_cat", "drug", "Drug"))],
        "code": cc(sct("lithium_therapy"),
                   text="Takes lithium: avoid NSAIDs, ACE inhibitors, ARBs and thiazides unless a lithium "
                        "level is arranged. Toxicity risk with fever, vomiting, diarrhoea or heat."),
        "subject": ref("Patient", pid),
        "period": {"start": start},
    }


def no_known_allergy(pid, recorded):
    return {
        "resourceType": "AllergyIntolerance",
        "id": pid + "-nka",
        "meta": {"profile": ["http://hl7.org/fhir/uv/ips/StructureDefinition/AllergyIntolerance-uv-ips"]},
        "clinicalStatus": cc(coding("allergy_clin", "active", "Active")),
        "verificationStatus": cc(coding("allergy_ver", "confirmed", "Confirmed")),
        "code": cc(sct("no_known_allergy")),
        "patient": ref("Patient", pid),
        "recordedDate": recorded,
    }


LAB = {
    # key: (unit, reference low, reference high, reference text)
    "lithium": ("mmol/L", None, None, None),
    "egfr": ("mL/min/{1.73_m2}", 60, None, ">= 60 (KDIGO G1-G2)"),
    "creatinine_mass": ("mg/dL", 0.5, 1.2, None),
    "sodium": ("mmol/L", 135, 145, None),
    "calcium": ("mmol/L", 2.2, 2.6, None),
    "tsh": ("m[IU]/L", 0.27, 4.2, None),
}


def interpretation(value, low, high, critical_high=None):
    if critical_high is not None and value >= critical_high:
        code, display = "HH", "Critical high"
    elif high is not None and value > high:
        code, display = "H", "High"
    elif low is not None and value < low:
        code, display = "L", "Low"
    else:
        code, display = "N", "Normal"
    return [cc(coding("interp", code, display))]


def trough_status(last_dose, sample):
    """Return (hours or None, status code) for a lithium sample."""
    if not last_dose:
        return None, "timing-unknown"
    hours = round((parse_ts(sample) - parse_ts(last_dose)).total_seconds() / 3600.0, 1)
    lo, hi = TROUGH_WINDOW_H
    return hours, ("valid-trough" if lo <= hours <= hi else "outside-window")


def lab_obs(pid, key, value, when, n, target=None, last_dose=None, lab="labor-potsdam"):
    unit, low, high, text = LAB[key]
    obs = {
        "resourceType": "Observation",
        "id": "%s-%s-%d" % (pid, key.replace("_", "-"), n),
        "status": "final",
        "category": [cc(coding("obs_cat", "laboratory", "Laboratory"))],
        "code": cc(loinc(key)),
        "subject": ref("Patient", pid),
        "effectiveDateTime": when,
        "issued": when[:11] + "14:00:00" + when[19:],
        "performer": [ref("Organization", lab)],
        "valueQuantity": quantity(value, unit),
    }
    if key == "lithium":
        low, high = target or TARGET_DEFAULT
        obs["interpretation"] = interpretation(value, low, high, TOXIC_LEVEL)
        obs["referenceRange"] = [{"low": quantity(low, unit), "high": quantity(high, unit),
                                  "text": "Personal maintenance target (Goal)"}]
        hours, status = trough_status(last_dose, when)
        comps = []
        if last_dose:
            comps.append({"code": cc(loinc("time_last_dose")), "valueDateTime": last_dose})
            comps.append({"code": cc(local("hours-since-last-dose")), "valueQuantity": quantity(hours, "h")})
        comps.append({"code": cc(local("trough-status")), "valueCodeableConcept": cc(local(status))})
        obs["component"] = comps
    else:
        obs["interpretation"] = interpretation(value, low, high)
        rr = {}
        if low is not None:
            rr["low"] = quantity(low, unit)
        if high is not None:
            rr["high"] = quantity(high, unit)
        if text:
            rr["text"] = text
        obs["referenceRange"] = [rr]
    return obs


def survey_obs(pid, oid, code_cc, when, **value):
    obs = {
        "resourceType": "Observation",
        "id": oid,
        "status": "final",
        "category": [cc(coding("obs_cat", "survey", "Survey"))],
        "code": code_cc,
        "subject": ref("Patient", pid),
        "effectiveDateTime": when,
        "performer": [ref("Patient", pid)],
        "device": ref("Device", "lithium-companion-app"),
    }
    obs.update(value)
    return obs


def vital_obs(pid, oid, key, value, unit, when):
    obs = {
        "resourceType": "Observation",
        "id": oid,
        "status": "final",
        "category": [cc(coding("obs_cat", "vital-signs", "Vital Signs"))],
        "code": cc(loinc(key), *([sct(VITAL_SCT[key])] if key in VITAL_SCT else [])),
        "subject": ref("Patient", pid),
        "effectiveDateTime": when,
        "performer": [ref("Patient", pid)],
        "valueQuantity": quantity(value, unit),
    }
    if key in PROFILES:  # German vital-sign profile (de.basisprofil.r4)
        obs = {"resourceType": obs.pop("resourceType"), "id": obs.pop("id"), "meta": {"profile": [PROFILES[key]]}, **obs}
    return obs


def careplan(pid, activities, author="dr-weber"):
    acts = []
    for loinc_key, due, months in activities:
        acts.append({"detail": {
            "kind": "ServiceRequest",
            "code": cc(loinc(loinc_key)),
            "status": "scheduled",
            "scheduledPeriod": {"start": due.isoformat()},
            "description": "Every %s" % ("week" if months == 0 else "%d months" % months),
        }})
    return {
        "resourceType": "CarePlan",
        "id": pid + "-careplan",
        "status": "active",
        "intent": "plan",
        "category": [cc(sct("lithium_monitoring"))],
        "title": "Lithium monitoring plan",
        "subject": ref("Patient", pid),
        "author": ref("Practitioner", author),
        "goal": [ref("Goal", pid + "-goal")],
        "addresses": [ref("Condition", pid + "-bipolar")],
        "activity": acts,
    }


def provenance(pid, n, targets, recorded, who):
    return {
        "resourceType": "Provenance",
        "id": "%s-prov-%d" % (pid, n),
        "target": [ref(t["resourceType"], t["id"]) for t in targets],
        "recorded": recorded,
        "agent": [{"type": cc(coding("prov_type", "author", "Author")), "who": who}],
    }


CONSENT_DEFAULTS = {"gpLabs": True, "gpMood": False, "pharmacy": True, "pharmacyDiagnosis": False,
                    "emergency": True, "emergencyDiagnosis": True, "emergencyContact": True,
                    "trustedAlerts": True}
CONSENT_LAB_KEYS = ("lithium", "egfr", "creatinine_mass", "sodium", "calcium", "tsh")


def _rt(*names):
    return [coding("resource_types", n) for n in names]


def consent(pid, choices=None, when=None, trusted="ben"):
    """Patient sharing choices as a FHIR Consent.

    Base rule deny; one nested permit provision per sharing choice. Each nested
    provision carries an element id that the app uses to show the toggles.
    Mirrored exactly by app/js/core/consent.js (a JS test compares both).
    """
    c = dict(CONSENT_DEFAULTS, **(choices or {}))
    labs = [cc(loinc(k)) for k in CONSENT_LAB_KEYS]
    mood = [cc(local("mood-rating")), cc(loinc("sleep")), cc(loinc("phq9_total"))]
    ircp = cc(coding("part_type", "IRCP", "information recipient"))
    treat = [coding("act_reason", "TREAT", "treatment")]
    etreat = [coding("act_reason", "ETREAT", "Emergency Treatment")]

    def permit(pid_, actor=None, purpose=None, classes=None, codes=None):
        p = {"id": pid_, "type": "permit"}
        if actor:
            p["actor"] = [{"role": ircp, "reference": actor}]
        p["purpose"] = purpose
        if classes:
            p["class"] = _rt(*classes)
        if codes:
            p["code"] = codes
        return p

    weber, koch = ref("Practitioner", "dr-weber"), ref("Practitioner", "dr-koch")
    pharmacy = ref("Organization", "apotheke-am-markt")
    rules = [
        permit("psychiatrist", weber, treat),
        permit("gp-records", koch, treat, ["Condition", "MedicationStatement", "MedicationRequest", "Flag",
                                           "AllergyIntolerance", "CarePlan", "Goal", "DetectedIssue"]),
    ]
    if c["gpLabs"]:
        rules.append(permit("gp-labs", koch, treat, ["Observation"], labs))
    if c["gpMood"]:
        rules.append(permit("gp-mood", koch, treat, ["Observation"], mood))
    if c["pharmacy"]:
        rules.append(permit("pharmacy-records", pharmacy, treat,
                            ["MedicationStatement", "MedicationRequest", "Flag", "AllergyIntolerance",
                             "DetectedIssue"]))
        rules.append(permit("pharmacy-labs", pharmacy, treat, ["Observation"], labs))
        if c["pharmacyDiagnosis"]:
            rules.append(permit("pharmacy-diagnosis", pharmacy, treat, ["Condition"]))
    if c["emergency"]:
        rules.append(permit("emergency", None, etreat, ["MedicationStatement", "Flag", "AllergyIntolerance",
                                                        "CarePlan"]))
        rules.append(permit("emergency-labs", None, etreat, ["Observation"], labs + [cc(loinc("weight"))]))
        if c["emergencyDiagnosis"]:
            rules.append(permit("emergency-diagnosis", None, etreat, ["Condition"]))
        if c["emergencyContact"] and trusted:
            rules.append(permit("emergency-contact", None, etreat, ["RelatedPerson"]))
    if c["trustedAlerts"] and trusted:
        rules.append(permit("trusted-alerts", ref("RelatedPerson", trusted), treat, ["RiskAssessment"]))
    return {
        "resourceType": "Consent",
        "id": pid + "-consent",
        "status": "active",
        "scope": cc(coding("consent_scope", "patient-privacy", "Privacy Consent")),
        "category": [cc(loinc("consent_doc"))],
        "patient": ref("Patient", pid),
        "dateTime": when or ts(days(-120), "10:00"),
        "performer": [ref("Patient", pid)],
        "policyRule": cc(coding("act_code", "OPTIN", "opt-in"), text="GDPR Art. 9(2)(a) explicit consent"),
        "provision": {"type": "deny", "provision": rules},
    }


def consent_anna():
    return consent("anna")


# --------------------------------------------------------------------------
# demo dataset
# --------------------------------------------------------------------------
def _labs_for(pid, draws, target, dose_hhmm="20:00", lab="labor-potsdam"):
    """draws: list of (date, sample_hhmm, last_dose_ts or 'auto' or None, {key: value})."""
    out, provs = [], []
    for n, (d, hhmm, last_dose, values) in enumerate(draws, start=1):
        if isinstance(d, str):
            d = dt.date.fromisoformat(d)
        when = ts(d, hhmm)
        if last_dose == "auto":
            last_dose = ts(d - dt.timedelta(days=1), dose_hhmm)
        batch = []
        for key, value in values.items():
            batch.append(lab_obs(pid, key, value, when, n, target=target, last_dose=last_dose, lab=lab))
        out.extend(batch)
        provs.append(provenance(pid, n, batch, when[:11] + "14:00:00" + when[19:], ref("Organization", lab)))
    return out, provs


def _doses(pid, mg, last_days, hhmm="20:00", minute_jitter=(2, 5, 1)):
    out = []
    for i, back in enumerate(last_days):
        m = minute_jitter[i % len(minute_jitter)]
        out.append(administration(pid, mg, ts(days(back), "%s:%02d" % (hhmm[:2], m)), i + 1))
    return out


def anna():
    pid = "anna"
    target = (0.6, 0.8)
    res = [
        patient(pid, "Muster", "Anna", "female", "1992-03-14", "A12345678"),
        condition_bipolar(pid, "2018-05", "2018-06-12"),
        lithium_statement(pid, 800, "2022-05-01"),
        goal(pid, *target),
        flag_lithium(pid, "2022-05-01"),
        no_known_allergy(pid, "2022-05-01"),
        related_person("ben", pid, "Muster", "Ben", "Partner, trusted person named by Anna",
                       phone="+49 331 0000000"),
        consent_anna(),
    ]
    series = [
        ("2024-01-15", 0.68, 108, 0.68, 2.34, 1.6, 140),
        ("2024-07-10", 0.74, 106, 0.69, 2.36, 1.8, 141),
        ("2025-01-14", 0.70, 104, 0.70, 2.33, 1.9, 139),
        ("2025-07-08", 0.66, 103, 0.71, 2.38, 2.1, 140),
        ("2026-01-13", 0.71, 101, 0.72, 2.35, 2.3, 141),
        ("2026-06-18", 0.69, 99, 0.74, 2.37, 2.4, 140),
        (days(-17).isoformat(), 0.72, 98, 0.75, 2.39, 2.6, 140),
    ]
    draws = [(d, "08:05", "auto", {"lithium": li, "egfr": eg, "creatinine_mass": cr, "calcium": ca,
                                   "tsh": tsh, "sodium": na})
             for d, li, eg, cr, ca, tsh, na in series]
    labs, provs = _labs_for(pid, draws, target)
    res += labs + provs
    last = dt.date.fromisoformat(series[-1][0])
    res.append(careplan(pid, [
        ("lithium_trough", last + dt.timedelta(days=182), 6),
        ("egfr", last + dt.timedelta(days=182), 6),
        ("calcium", last + dt.timedelta(days=182), 6),
        ("tsh", last + dt.timedelta(days=182), 6),
        ("weight", last + dt.timedelta(days=182), 6),
    ]))
    res += _doses(pid, 800, [-3, -2, -1])
    res.append(vital_obs(pid, "anna-weight-1", "weight", 68, "kg", ts(days(-17), "08:00")))
    res.append(survey_obs(pid, "anna-phq9-1", cc(loinc("phq9_total")), ts(days(-14), "19:00"), valueInteger=4))
    for back in (-3, -2, -1):
        d = days(back)
        res.append(survey_obs(pid, "anna-mood-%d" % -back, cc(local("mood-rating")), d.isoformat(),
                              valueInteger=0 if back != -2 else 1))
        res.append(survey_obs(pid, "anna-sleep-%d" % -back, cc(loinc("sleep")), d.isoformat(),
                              valueQuantity=quantity(7.5 if back != -2 else 7.0, "h")))
    return res


def peter():
    pid = "peter"
    target = (0.4, 0.7)
    res = [
        patient(pid, "Schmidt", "Peter", "male", "1955-08-02", "B98765432", postal="14467"),
        condition_bipolar(pid, "1994", "1995-02-01"),
        lithium_statement(pid, 400, "2009-03-01"),
        goal(pid, *target),
        flag_lithium(pid, "2009-03-01"),
        no_known_allergy(pid, "2009-03-01"),
    ]
    series = [
        ("2025-01-20", 0.62, 72, 1.05), ("2025-04-22", 0.60, 68, 1.10), ("2025-07-21", 0.64, 64, 1.16),
        ("2026-01-12", 0.66, 59, 1.24), (days(-63).isoformat(), 0.74, 54, 1.31),
    ]
    draws = [(d, "08:10", "auto", {"lithium": li, "egfr": eg, "creatinine_mass": cr, "calcium": 2.41,
                                   "tsh": 2.9, "sodium": 139}) for d, li, eg, cr in series]
    labs, provs = _labs_for(pid, draws, target)
    res += labs + provs
    last = dt.date.fromisoformat(series[-1][0])
    res.append(careplan(pid, [
        ("lithium_trough", last + dt.timedelta(days=91), 3),
        ("egfr", last + dt.timedelta(days=91), 3),
        ("calcium", last + dt.timedelta(days=182), 6),
        ("tsh", last + dt.timedelta(days=182), 6),
    ]))
    res += _doses(pid, 400, [-2, -1])
    res.append({
        "resourceType": "MedicationRequest",
        "id": "peter-ramipril",
        "status": "active",
        "intent": "order",
        "medicationCodeableConcept": drug("C09AA05", "Ramipril 5 mg tablet"),
        "subject": ref("Patient", pid),
        "authoredOn": ts(days(-7), "11:20"),
        "requester": ref("Practitioner", "dr-koch"),
        "dosageInstruction": [{"text": "5 mg once daily in the morning"}],
    })
    res.append({
        "resourceType": "DetectedIssue",
        "id": "peter-ddi-ramipril",
        "status": "preliminary",
        "code": cc(coding("act_code", "DRG", "Drug Interaction Alert")),
        "severity": "high",
        "patient": ref("Patient", pid),
        "identifiedDateTime": ts(days(-7), "11:20"),
        "author": ref("Device", "lithium-companion-app"),
        "implicated": [ref("MedicationStatement", "peter-lithium"), ref("MedicationRequest", "peter-ramipril")],
        "detail": "Ramipril (ATC C09AA05, class C09A ACE inhibitors) reduces renal lithium clearance. "
                  "Patient is 71 with eGFR 54. Arrange a lithium level within about a week, or choose "
                  "an alternative antihypertensive.",
    })
    return res


def lena():
    pid = "lena"
    target = (0.6, 0.8)
    res = [
        patient(pid, "Hoffmann", "Lena", "female", "1999-04-22", "C24681357", city="Berlin", postal="10115"),
        condition_bipolar(pid, "2026-09", "2026-10-28"),
        lithium_statement(pid, 800, days(-28).isoformat()),
        goal(pid, *target),
        flag_lithium(pid, days(-28).isoformat()),
        no_known_allergy(pid, days(-28).isoformat()),
    ]
    draws = [
        (days(-21), "08:00", "auto", {"lithium": 0.38}),
        (days(-14), "08:15", "auto", {"lithium": 0.44, "egfr": 118, "creatinine_mass": 0.62}),
        (days(-7), "12:30", ts(days(-8), "20:00"), {"lithium": 0.48}),
    ]
    labs, provs = _labs_for(pid, draws, target)
    res += labs + provs
    res.append(careplan(pid, [
        ("lithium_trough", DEMO_TODAY, 0),
        ("egfr", days(-14 + 182), 6),
        ("tsh", days(-28 + 182), 6),
    ]))
    res += _doses(pid, 800, [-2, -1])
    return res


def mehmet():
    pid = "mehmet"
    target = (0.6, 0.8)
    res = [
        patient(pid, "Yılmaz", "Mehmet", "male", "1974-01-10", "D13572468", postal="14473"),
        condition_bipolar(pid, "2001", "2001-11-20"),
        lithium_statement(pid, 800, "2012-06-01"),
        goal(pid, *target),
        flag_lithium(pid, "2012-06-01"),
        no_known_allergy(pid, "2012-06-01"),
    ]
    draws = [
        ("2025-09-01", "08:20", "auto", {"lithium": 0.69, "egfr": 88, "tsh": 3.9, "calcium": 2.45}),
        ("2026-03-02", "08:05", "auto", {"lithium": 0.71, "egfr": 86, "tsh": 5.9, "calcium": 2.48}),
    ]
    labs, provs = _labs_for(pid, draws, target)
    res += labs + provs
    res.append(careplan(pid, [
        ("lithium_trough", dt.date(2026, 9, 1), 6),
        ("egfr", dt.date(2026, 9, 1), 6),
        ("tsh", dt.date(2026, 9, 1), 6),
        ("calcium", dt.date(2026, 9, 1), 6),
    ]))
    res.append(survey_obs(pid, "mehmet-phq9-1", cc(loinc("phq9_total")), ts(days(-3), "18:30"), valueInteger=14))
    return res


def jonas():
    pid = "jonas"
    target = (0.6, 0.8)
    res = [
        patient(pid, "Fischer", "Jonas", "male", "1981-06-30", "E11223344", postal="14469"),
        condition_bipolar(pid, "2010", "2010-04-02"),
        lithium_statement(pid, 800, "2015-02-01"),
        goal(pid, *target),
        flag_lithium(pid, "2015-02-01"),
        no_known_allergy(pid, "2015-02-01"),
    ]
    draws = [
        ("2026-04-20", "08:00", "auto", {"lithium": 0.67, "egfr": 95, "tsh": 1.9, "calcium": 2.31, "sodium": 141}),
        (days(-48).isoformat(), "08:10", "auto",
         {"lithium": 0.65, "egfr": 94, "tsh": 2.0, "calcium": 2.30, "sodium": 140}),
    ]
    labs, provs = _labs_for(pid, draws, target)
    res += labs + provs
    last = days(-48)
    res.append(careplan(pid, [
        ("lithium_trough", last + dt.timedelta(days=182), 6),
        ("egfr", last + dt.timedelta(days=182), 6),
        ("tsh", last + dt.timedelta(days=182), 6),
        ("calcium", last + dt.timedelta(days=182), 6),
    ]))
    res += _doses(pid, 800, [-1])
    return res


def shared():
    return [
        practitioner("dr-weber", "Weber", "Julia", "Psychiatry and psychotherapy (Facharzt)"),
        practitioner("dr-koch", "Koch", "Thomas", "General practice (Hausarzt)"),
        organization("labor-potsdam", "MVZ Labor Potsdam (fictitious)", "Medical laboratory"),
        organization("apotheke-am-markt", "Apotheke am Markt (fictitious)", "Community pharmacy"),
        organization("pia-potsdam", "Psychiatric outpatient clinic Potsdam (fictitious)", "Outpatient clinic"),
        device_app(),
    ]


def seed_resources():
    return shared() + anna() + peter() + lena() + mehmet() + jonas()


# --------------------------------------------------------------------------
# story examples: what "Anna's risky week" writes (not part of the seed)
# --------------------------------------------------------------------------
def story_examples():
    mon, tue, wed, thu, fri = (days(i) for i in range(5))
    ex = {}
    ex["MedicationRequest-anna-ibuprofen"] = {
        "resourceType": "MedicationRequest", "id": "anna-ibuprofen", "status": "cancelled", "intent": "proposal",
        "medicationCodeableConcept": drug("M01AE01", "Ibuprofen 400 mg tablet"),
        "subject": ref("Patient", "anna"), "authoredOn": ts(tue, "16:40"),
        "requester": {"display": "Walk-in clinic (fictitious)"},
        "dosageInstruction": [{"text": "400 mg up to three times daily for ankle sprain"}],
        "statusReason": {"text": "Replaced by paracetamol after lithium interaction alert"},
    }
    ex["DetectedIssue-anna-ibuprofen"] = {
        "resourceType": "DetectedIssue", "id": "anna-ddi-ibuprofen", "status": "final",
        "code": cc(coding("act_code", "DRG", "Drug Interaction Alert")), "severity": "high",
        "patient": ref("Patient", "anna"), "identifiedDateTime": ts(tue, "16:40"),
        "author": ref("Device", "lithium-companion-app"),
        "implicated": [ref("MedicationStatement", "anna-lithium"), ref("MedicationRequest", "anna-ibuprofen")],
        "detail": "Ibuprofen (ATC M01AE01, class M01A NSAIDs) reduces renal lithium clearance and can raise "
                  "the lithium level by about a quarter or more.",
        "mitigation": [{"action": cc(sct("med_review"), text="Paracetamol chosen instead of ibuprofen"),
                        "date": ts(tue, "16:45"), "author": {"display": "Walk-in clinic (fictitious)"}}],
    }
    ex["Observation-anna-diarrhea"] = survey_obs("anna", "anna-diarrhea-wed", cc(sct("diarrhea")),
                                                 wed.isoformat(), valueBoolean=True)
    ex["Observation-anna-tremor"] = survey_obs("anna", "anna-tremor-thu", cc(sct("tremor")),
                                               thu.isoformat(), valueBoolean=True)
    ex["RiskAssessment-anna-riskday"] = {
        "resourceType": "RiskAssessment", "id": "anna-riskday-thu", "status": "final",
        "code": cc(local("risk-day")), "subject": ref("Patient", "anna"),
        "occurrenceDateTime": ts(thu, "07:30"), "performer": ref("Device", "lithium-companion-app"),
        "basis": [ref("Observation", "anna-diarrhea-wed"), ref("Observation", "anna-tremor-thu"),
                  ref("Observation", "anna-lithium-7")],
        "prediction": [{"outcome": {"text": "Possible lithium toxicity"},
                        "qualitativeRisk": cc(coding("risk_prob", "high", "High likelihood")),
                        "rationale": "Heat day + diarrhoea + new tremor (rules R5, R6, R8)."}],
        "mitigation": "Urgent lithium level, urea and electrolytes; contact clinic today; follow crisis plan.",
    }
    ex["ServiceRequest-anna-urgent-level"] = {
        "resourceType": "ServiceRequest", "id": "anna-urgent-level", "status": "completed", "intent": "order",
        "priority": "urgent", "code": cc(loinc("lithium_trough")), "subject": ref("Patient", "anna"),
        "authoredOn": ts(thu, "09:10"), "requester": ref("Practitioner", "dr-weber"),
        "reasonCode": [{"text": "Suspected lithium toxicity (risk-day alert red)"}],
        "supportingInfo": [ref("RiskAssessment", "anna-riskday-thu"),
                           ref("MedicationAdministration", "anna-dose-thu")],
        "note": [{"text": "Take blood 12 h after the evening dose; last dose time travels with the order."}],
    }
    dose_thu = administration("anna", 800, ts(thu, "20:00"), 0)
    dose_thu["id"] = "anna-dose-thu"
    ex["MedicationAdministration-anna-dose-thu"] = dose_thu
    li = lab_obs("anna", "lithium", 1.1, ts(fri, "08:05"), 8, target=(0.6, 0.8),
                 last_dose=ts(thu, "20:00"))
    li["basedOn"] = [ref("ServiceRequest", "anna-urgent-level")]
    ex["Observation-anna-lithium-urgent"] = li
    ex["MedicationRequest-anna-dose-change"] = {
        "resourceType": "MedicationRequest", "id": "anna-dose-600", "status": "active", "intent": "order",
        "medicationCodeableConcept": LITHIUM_MED, "subject": ref("Patient", "anna"),
        "authoredOn": ts(fri, "15:00"), "requester": ref("Practitioner", "dr-weber"),
        "reasonReference": [ref("Observation", "anna-lithium-8")],
        "dosageInstruction": [{"text": "1.5 x 400 mg (600 mg) once daily at 20:00; re-check level in 7 days",
                               "timing": {"repeat": {"frequency": 1, "period": 1, "periodUnit": "d",
                                                     "timeOfDay": ["20:00:00"]}},
                               "doseAndRate": [{"doseQuantity": quantity(600, "mg")}]}],
    }
    ex["AuditEvent-anna-read"] = {
        "resourceType": "AuditEvent", "id": "anna-audit-1",
        "type": coding("audit_type", "rest", "RESTful Operation"),
        "action": "R", "recorded": ts(fri, "15:01"), "outcome": "0",
        "agent": [{"who": ref("Practitioner", "dr-weber"), "requestor": True}],
        "source": {"observer": ref("Device", "lithium-companion-app")},
        "entity": [{"what": ref("Patient", "anna")}],
    }
    return ex
