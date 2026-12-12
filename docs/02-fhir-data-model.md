# 2. FHIR R4 data model (Germany + IPS)

All resources are **FHIR R4 (4.0.1)**. German specifics follow **de.basisprofil.r4** (KVNR identifier,
ICD-10-GM and BfArM ATC code systems); the patient summary follows **HL7 IPS** (`hl7.fhir.uv.ips`), which is
also the basis of the EU Patient Summary (EPS). Every example in `fhir/` is generated from one Python source
(`lcfhir/`) and validated (`tools/validate_fhir.py`, HL7 Validator in CI).

### How the German base profiles are applied (de.basisprofil.r4 1.6.0)

The German base profiles define **building blocks**, not complete Patient or Condition profiles (those live in
gematik ISiK). The project therefore publishes two small profiles in `fhir/profiles/` that derive from the IPS
profiles and slice the German blocks in. Resources claim them in `meta.profile`, so the HL7 validator really
applies the German rules (loading the package alone does not).

| German building block | Used in | Enforced |
|---|---|---|
| `identifier-kvid-10` | `Patient.identifier:kvnr` (lithium-companion-patient-de) | system `http://fhir.de/sid/gkv/kvid-10`, format `^[A-Z][0-9]{9}$` (kvid-1, severity *warning* by design); the check digit is checked by `lcfhir/kvnr.py` |
| `CodingICD10GM` | `Condition.code.coding:icd10gm` (lithium-companion-condition-de) | system, **version** and code required |
| `CodingATC` | BfArM ATC coding of lithium (`http://fhir.de/CodeSystem/bfarm/atc`, version 2026) | version required (checked by `lcfhir/validate.py`) |
| `observation-de-vitalsign-koerpergewicht` / `-koerpertemperatur` | weight and temperature Observations | LOINC `29463-7` / `8310-5` plus SNOMED CT `27113001` / `276885007` from the required German ValueSets; UCUM |

`tests/fhir-negative/` holds deliberately broken resources (ICD-10-GM without version, weight with an invalid
SNOMED CT code); the validator workflow fails if they are ever accepted.

## Mapping: data element → resource → coding

| Data element | Resource (profile) | Coding |
|---|---|---|
| Patient, KVNR, language | `Patient` (lithium-companion-patient-de = Patient-uv-ips + `identifier-kvid-10`) | identifier system `http://fhir.de/sid/gkv/kvid-10`, type `KVZ10`; BCP-47 `de` |
| Bipolar I disorder in remission | `Condition` (lithium-companion-condition-de = Condition-uv-ips + `CodingICD10GM`) | SNOMED CT `371596008` + ICD-10-GM `F31.7` (version 2026) |
| Lithium therapy (what the patient takes) | `MedicationStatement` (MedicationStatement-uv-ips) | SNOMED CT `765613007` · WHO ATC `N05AN01` · BfArM ATC `N05AN01` (version 2026, `CodingATC`) · dose UCUM `mg` · route SNOMED `26643006` |
| New prescription / dose change | `MedicationRequest` | same codes; `reasonReference` → the lithium Observation |
| Each dose taken | `MedicationAdministration` | same codes; `effectiveDateTime` = dose time |
| Lithium level **with trough timing** | `Observation` (laboratory) | LOINC `14334-7`, UCUM `mmol/L`; component LOINC `29637-6` (time of last dose), local `hours-since-last-dose` (h), local `trough-status` |
| Kidney, electrolytes, thyroid, calcium | `Observation` (laboratory) | LOINC `2160-0`/`14682-9`, `98979-8` (CKD-EPI 2021), `2951-2`, `2823-3`, `3016-3`, `3024-7`, `2000-8` |
| Weight, height, temperature | `Observation` (vital-signs; weight and temperature: German profiles `observation-de-vitalsign-koerpergewicht` / `-koerpertemperatur`) | LOINC `29463-7`, `8302-2`, `8310-5`; SNOMED CT `27113001` (weight), `276885007` (temperature); UCUM `kg`, `cm`, `Cel` |
| Mood, sleep, symptoms, PHQ-9 | `Observation` (survey) | local `mood-rating`; LOINC `93832-4`, `44261-6`; SNOMED CT findings (tremor `26079004`, diarrhoea `62315008`, …) |
| Personal target range | `Goal` | target measure LOINC `74806-1`, `detailRange` in `mmol/L` |
| Monitoring schedule | `CarePlan` | category SNOMED `1285702007` Monitoring of lithium therapy; activities with LOINC codes |
| Lab order with dose time | `ServiceRequest` | LOINC `74806-1`; `supportingInfo` → MedicationAdministration |
| Interaction alert | `DetectedIssue` | v3 ActCode `DRG`; `implicated` lithium + new drug; `mitigation` SNOMED `182836005` |
| "Takes lithium" alert | `Flag` (Flag-alert-uv-ips) | category `drug`; SNOMED `68852009` Lithium therapy |
| No known allergy | `AllergyIntolerance` | SNOMED `716186003` |
| Risk day / Twin forecast | `RiskAssessment` | local `risk-day` / `lithium-twin`; `qualitativeRisk` risk-probability; `basis` = evidence |
| Sharing choices | `Consent` | scope `patient-privacy`, category LOINC `59284-0`, policy v3 `OPTIN`, actors with role `IRCP`, purpose `TREAT`/`ETREAT` |
| Who looked | `AuditEvent` | type `rest`, purposeOfEvent `TREAT`/`ETREAT` |
| Where a value came from | `Provenance` | agent type `author` (laboratory) |
| Clinic quality | `MeasureReport` | populations `numerator`/`denominator`, score in `%` |
| Lithium Passport | `Bundle` (document, Bundle-uv-ips) + `Composition` (Composition-uv-ips) | LOINC `60591-5`; sections `11450-4`, `10160-0`, `48765-2`, `104605-1`, `30954-2`, `8716-3`, `18776-5` |

