"""Terminology for Lithium Companion.

Single source of truth for every code the project uses. Each code and display
below was checked with $validate-code on https://tx.fhir.org/r4 (see
docs/terminology-check.md). The JavaScript app receives the same tables
through app/js/seed-data.js, which tools/generate_fhir.py writes from here.
"""

BASE = "https://lithium-companion.example/fhir"

SYSTEMS = {
    "loinc": "http://loinc.org",
    "sct": "http://snomed.info/sct",
    "ucum": "http://unitsofmeasure.org",
    "atc": "http://www.whocc.no/atc",
    "atc_de": "http://fhir.de/CodeSystem/bfarm/atc",
    "icd10gm": "http://fhir.de/CodeSystem/bfarm/icd-10-gm",
    "kvid": "http://fhir.de/sid/gkv/kvid-10",
    "idtype_de": "http://fhir.de/CodeSystem/identifier-type-de-basis",
    "lc": BASE + "/CodeSystem/lithium-companion",
    "obs_cat": "http://terminology.hl7.org/CodeSystem/observation-category",
    "interp": "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation",
    "cond_clin": "http://terminology.hl7.org/CodeSystem/condition-clinical",
    "cond_ver": "http://terminology.hl7.org/CodeSystem/condition-ver-status",
    "cond_cat": "http://terminology.hl7.org/CodeSystem/condition-category",
    "act_code": "http://terminology.hl7.org/CodeSystem/v3-ActCode",
    "act_reason": "http://terminology.hl7.org/CodeSystem/v3-ActReason",
    "part_type": "http://terminology.hl7.org/CodeSystem/v3-ParticipationType",
    "consent_scope": "http://terminology.hl7.org/CodeSystem/consentscope",
    "flag_cat": "http://terminology.hl7.org/CodeSystem/flag-category",
    "risk_prob": "http://terminology.hl7.org/CodeSystem/risk-probability",
    "empty_reason": "http://terminology.hl7.org/CodeSystem/list-empty-reason",
    "prov_type": "http://terminology.hl7.org/CodeSystem/provenance-participant-type",
    "audit_type": "http://terminology.hl7.org/CodeSystem/audit-event-type",
    "measure_pop": "http://terminology.hl7.org/CodeSystem/measure-population",
    "allergy_clin": "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical",
    "allergy_ver": "http://terminology.hl7.org/CodeSystem/allergyintolerance-verification",
    "bcp47": "urn:ietf:bcp:47",
    "resource_types": "http://hl7.org/fhir/resource-types",
}

# --- LOINC: what was measured (display = LOINC long common name) -------------
LOINC = {
    "lithium": ("14334-7", "Lithium [Moles/volume] in Serum or Plasma"),
    "lithium_trough": ("74806-1", "Lithium [Moles/volume] in Serum or Plasma --trough"),
    "creatinine_mass": ("2160-0", "Creatinine [Mass/volume] in Serum or Plasma"),
    "creatinine_molar": ("14682-9", "Creatinine [Moles/volume] in Serum or Plasma"),
    "egfr": ("98979-8", "Glomerular filtration rate [Volume Rate/Area] in Serum, Plasma or Blood by Creatinine-based formula (CKD-EPI 2021)/1.73 sq M"),
    "sodium": ("2951-2", "Sodium [Moles/volume] in Serum or Plasma"),
    "potassium": ("2823-3", "Potassium [Moles/volume] in Serum or Plasma"),
    "calcium": ("2000-8", "Calcium [Moles/volume] in Serum or Plasma"),
    "tsh": ("3016-3", "Thyrotropin [Units/volume] in Serum or Plasma"),
    "ft4": ("3024-7", "Thyroxine (T4) free [Mass/volume] in Serum or Plasma"),
    "weight": ("29463-7", "Body weight"),
    "height": ("8302-2", "Body height"),
    "temperature": ("8310-5", "Body temperature"),
    "phq9_panel": ("44249-1", "PHQ-9 quick depression assessment panel [Reported.PHQ]"),
    "phq9_total": ("44261-6", "Patient Health Questionnaire 9 item (PHQ-9) total score [Reported]"),
    "sleep": ("93832-4", "Sleep duration"),
    "time_last_dose": ("29637-6", "Time last dose of Dose"),
    # IPS document and section codes
    "ips_doc": ("60591-5", "Patient summary Document"),
    "sec_problems": ("11450-4", "Problem list - Reported"),
    "sec_meds": ("10160-0", "History of Medication use Narrative"),
    "sec_allergies": ("48765-2", "Allergies and adverse reactions Document"),
    "sec_alerts": ("104605-1", "Alert"),
    "sec_results": ("30954-2", "Relevant diagnostic tests/laboratory data note"),
    "sec_vitals": ("8716-3", "Vital signs note"),
    "sec_plan": ("18776-5", "Plan of Care Note"),
    "consent_doc": ("59284-0", "Consent Document"),
}

