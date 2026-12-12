"""Project-level FHIR checks that run offline in CI and in the demo server.

These checks do not replace the official HL7 FHIR Validator (see
.github/workflows/fhir-validator.yml); they catch the mistakes that matter most
for this project quickly and without Java: unknown or mistyped codes, wrong
displays, non-UCUM units, broken references, malformed dates, IPS structure,
trough-status consistency and diagnosis leakage in the withheld passport.
"""
import re

from .terminology import (LOINC, SYSTEMS, TROUGH_WINDOW_H, display_for, known_codes)
from .ips import references

ID_RE = re.compile(r"^[A-Za-z0-9\-\.]{1,64}$")
DATE_RE = re.compile(r"^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$")
DATETIME_RE = re.compile(
    r"^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01])(T([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?"
    r"(Z|[+-]((0\d|1[0-3]):[0-5]\d|14:00)))?)?)?$")
INSTANT_KEYS = {"issued", "recorded", "timestamp", "lastUpdated"}
DATE_KEYS = {"birthDate"}
DATETIME_KEYS = {"effectiveDateTime", "onsetDateTime", "recordedDate", "authoredOn", "dateTime", "date",
                 "occurrenceDateTime", "identifiedDateTime", "valueDateTime", "dateAsserted", "start", "end"}
CONTROLLED = {SYSTEMS[k] for k in ("loinc", "sct", "ucum", "atc", "lc", "icd10gm", "atc_de")}
RESOURCE_TYPES = {
    "Patient", "Practitioner", "Organization", "RelatedPerson", "Device", "Condition", "MedicationStatement",
    "MedicationRequest", "MedicationAdministration", "Observation", "Goal", "CarePlan", "ServiceRequest",
    "Flag", "AllergyIntolerance", "DetectedIssue", "RiskAssessment", "Consent", "Provenance", "AuditEvent",
    "MeasureReport", "Bundle", "Composition", "CodeSystem", "ValueSet", "CapabilityStatement", "StructureDefinition",
    "OperationOutcome",
}
GERMAN_VERSIONED = {SYSTEMS["icd10gm"], SYSTEMS["atc_de"]}
DIAGNOSIS_MARKERS = ("13746004", "371596008", "F31", "ipolar", "Condition/")