The full list of 24 resource types is in the `CapabilityStatement` (`fhir/CapabilityStatement-lithium-companion-server.json`).

## Short JSON examples

### Patient with German KVNR (`fhir/examples/Patient-anna.json`)
```json
{
  "resourceType": "Patient", "id": "anna",
  "meta": { "profile": ["https://lithium-companion.example/fhir/StructureDefinition/lithium-companion-patient-de"] },
  "identifier": [{
    "use": "official",
    "type": { "coding": [{ "system": "http://fhir.de/CodeSystem/identifier-type-de-basis", "code": "KVZ10" }] },
    "system": "http://fhir.de/sid/gkv/kvid-10", "value": "A123456780"
  }],
  "name": [{ "use": "official", "family": "Muster", "given": ["Anna"] }],
  "gender": "female", "birthDate": "1992-03-14",
  "communication": [{ "language": { "coding": [{ "system": "urn:ietf:bcp:47", "code": "de" }] }, "preferred": true }]
}
```
`A123456780` is a pseudonymous KVNR with a correct check digit (`lcfhir/kvnr.py`). The profile
`lithium-companion-patient-de` is IPS Patient plus the German `identifier-kvid-10` (see above).

### Condition with SNOMED CT and ICD-10-GM (`Condition-anna-bipolar.json`)
```json
{
  "resourceType": "Condition", "id": "anna-bipolar",
  "meta": { "profile": ["https://lithium-companion.example/fhir/StructureDefinition/lithium-companion-condition-de"] },
  "clinicalStatus": { "coding": [{ "system": "http://terminology.hl7.org/CodeSystem/condition-clinical", "code": "remission" }] },
  "verificationStatus": { "coding": [{ "system": "http://terminology.hl7.org/CodeSystem/condition-ver-status", "code": "confirmed" }] },
  "code": { "coding": [
    { "system": "http://snomed.info/sct", "code": "371596008", "display": "Bipolar I disorder" },
    { "system": "http://fhir.de/CodeSystem/bfarm/icd-10-gm", "version": "2026", "code": "F31.7",
      "display": "Bipolare affektive Störung, gegenwärtig remittiert" } ] },
  "subject": { "reference": "Patient/anna" }
}
```

