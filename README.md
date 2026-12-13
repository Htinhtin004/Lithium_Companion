# Lithium Companion

**The safety layer around lithium therapy** — a FHIR R4 / HL7 IPS prototype for people with bipolar disorder,
their psychiatrist, GP and pharmacy.

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)
[![HL7 FHIR Validator](../../actions/workflows/fhir-validator.yml/badge.svg)](../../actions/workflows/fhir-validator.yml)

> Course project – *FHIR, IPS and Terminologies for an Innovative Health Application* (HPI, Digital Health).
> Teaching prototype with fictitious data. Not a medical device; thresholds need clinical sign-off.

## Why

Lithium protects against relapse and suicide, but only inside a narrow window (0.6–0.8 mmol/L; toxic from about
1.5). Heat, diarrhoea, ibuprofen, ramipril or slowly failing kidneys can tip a stable patient into toxicity within
days. In a UK audit only **30 %** of patients met lithium-level monitoring standards (kidney 55 %, thyroid 50 %).
Four parties share the responsibility and nobody sees the whole picture — and a level without the time of the
last dose cannot even be interpreted.

## What it does

| Feature | For whom | FHIR |
|---|---|---|
| **Trough Clock** – every lithium level carries the time of the last dose and is marked valid 12-hour trough or not | patient, lab, psychiatrist | Observation + component LOINC 29637-6, ServiceRequest |
| **Risk-day engine** – heat, symptoms, new drugs, kidney/thyroid trends → one explainable traffic light | patient, trusted person | Observation, RiskAssessment |
| **Lithium Twin** – pharmacokinetic what-if calibrated on the patient's own trough ("ibuprofen?", "600 mg?") | psychiatrist, GP | RiskAssessment, MedicationRequest |
| **Interaction check at the point of prescribing / OTC sale** | GP, pharmacist | DetectedIssue with mitigation |
| **Lithium Passport** – IPS document + bilingual offline QR, readable "what a paramedic sees" card, stale-level warning; diagnosis and emergency contact can be withheld | emergency teams, abroad | Bundle (document), Composition, IPS profiles |
| **Consent role lens** – what each role may see, as SMART scopes; "who looked at my data" | patient, all roles | Consent, AuditEvent, Provenance |
| **Clinic quality** – live monitoring standards vs audit baseline | clinic | MeasureReport, CarePlan |
| **Interop Lab** – every resource with codes, IPS checks, live tx.fhir.org check, sync with a FHIR server | developers, examiners | all |

Plus a guided **5-minute story** ("Anna's risky week"), German/English UI and a **Code lens** that shows every
code in place.

## Standards

FHIR R4 4.0.1 · de.basisprofil.r4 (KVNR, ICD-10-GM, BfArM ATC) · HL7 IPS (basis of the EU Patient Summary) ·
SNOMED CT · LOINC · UCUM (German lab units) · WHO ATC · SMART on FHIR scopes · GDPR Art. 9 consent.
All 80 standard codes are verified on the HL7 terminology server (German ICD-10-GM and BfArM ATC on tx.fhir.de) — see [docs/terminology-check.md](docs/terminology-check.md).

## Quick start

Requirements: **Python 3.10+** (standard library only). Node.js is optional (JS tests in the terminal).

```bash
python server/fhir_server.py          # FHIR server + web app on http://localhost:8080
```

Open <http://localhost:8080>, press **▶ Start the 5-minute story**.
The app also works without the server: open `app/index.html` directly in a browser.

Simulate the laboratory posting a result (in a second terminal, with *Interop Lab → FHIR server → Auto-sync* on):

```bash
python tools/lab_feed.py --value 1.1
```

Try the FHIR API:

```bash
curl http://localhost:8080/fhir/metadata
curl "http://localhost:8080/fhir/Observation?patient=anna&code=http://loinc.org|14334-7"
curl "http://localhost:8080/fhir/Patient/anna/\$summary?withhold-diagnosis=true"
```

### Role-based access (optional)

Start the server with `--auth` and every `/fhir` request except `/fhir/metadata` needs a bearer token.
Each demo token stands for one role with SMART on FHIR v2 scopes ([server/auth.py](server/auth.py)):

