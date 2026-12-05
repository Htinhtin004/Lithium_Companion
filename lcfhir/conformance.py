"""CodeSystem, ValueSets and CapabilityStatement (conformance resources)."""
from .terminology import (ATC_CLASSES, BASE, LOCAL, LOINC, SCT, SYSTEMS, UCUM)

VERSION = "2.0.0"
DATE = "2026-12-07"
PUBLISHER = "Lithium Companion team, HPI Digital Health Interoperability 2026/27"


def _meta(rtype, rid, name, title, description):
    return {
        "resourceType": rtype,
        "id": rid,
        "url": "%s/%s/%s" % (BASE, rtype, rid),
        "version": VERSION,
        "name": name,
        "title": title,
        "status": "draft",
        "experimental": True,
        "date": DATE,
        "publisher": PUBLISHER,
        "description": description,
    }


def code_system():
    cs = _meta("CodeSystem", "lithium-companion", "LithiumCompanionConcepts", "Lithium Companion Concepts",
               "Concepts with no suitable standard code: trough timing, derived hours since last dose, "
               "daily mood self-rating, risk-day assessment, Lithium Twin forecast and quality measure.")
    cs.update({"caseSensitive": True, "content": "complete", "count": len(LOCAL), "concept": []})
    for code, display, definition in LOCAL:
        c = {"code": code, "display": display}
        if definition:
            c["definition"] = definition
        cs["concept"].append(c)
    return cs


def _vs(rid, name, title, description, system, concepts):
    vs = _meta("ValueSet", rid, name, title, description)
    vs["compose"] = {"include": [{"system": system,
                                  "concept": [{"code": c, "display": d} for c, d in concepts]}]}
    return vs


def value_sets():
    lab_keys = ["lithium", "lithium_trough", "creatinine_mass", "creatinine_molar", "egfr", "sodium",
                "potassium", "calcium", "tsh", "ft4"]
    tox = ["tremor", "diarrhea", "vomiting", "ataxia", "dysarthria", "drowsy", "confusion"]
    dehyd = ["diarrhea", "vomiting", "fever", "thirst", "polyuria", "dehydration"]
    local = {c: d for c, d, _ in LOCAL}
    return [
        _vs("lithium-monitoring-labs", "LithiumMonitoringLabs", "Lithium Monitoring Labs",
            "LOINC codes for laboratory tests that monitor lithium therapy (level, kidney, electrolytes, "
            "thyroid, calcium).", SYSTEMS["loinc"], [LOINC[k] for k in lab_keys]),
        _vs("lithium-toxicity-symptoms", "LithiumToxicitySymptoms", "Lithium Toxicity Symptoms",
            "SNOMED CT findings that can signal lithium toxicity; asked in the daily check-in.",
            SYSTEMS["sct"], [SCT[k] for k in tox]),
        _vs("lithium-dehydration-risk-findings", "LithiumDehydrationRiskFindings",
            "Lithium Dehydration Risk Findings",
            "SNOMED CT findings that reduce body water or renal lithium clearance.",
            SYSTEMS["sct"], [SCT[k] for k in dehyd]),
        _vs("lithium-interacting-drug-classes", "LithiumInteractingDrugClasses",
            "Lithium Interacting Drug Classes",
            "WHO ATC classes known to raise serum lithium. A drug matches when its ATC code starts with "
            "one of these class codes.", SYSTEMS["atc"], list(ATC_CLASSES.items())),
        _vs("lithium-trough-status", "LithiumTroughStatus", "Lithium Trough Status",
            "Whether a lithium sample was a valid 12-hour trough.", SYSTEMS["lc"],
            [(c, local[c]) for c in ("valid-trough", "outside-window", "timing-unknown")]),
        _vs("lithium-companion-units", "LithiumCompanionUnits", "Lithium Companion UCUM Units",
            "UCUM units accepted for monitoring results, including German conventional units "
            "(creatinine mg/dL, TSH mIU/L as m[IU]/L).", SYSTEMS["ucum"], list(UCUM.items())),
    ]


def capability_statement():
    types = ["Patient", "Practitioner", "Organization", "RelatedPerson", "Device", "Condition",
             "MedicationStatement", "MedicationRequest", "MedicationAdministration", "Observation", "Goal",
             "CarePlan", "ServiceRequest", "Flag", "AllergyIntolerance", "DetectedIssue", "RiskAssessment",
             "Consent", "Provenance", "AuditEvent", "MeasureReport", "Bundle", "CodeSystem", "ValueSet"]
    cs = _meta("CapabilityStatement", "lithium-companion-server", "LithiumCompanionServer",
               "Lithium Companion demo FHIR server",
               "Zero-dependency FHIR R4 demo server: read, search, create, update, transaction, "
               "Patient/$summary (IPS) and an AuditEvent for every read.")
    cs.update({
        "kind": "instance",
        "implementation": {"description": "Lithium Companion demo server (in-memory)"},
        "fhirVersion": "4.0.1",
        "format": ["application/fhir+json", "json"],
        "rest": [{
            "mode": "server",
            "resource": [{
                "type": t,
                "interaction": [{"code": c} for c in ("read", "search-type", "create", "update", "delete")],
                "searchParam": [{"name": "patient", "type": "reference"},
                                {"name": "code", "type": "token"},
                                {"name": "category", "type": "token"},
                                {"name": "_lastUpdated", "type": "date"}],
            } for t in types],
            "interaction": [{"code": "transaction"}, {"code": "batch"}],
            "operation": [{"name": "summary",
                           "definition": "http://hl7.org/fhir/uv/ips/OperationDefinition/summary"}],
        }],
    })
    return cs
