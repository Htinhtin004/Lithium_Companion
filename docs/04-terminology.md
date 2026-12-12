# 4. Terminologies and ValueSets

Principle: **a standard code wherever one exists; a small local CodeSystem only where none fits.**
One Python module (`lcfhir/terminology.py`) holds every code; the web app gets the same tables through the
generated `app/js/seed-data.js`, so the app and the FHIR examples can never disagree.

## Which terminology for what

| Terminology | Answers the question | Used for |
|---|---|---|
| **LOINC** | *What was measured or documented?* | lab tests, vital signs, PHQ-9, sleep, time of last dose, IPS document and section codes, Consent category |
| **UCUM** (German lab practice) | *In which unit?* | `mmol/L` (lithium, sodium, calcium — German labs report SI units), `umol/L` and `mg/dL` (creatinine, both used in Germany), `mL/min/{1.73_m2}`, `m[IU]/L`, `ng/dL`, `h`, `kg`, `cm`, `Cel`, `mg`, `{score}`, `%` |
| **SNOMED CT** | *Which clinical finding, disorder, product, procedure?* | bipolar I disorder, toxicity and dehydration symptoms, lithium product, lithium therapy, monitoring, medication review, no known allergy, oral route |
| **ICD-10-GM** (BfArM, version 2026) | *Which German billing diagnosis?* | `F31.7` alongside SNOMED CT in `Condition.code` |
| **ATC** (WHO and BfArM) | *Which drug / drug class?* | lithium `N05AN01`; interaction classes NSAIDs `M01A`, ACE inhibitors `C09A`/`C09B`, ARBs `C09C`/`C09D`, thiazides `C03A` |
| **HL7 terminology** | *FHIR-internal states and roles* | observation category, interpretation (`N`, `H`, `L`, `HH`), condition status, v3 ActCode `DRG`/`OPTIN`, ActReason `TREAT`/`ETREAT`, ParticipationType `IRCP`, risk-probability, list-empty-reason `withheld`, audit-event-type, measure-population |
| **Local CodeSystem** `https://lithium-companion.example/fhir/CodeSystem/lithium-companion` | concepts no standard covers | trough status, hours since last dose, mood self-rating, risk day, Lithium Twin, heat day, monitoring standard |

## ValueSets (all in `fhir/terminology/`)

| ValueSet | System | Codes |
|---|---|---|
| `lithium-monitoring-labs` | LOINC | 14334-7, 74806-1, 2160-0, 14682-9, 98979-8, 2951-2, 2823-3, 2000-8, 3016-3, 3024-7 |
| `lithium-toxicity-symptoms` | SNOMED CT | 26079004 Tremor, 62315008 Diarrhea, 422400008 Vomiting, 20262006 Ataxia, 8011004 Dysarthria, 271782001 Drowsy, 286933003 Confusional state |
| `lithium-dehydration-risk-findings` | SNOMED CT | 62315008, 422400008, 386661006 Fever, 249477003 Increased thirst, 28442001 Polyuria, 34095006 Dehydration |
| `lithium-interacting-drug-classes` | WHO ATC | M01A, C09A, C09B, C09C, C09D, C03A |
| `lithium-trough-status` | local | valid-trough, outside-window, timing-unknown |
| `lithium-companion-units` | UCUM | the 13 units above |

## Verification

* **Every** standard code (80 of them: LOINC, SNOMED CT, ICD-10-GM, WHO ATC, BfArM ATC, UCUM) was checked with
  `$validate-code` on the HL7 terminology server (German ICD-10-GM and BfArM ATC, with version, on tx.fhir.de) — result and server displays in
  [`terminology-check.md`](terminology-check.md). Re-run any time:
  `python tools/check_terminology.py --markdown docs/terminology-check.md`.
* The Interop Lab in the app can run the same check live from the browser.
* Automated tests make sure every code used in any resource is in these tables, every quantity carries a UCUM
  code from the project list, and every ValueSet only contains known codes.
* Codes that were considered and **rejected** because the terminology server did not confirm them are not used
  (for example SNOMED CT `405565004` and `699201000`).

## Licensing note

LOINC (Regenstrief, free licence), SNOMED CT (Germany is a SNOMED International member; national licence via
BfArM), ICD-10-GM and ATC-DE (BfArM), UCUM (Regenstrief, free). This teaching prototype only uses codes and
displays; a product would need to respect each licence.