# --- SNOMED CT: diagnosis, findings, products, procedures -------------------
SCT = {
    "bipolar": ("13746004", "Bipolar disorder"),
    "bipolar1": ("371596008", "Bipolar I disorder"),
    # observable entities required by the German vital-sign profiles (de.basisprofil.r4)
    "body_weight": ("27113001", "Body weight"),
    "core_body_temp": ("276885007", "Core body temperature"),
    "tremor": ("26079004", "Tremor"),
    "diarrhea": ("62315008", "Diarrhea"),
    "vomiting": ("422400008", "Vomiting"),
    "ataxia": ("20262006", "Ataxia"),
    "dysarthria": ("8011004", "Dysarthria"),
    "drowsy": ("271782001", "Drowsy"),
    "confusion": ("286933003", "Confusional state"),
    "polyuria": ("28442001", "Polyuria"),
    "thirst": ("249477003", "Increased thirst"),
    "fever": ("386661006", "Fever"),
    "dehydration": ("34095006", "Dehydration"),
    "hypothyroidism": ("40930008", "Hypothyroidism"),
    "hyperparathyroidism": ("66999008", "Hyperparathyroidism"),
    "no_known_allergy": ("716186003", "No known allergy"),
    "lithium_400_pr": ("765613007", "Lithium carbonate 400 mg prolonged-release oral tablet"),
    "lithium_therapy": ("68852009", "Lithium therapy"),
    "lithium_monitoring": ("1285702007", "Monitoring of lithium therapy"),
    "med_interaction": ("79899007", "Medication interaction"),
    "med_review": ("182836005", "Review of medication"),
    "risk_assessment": ("225338004", "Risk assessment"),
    "oral_route": ("26643006", "Oral route"),
}

ICD10GM_VERSION = "2026"  # de.basisprofil.r4 CodingICD10GM makes Coding.version mandatory
ICD10GM = {"bipolar_remission": ("F31.7", "Bipolare affektive Störung, gegenwärtig remittiert")}

# --- WHO ATC (drugs and classes) -------------------------------------------
ATC = {
    "N05AN01": "lithium",
    "M01AE01": "ibuprofen",
    "M01AE02": "naproxen",
    "M01AB05": "diclofenac",
    "C09AA05": "ramipril",
    "C09CA06": "candesartan",
    "C03AA03": "hydrochlorothiazide",
    "N02BE01": "paracetamol",
}
ATC_CLASSES = {
    "M01A": "ANTIINFLAMMATORY AND ANTIRHEUMATIC PRODUCTS, NON-STEROIDS",
    "C09A": "ACE INHIBITORS, PLAIN",
    "C09B": "ACE INHIBITORS, COMBINATIONS",
    "C09C": "ANGIOTENSIN II RECEPTOR BLOCKERS (ARBs), PLAIN",
    "C09D": "ANGIOTENSIN II RECEPTOR BLOCKERS (ARBs), COMBINATIONS",
    "C03A": "LOW-CEILING DIURETICS, THIAZIDES",
}

# --- UCUM units used by the project (German lab practice included) ---------
UCUM = {
    "mmol/L": "millimole per liter",
    "umol/L": "micromole per liter",
    "mg/dL": "milligram per deciliter",
    "mL/min/{1.73_m2}": "milliliter per minute per 1.73 square meter",
    "m[IU]/L": "milli international unit per liter",
    "ng/dL": "nanogram per deciliter",
    "h": "hour",
    "kg": "kilogram",
    "cm": "centimeter",
    "Cel": "degree Celsius",
    "{score}": "score",
    "mg": "milligram",
    "%": "percent",
}

