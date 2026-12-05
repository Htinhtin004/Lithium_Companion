"""Clinic quality measure: are lithium monitoring standards met? (MeasureReport)

Mirrors app/js/core/quality.js. Standards (NICE CG185 / QS95, SPS):
  lithium level within 6 months (3 months if high risk), eGFR within 6 months,
  TSH within 6 months. High risk: age >= 65, eGFR < 60 or an interacting drug.
Baseline from a UK primary-care audit: 30 %, 55 % and 50 % of patients met them.
"""
import datetime as dt

from .terminology import ATC_CLASSES, BASE, LOINC, SYSTEMS, cc, coding, local, quantity

STANDARDS = [
    ("lithium", "Lithium level within 6 months (3 if high risk)", LOINC["lithium"][0], 30),
    ("renal", "eGFR within 6 months", LOINC["egfr"][0], 55),
    ("thyroid", "TSH within 6 months", LOINC["tsh"][0], 50),
]


def _obs_dates(resources, pid, loinc_code):
    out = []
    for r in resources:
        if r["resourceType"] != "Observation" or r["subject"]["reference"] != "Patient/" + pid:
            continue
        if any(c.get("code") == loinc_code for c in r["code"].get("coding", [])):
            out.append(dt.date.fromisoformat(r["effectiveDateTime"][:10]))
    return sorted(out)


def _latest_value(resources, pid, loinc_code):
    best = None
    for r in resources:
        if r["resourceType"] == "Observation" and r["subject"]["reference"] == "Patient/" + pid and \
                any(c.get("code") == loinc_code for c in r["code"].get("coding", [])):
            if best is None or r["effectiveDateTime"] > best["effectiveDateTime"]:
                best = r
    return best["valueQuantity"]["value"] if best else None


def high_risk(resources, pid, today):
    pat = next(r for r in resources if r["resourceType"] == "Patient" and r["id"] == pid)
    birth = dt.date.fromisoformat(pat["birthDate"])
    age = today.year - birth.year - ((today.month, today.day) < (birth.month, birth.day))
    egfr = _latest_value(resources, pid, LOINC["egfr"][0])
    interacting = False
    for r in resources:
        if r["resourceType"] in ("MedicationStatement", "MedicationRequest") and r.get("status") == "active" \
                and r["subject"]["reference"] == "Patient/" + pid:
            for c in r["medicationCodeableConcept"].get("coding", []):
                if c.get("system") == SYSTEMS["atc"] and any(c["code"].startswith(p) for p in ATC_CLASSES):
                    interacting = True
    return age >= 65 or (egfr is not None and egfr < 60) or interacting


def evaluate(resources, today):
    pids = [r["id"] for r in resources if r["resourceType"] == "Patient"]
    results = {}
    for key, _, code, _ in STANDARDS:
        met = []
        for pid in pids:
            window = 91 if key == "lithium" and high_risk(resources, pid, today) else 182
            dates = _obs_dates(resources, pid, code)
            if dates and (today - dates[-1]).days <= window:
                met.append(pid)
        results[key] = met
    return pids, results


def measure_report(resources, today, generated):
    pids, results = evaluate(resources, today)
    groups = []
    for key, title, _, baseline in STANDARDS:
        num, den = len(results[key]), len(pids)
        groups.append({
            "id": key,
            "code": cc(local("monitoring-standard"), text=title),
            "population": [
                {"code": cc(coding("measure_pop", "denominator", "Denominator")), "count": den},
                {"code": cc(coding("measure_pop", "numerator", "Numerator")), "count": num},
            ],
            "measureScore": quantity(round(100.0 * num / den, 1) if den else 0, "%"),
        })
    return {
        "resourceType": "MeasureReport",
        "id": "lithium-monitoring-%s" % today.isoformat(),
        "status": "complete",
        "type": "summary",
        "measure": BASE + "/Measure/lithium-monitoring",
        "date": generated,
        "period": {"start": (today - dt.timedelta(days=182)).isoformat(), "end": today.isoformat()},
        "reporter": {"reference": "Organization/pia-potsdam"},
        "group": groups,
    }