### Lithium level that knows whether it is a trough (`Observation-anna-lithium-trough.json`, shortened)
```json
{
  "resourceType": "Observation", "id": "anna-lithium-7", "status": "final",
  "category": [{ "coding": [{ "system": "http://terminology.hl7.org/CodeSystem/observation-category", "code": "laboratory" }] }],
  "code": { "coding": [{ "system": "http://loinc.org", "code": "14334-7", "display": "Lithium [Moles/volume] in Serum or Plasma" }] },
  "subject": { "reference": "Patient/anna" },
  "effectiveDateTime": "2026-11-20T08:05:00+01:00",
  "valueQuantity": { "value": 0.72, "unit": "mmol/L", "system": "http://unitsofmeasure.org", "code": "mmol/L" },
  "interpretation": [{ "coding": [{ "system": "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation", "code": "N" }] }],
  "component": [
    { "code": { "coding": [{ "system": "http://loinc.org", "code": "29637-6", "display": "Time last dose of Dose" }] },
      "valueDateTime": "2026-11-19T20:00:00+01:00" },
    { "code": { "coding": [{ "system": "https://lithium-companion.example/fhir/CodeSystem/lithium-companion", "code": "hours-since-last-dose" }] },
      "valueQuantity": { "value": 12.1, "unit": "h", "system": "http://unitsofmeasure.org", "code": "h" } },
    { "code": { "coding": [{ "system": "https://lithium-companion.example/fhir/CodeSystem/lithium-companion", "code": "trough-status" }] },
      "valueCodeableConcept": { "coding": [{ "system": "https://lithium-companion.example/fhir/CodeSystem/lithium-companion", "code": "valid-trough" }] } }
  ]
}
```

### Interaction alert at the point of prescribing (`DetectedIssue-peter-ramipril.json`)
```json
{
  "resourceType": "DetectedIssue", "id": "peter-ddi-ramipril", "status": "preliminary",
  "code": { "coding": [{ "system": "http://terminology.hl7.org/CodeSystem/v3-ActCode", "code": "DRG", "display": "Drug Interaction Alert" }] },
  "severity": "high", "patient": { "reference": "Patient/peter" },
  "implicated": [{ "reference": "MedicationStatement/peter-lithium" }, { "reference": "MedicationRequest/peter-ramipril" }],
  "detail": "Ramipril (ATC C09AA05, class C09A ACE inhibitors) reduces renal lithium clearance. ..."
}
```

## The Lithium Passport (IPS document)

`Patient/{id}/$summary` (server) and `LC.ips.build()` (app) produce the same document:

| IPS section | LOINC | Content |
|---|---|---|
| Problems (required) | 11450-4 | Bipolar I disorder — or `emptyReason = withheld` if the patient withholds the diagnosis |
| Allergies (required) | 48765-2 | No known allergy (SNOMED 716186003) |
| Medication summary (required) | 10160-0 | Lithium MedicationStatement |
| Alerts | 104605-1 | Flag "Takes lithium: avoid NSAIDs, ACE inhibitors, ARBs and thiazides unless a lithium level is arranged…" |
| Results | 30954-2 | Latest lithium (with trough timing), eGFR, creatinine, sodium, TSH, calcium |
| Vital signs | 8716-3 | Weight |
| Plan of care | 18776-5 | Monitoring CarePlan |

The **diagnosis-withheld** variant removes the Condition entry, every `reasonReference`/`addresses` that points
to it and every narrative mention; a test proves no trace remains (`IPS-anna-diagnosis-withheld.json`).

## RESTful interactions

| Interaction | Example |
|---|---|
| read / search | `GET /fhir/Observation?patient=anna&code=http://loinc.org|14334-7` |
| create / update | `PUT /fhir/Observation/anna-lithium-8` (lab feed) |
| transaction | `POST /fhir` with a `Bundle` of type `transaction` (all-or-nothing) |
| operation | `GET /fhir/Patient/anna/$summary?withhold-diagnosis=true` |
| capabilities | `GET /fhir/metadata` |

Every read writes an `AuditEvent` with the requesting agent; validation rejects unknown codes with `422` and an
`OperationOutcome`.