def _walk(node, path, issues, known):
    if isinstance(node, dict):
        if "system" in node and "code" in node and isinstance(node.get("code"), str):
            system, code = node["system"], node["code"]
            if system in CONTROLLED and (system, code) not in known:
                issues.append("%s: unknown code %s|%s" % (path, system, code))
            if system in GERMAN_VERSIONED and not node.get("version"):
                # de.basisprofil.r4: CodingICD10GM and CodingATC require Coding.version
                issues.append("%s: %s coding without version (required by de.basisprofil.r4)" % (path, code))
            expected = display_for(system, code)
            if "display" in node and expected and node["display"] != expected:
                issues.append("%s: display '%s' should be '%s'" % (path, node["display"], expected))
            if system == SYSTEMS["ucum"] and "unit" in node and "value" in node and node["code"] != node["unit"]:
                issues.append("%s: UCUM unit '%s' differs from code '%s'" % (path, node["unit"], node["code"]))
        if "value" in node and "unit" in node and "system" not in node and isinstance(node["value"], (int, float)):
            issues.append("%s: quantity without UCUM system" % path)
        for key, value in node.items():
            sub = "%s.%s" % (path, key)
            if isinstance(value, str):
                if key in DATE_KEYS and not DATE_RE.match(value):
                    issues.append("%s: bad date '%s'" % (sub, value))
                elif key in DATETIME_KEYS and not DATETIME_RE.match(value):
                    issues.append("%s: bad dateTime '%s'" % (sub, value))
                elif key in INSTANT_KEYS and not re.match(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$", value):
                    issues.append("%s: bad instant '%s'" % (sub, value))
            _walk(value, sub, issues, known)
    elif isinstance(node, list):
        for i, value in enumerate(node):
            _walk(value, "%s[%d]" % (path, i), issues, known)


def check_resource(res, issues=None):
    issues = [] if issues is None else issues
    rtype = res.get("resourceType")
    label = "%s/%s" % (rtype, res.get("id"))
    if rtype not in RESOURCE_TYPES:
        issues.append("%s: unexpected resourceType" % label)
    if "id" in res and not ID_RE.match(res["id"]):
        issues.append("%s: invalid id" % label)
    if "text" in res and not res["text"]["div"].startswith('<div xmlns="http://www.w3.org/1999/xhtml">'):
        issues.append("%s: narrative div lacks XHTML namespace" % label)
    if rtype == "Observation":
        for key in ("status", "code"):
            if key not in res:
                issues.append("%s: missing %s" % (label, key))
        _check_trough(res, label, issues)
    if rtype == "Patient":
        from . import kvnr
        for ident in res.get("identifier", []):
            if ident.get("system") == SYSTEMS["kvid"] and not kvnr.is_valid(ident.get("value")):
                issues.append("%s: KVNR check digit invalid" % label)
    _walk(res, label, issues, known_codes())
    return issues


def _check_trough(obs, label, issues):
    codings = obs["code"].get("coding", [])
    if not any(c.get("code") == LOINC["lithium"][0] for c in codings):
        return
    comps = {c["code"]["coding"][0]["code"]: c for c in obs.get("component", [])}
    if "trough-status" not in comps:
        issues.append("%s: lithium result without trough-status component" % label)
        return
    status = comps["trough-status"]["valueCodeableConcept"]["coding"][0]["code"]
    hours = comps.get("hours-since-last-dose", {}).get("valueQuantity", {}).get("value")
    if hours is None:
        expected = "timing-unknown"
    else:
        lo, hi = TROUGH_WINDOW_H
        expected = "valid-trough" if lo <= hours <= hi else "outside-window"
    if status != expected:
        issues.append("%s: trough-status %s but %s h implies %s" % (label, status, hours, expected))


def check_bundle(bundle, require_resolved=True):
    issues = []
    if bundle.get("resourceType") != "Bundle":
        return ["not a Bundle"]
    entries = bundle.get("entry", [])
    present = set()
    for e in entries:
        r = e.get("resource", {})
        present.add("%s/%s" % (r.get("resourceType"), r.get("id")))
        check_resource(r, issues)
        if bundle.get("type") in ("document", "collection") and not e.get("fullUrl"):
            issues.append("entry %s/%s without fullUrl" % (r.get("resourceType"), r.get("id")))
    if require_resolved:
        for e in entries:
            for target in references(e.get("resource", {})):
                if target not in present:
                    issues.append("unresolved reference %s in %s/%s" % (
                        target, e["resource"]["resourceType"], e["resource"].get("id")))
    if len(present) != len(entries):
        issues.append("duplicate resources in bundle")
    if bundle.get("type") == "document":
        issues.extend(_check_ips(bundle))
    return issues


def _check_ips(bundle):
    issues = []
    for key in ("identifier", "timestamp"):
        if key not in bundle:
            issues.append("IPS Bundle missing %s" % key)
    entries = bundle.get("entry", [])
    if not entries or entries[0]["resource"]["resourceType"] != "Composition":
        return issues + ["IPS first entry must be a Composition"]
    comp = entries[0]["resource"]
    if comp["type"]["coding"][0]["code"] != LOINC["ips_doc"][0]:
        issues.append("Composition.type must be LOINC 60591-5")
    codes = [s["code"]["coding"][0]["code"] for s in comp.get("section", [])]
    for key in ("sec_problems", "sec_allergies", "sec_meds"):
        if LOINC[key][0] not in codes:
            issues.append("IPS required section %s missing" % LOINC[key][0])
    for s in comp.get("section", []):
        if "text" not in s:
            issues.append("section %s has no narrative" % s["title"])
        if bool(s.get("entry")) == bool(s.get("emptyReason")):
            issues.append("section %s needs entries or an emptyReason (not both)" % s["title"])
    return issues


def check_no_diagnosis(bundle):
    """True when a passport carries no trace of the psychiatric diagnosis."""
    import json
    text = json.dumps(bundle, ensure_ascii=False)
    return [m for m in DIAGNOSIS_MARKERS if m in text]
