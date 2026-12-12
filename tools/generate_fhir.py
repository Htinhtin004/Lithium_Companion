#!/usr/bin/env python3
"""Generate every FHIR artefact of the project from lcfhir/ (single source of truth).

Writes:
  fhir/examples/*.json           short, coded JSON examples (one resource each)
  fhir/terminology/*.json        CodeSystem and ValueSets
  fhir/profiles/*.json           Patient and Condition profiles for Germany (IPS + de.basisprofil.r4)
  fhir/ips/*.json                IPS documents (full and diagnosis withheld)
  fhir/seed/seed-transaction.json  transaction Bundle that loads the demo into any FHIR server
  fhir/CapabilityStatement-lithium-companion-server.json
  app/js/seed-data.js            the same data and terminology for the web app

Usage:
  python tools/generate_fhir.py           write files
  python tools/generate_fhir.py --check   exit 1 if any committed file is out of date (used in CI)
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from lcfhir import conformance, ips, model, quality, terminology  # noqa: E402

EXAMPLES = {
    # file name: (resourceType, id)
    "Patient-anna": ("Patient", "anna"),
    "Condition-anna-bipolar": ("Condition", "anna-bipolar"),
    "MedicationStatement-anna-lithium": ("MedicationStatement", "anna-lithium"),
    "MedicationAdministration-anna-dose": ("MedicationAdministration", "anna-dose-3"),
    "Observation-anna-lithium-trough": ("Observation", "anna-lithium-7"),
    "Observation-anna-egfr": ("Observation", "anna-egfr-7"),
    "Observation-anna-creatinine-mgdl": ("Observation", "anna-creatinine-mass-7"),
    "Observation-anna-sleep": ("Observation", "anna-sleep-1"),
    "Observation-anna-mood": ("Observation", "anna-mood-1"),
    "Observation-anna-weight": ("Observation", "anna-weight-1"),
    "Observation-lena-lithium-outside-window": ("Observation", "lena-lithium-3"),
    "Goal-anna-target": ("Goal", "anna-goal"),
    "CarePlan-anna-monitoring": ("CarePlan", "anna-careplan"),
    "Flag-anna-lithium": ("Flag", "anna-flag"),
    "Consent-anna-sharing": ("Consent", "anna-consent"),
    "Provenance-anna-lab": ("Provenance", "anna-prov-7"),
    "MedicationRequest-peter-ramipril": ("MedicationRequest", "peter-ramipril"),
    "DetectedIssue-peter-ramipril": ("DetectedIssue", "peter-ddi-ramipril"),
    "AllergyIntolerance-anna-nka": ("AllergyIntolerance", "anna-nka"),
    "Device-lithium-companion-app": ("Device", "lithium-companion-app"),
}


def dump(obj):
    return json.dumps(obj, indent=2, ensure_ascii=False) + "\n"


def build_outputs():
    seed = model.seed_resources()
    by_key = {(r["resourceType"], r["id"]): r for r in seed}
    if len(by_key) != len(seed):
        raise SystemExit("duplicate resource ids in the seed")
    out = {}
    for name, key in EXAMPLES.items():
        out["fhir/examples/%s.json" % name] = dump(by_key[key])
    for name, res in model.story_examples().items():
        out["fhir/examples/story/%s.json" % name] = dump(res)
    generated = model.ts(model.DEMO_TODAY, "09:00")
    out["fhir/examples/MeasureReport-lithium-monitoring.json"] = dump(
        quality.measure_report(seed, model.DEMO_TODAY, generated))

    cs = conformance.code_system()
    out["fhir/terminology/CodeSystem-%s.json" % cs["id"]] = dump(cs)
    value_sets = conformance.value_sets()
    for vs in value_sets:
        out["fhir/terminology/ValueSet-%s.json" % vs["id"]] = dump(vs)
    for sd in conformance.structure_definitions():
        out["fhir/profiles/StructureDefinition-%s.json" % sd["id"]] = dump(sd)
    cap = conformance.capability_statement()
    out["fhir/CapabilityStatement-%s.json" % cap["id"]] = dump(cap)

    out["fhir/ips/IPS-anna-full.json"] = dump(ips.build(seed, "anna", generated))
    out["fhir/ips/IPS-anna-diagnosis-withheld.json"] = dump(ips.build(seed, "anna", generated, True))
    out["fhir/ips/IPS-peter-full.json"] = dump(ips.build(seed, "peter", generated))

    out["fhir/seed/seed-transaction.json"] = dump({
        "resourceType": "Bundle",
        "id": "lithium-companion-seed",
        "type": "transaction",
        "entry": [{"fullUrl": "%s/%s/%s" % (terminology.BASE, r["resourceType"], r["id"]),
                   "resource": r,
                   "request": {"method": "PUT", "url": "%s/%s" % (r["resourceType"], r["id"])}}
                  for r in seed],
    })

    seed_js = {
        "demoToday": model.DEMO_TODAY.isoformat(),
        "base": terminology.BASE,
        "systems": terminology.SYSTEMS,
        "loinc": terminology.LOINC,
        "sct": terminology.SCT,
        "icd10gm": terminology.ICD10GM,
        "atc": terminology.ATC,
        "atcClasses": terminology.ATC_CLASSES,
        "atcDe": terminology.ATC_DE,
        "atcDeVersion": terminology.ATC_DE_VERSION,
        "profiles": terminology.PROFILES,
        "vitalSct": terminology.VITAL_SCT,
        "ucum": terminology.UCUM,
        "local": [{"code": c, "display": d} for c, d, _ in terminology.LOCAL],
        "troughWindow": terminology.TROUGH_WINDOW_H,
        "toxicLevel": terminology.TOXIC_LEVEL,
        "codeSystem": cs,
        "valueSets": value_sets,
        "resources": seed,
    }
    out["app/js/seed-data.js"] = (
        "/* GENERATED by tools/generate_fhir.py from lcfhir/. Do not edit by hand. */\n"
        "(function (root) {\n  root.LC_SEED = " + json.dumps(seed_js, indent=1, ensure_ascii=False) +
        ";\n})(typeof globalThis !== 'undefined' ? globalThis : this);\n")
    return out


def main():
    check = "--check" in sys.argv
    stale = []
    for rel, content in sorted(build_outputs().items()):
        path = os.path.join(ROOT, rel)
        if check:
            try:
                with open(path, encoding="utf-8", newline="") as fh:
                    if fh.read() != content:
                        stale.append(rel)
            except FileNotFoundError:
                stale.append(rel)
            continue
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(content)
        print("wrote", rel)
    if check:
        if stale:
            print("Out of date (run python tools/generate_fhir.py):\n  " + "\n  ".join(stale))
            return 1
        print("All generated FHIR files are up to date.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