# --- Local CodeSystem: only for concepts with no suitable standard code ----
LOCAL = [
    ("trough-status", "Trough sample timing status",
     "Whether a lithium sample was drawn inside the 12-hour trough window."),
    ("valid-trough", "Valid 12-hour trough (10 to 14 h after last dose)", None),
    ("outside-window", "Sample outside the 10 to 14 h trough window", None),
    ("timing-unknown", "Time of last dose unknown", None),
    ("hours-since-last-dose", "Hours between last lithium dose and blood sample",
     "Derived from LOINC 29637-6 (time of last dose) and the specimen time."),
    ("mood-rating", "Daily mood self-rating (-3 very low to +3 very high)", None),
    ("risk-day", "Lithium risk-day assessment",
     "Combined daily assessment of toxicity and relapse risk by the rules engine."),
    ("lithium-twin", "Lithium Twin pharmacokinetic forecast",
     "Model-based forecast of the serum lithium trough under a what-if scenario."),
    ("heat-day", "Forecast heat day (maximum temperature at or above threshold)", None),
    ("monitoring-standard", "Lithium monitoring standard met",
     "Quality measure population for lithium, renal and thyroid monitoring."),
]

TROUGH_WINDOW_H = (10.0, 14.0)
TARGET_DEFAULT = (0.6, 0.8)
TOXIC_LEVEL = 1.5


def coding(system_key, code, display=None):
    c = {"system": SYSTEMS[system_key], "code": code}
    if display:
        c["display"] = display
    return c


def loinc(key):
    code, display = LOINC[key]
    return coding("loinc", code, display)


def sct(key):
    code, display = SCT[key]
    return coding("sct", code, display)


def atc(code):
    display = ATC.get(code) or ATC_CLASSES.get(code)
    return coding("atc", code, display)


# BfArM ATC (German edition). de.basisprofil.r4 CodingATC makes Coding.version mandatory.
ATC_DE_VERSION = "2026"
ATC_DE = {"N05AN01": "Lithium"}


def atc_de(code):
    c = coding("atc_de", code, ATC_DE[code])
    c["version"] = ATC_DE_VERSION
    return c


# Profiles. de.basisprofil.r4 1.6.0 has no Patient or Condition profile (those are in gematik ISiK), so the
# project derives its own from the IPS profiles and slices the German building blocks in (fhir/profiles/).
PROFILES = {
    "patient": BASE + "/StructureDefinition/lithium-companion-patient-de",
    "condition": BASE + "/StructureDefinition/lithium-companion-condition-de",
    "weight": "http://fhir.de/StructureDefinition/observation-de-vitalsign-koerpergewicht",
    "temperature": "http://fhir.de/StructureDefinition/observation-de-vitalsign-koerpertemperatur",
}
VITAL_SCT = {"weight": "body_weight", "temperature": "core_body_temp"}


def local(code):
    for c, display, _ in LOCAL:
        if c == code:
            return coding("lc", code, display)
    raise KeyError(code)


def quantity(value, unit):
    if unit not in UCUM:
        raise ValueError("unit not in project UCUM list: " + unit)
    return {"value": value, "unit": unit, "system": SYSTEMS["ucum"], "code": unit}


def cc(*codings, text=None):
    out = {"coding": list(codings)}
    if text:
        out["text"] = text
    return out


def known_codes():
    """Every (system, code) pair that the project may emit, for validators."""
    pairs = set()
    for code, _ in LOINC.values():
        pairs.add((SYSTEMS["loinc"], code))
    for code, _ in SCT.values():
        pairs.add((SYSTEMS["sct"], code))
    for code, _ in ICD10GM.values():
        pairs.add((SYSTEMS["icd10gm"], code))
    for code in list(ATC) + list(ATC_CLASSES):
        pairs.add((SYSTEMS["atc"], code))
    for code in ATC_DE:
        pairs.add((SYSTEMS["atc_de"], code))
    for unit in UCUM:
        pairs.add((SYSTEMS["ucum"], unit))
    for code, _, _ in LOCAL:
        pairs.add((SYSTEMS["lc"], code))
    return pairs


def display_for(system, code):
    """Expected display for a code, or None if the project does not fix one."""
    for table, key in ((LOINC, "loinc"), (SCT, "sct"), (ICD10GM, "icd10gm")):
        if system == SYSTEMS[key]:
            for c, d in table.values():
                if c == code:
                    return d
    if system == SYSTEMS["atc"]:
        return ATC.get(code) or ATC_CLASSES.get(code)
    if system == SYSTEMS["lc"]:
        for c, d, _ in LOCAL:
            if c == code:
                return d
    return None