| Token | Role | Scopes | What it shows |
|---|---|---|---|
| `demo-patient-anna` | patient | `patient/*.rs`, `patient/Observation.cu`, … | Anna sees and logs only her own data, incl. "who looked" |
| `demo-clinician-weber` | clinician | `user/*.cruds` | full access for the treating psychiatrist |
| `demo-pharmacist` | pharmacist | `user/MedicationStatement.rs`, `user/Observation.rs`, … (no `Condition`) | medicines and levels, never the diagnosis; `$summary` is always withheld |
| `demo-lab-system` | lab system | `system/Observation.cu`, `system/Provenance.c`, … | posts results, cannot browse records |

```bash
python server/fhir_server.py --auth
curl -H "Authorization: Bearer demo-pharmacist" "http://localhost:8080/fhir/Condition?patient=anna"   # 403
curl -H "Authorization: Bearer demo-pharmacist" "http://localhost:8080/fhir/Patient/anna/\$summary"   # no diagnosis
python tools/lab_feed.py --value 1.1 --token demo-lab-system
```

No token or an unknown one gives `401`; a valid token without the right scope, or data of another patient,
gives `403`, and the denied attempt is written as an `AuditEvent` (outcome `4`). The web app talks to the
server without a token, so run the live demo without `--auth`.

## Tests and validation

```bash
python -m unittest discover -s tests -v     # Python: model, IPS, consent, KVNR, server
python tools/generate_fhir.py --check       # committed FHIR files match the source
python tools/validate_fhir.py               # structure, codes, IPS rules of every resource
python tools/check_terminology.py           # every code against tx.fhir.org / tx.fhir.de (needs internet)
node tests/js/run-node.js                   # JavaScript core tests (or open app/tests.html)
```

GitHub Actions run all of this on every push, plus the official **HL7 FHIR Validator** (IPS + German base
profiles) and a weekly terminology check — see [docs/07-architecture-and-workflow.md](docs/07-architecture-and-workflow.md).

## Repository map

```
app/            web app (no build step): index.html, styles.css, js/core, js/ui, tests.html
server/         FHIR R4 demo server (Python standard library)
lcfhir/         single source of truth: terminology, resources, IPS, quality measure
tools/          generate_fhir · validate_fhir · check_terminology · lab_feed
fhir/           generated, validated artefacts: examples, story, IPS documents, terminology, German profiles, seed transaction
docs/           use case, data model, rules, terminology, ethics, demo script, architecture
tests/          Python tests, Node runner for the JavaScript tests, fhir-negative (must fail validation)
.github/        CI, HL7 validator, terminology check, GitHub Pages, templates
```

## Documentation

1. [Use case and Design Thinking](docs/01-use-case-and-design-thinking.md)
2. [FHIR data model with JSON examples](docs/02-fhir-data-model.md)
3. [Rules, trough logic and Lithium Twin](docs/03-rules-and-thresholds.md)
4. [Terminologies and ValueSets](docs/04-terminology.md) · [check results](docs/terminology-check.md)
5. [Data protection, security, ethics, equity](docs/05-privacy-security-ethics-equity.md)
6. [Five-minute demo script](docs/06-demo-script.md)
7. [Architecture and workflow](docs/07-architecture-and-workflow.md)
8. [Individual contribution template](docs/08-individual-contribution-template.md)

## Limitations (honest list)

* Thresholds and Twin parameters are literature-based design proposals, not clinically validated.
* The demo server's authentication (`--auth`) uses fixed demo tokens, not a real OAuth 2 / SMART authorization
  server, and runs without TLS; it is meant for `localhost` only.
* Real integration would use SMART on FHIR, the German TI (ePA, E-Rezept, KIM) and an MDR conformity assessment.

## License

Code: MIT (see [LICENSE](LICENSE)). Terminology content belongs to its owners (LOINC – Regenstrief,
SNOMED CT – SNOMED International, ICD-10-GM/ATC-DE – BfArM, UCUM – Regenstrief).
