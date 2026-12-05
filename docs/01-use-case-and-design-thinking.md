# 1. Use case and Design Thinking

## The problem in one paragraph

Lithium is the most effective long-term treatment for bipolar disorder and the only mood stabiliser with
a consistent anti-suicidal effect. It is also a drug with a narrow therapeutic window: maintenance levels of
about **0.6–0.8 mmol/L** (12-hour trough), toxicity from about **1.5 mmol/L**, and many ordinary events push the
level up within days — a heatwave, diarrhoea, an over-the-counter **ibuprofen**, a new **ACE inhibitor**,
**sartan** or **thiazide**, slowly falling kidney function. A UK primary-care audit found that only **30 %** of
patients met lithium-level monitoring standards, **55 %** kidney and **50 %** thyroid monitoring standards.
The clinical knowledge is not missing. **Coordination is**: four parties (patient, psychiatrist, GP, pharmacy)
each see a piece, nobody sees the whole picture, and a lithium value without the time of the last dose cannot be
interpreted.

## Who it is for (personas)

| Persona | Need | What Lithium Companion gives them |
|---|---|---|
| **Anna, 34**, bipolar I, lithium 800 mg for four years, works full time | Stay well without thinking about lithium all day; know when something is risky | 20-second check-in, risk-day banner with plain actions, Trough Clock, blood-test coach, Lithium Passport, control over sharing |
| **Dr. Julia Weber**, psychiatrist (PIA Potsdam) | See who needs attention first; interpret levels correctly | Risk-sorted list with evidence, valid/invalid trough marking, Lithium Twin what-if, one-click dose change + re-check |
| **Dr. Thomas Koch**, GP | Knows Anna takes lithium, but prescribes for other problems | Interaction check at the point of prescribing (DetectedIssue) with alternatives and expected level change |
| **Pharmacist** (Apotheke am Markt) | Sells ibuprofen over the counter | Counter check against the Lithium Passport, without seeing the diagnosis unless Anna allows it |
| **Emergency doctor abroad** | Unknown patient, possible toxicity | IPS document readable anywhere + offline QR summary with first-line actions |
| **Ben**, trusted person | Wants to help without surveillance | Only red-day alerts, only if Anna consents |

## Design Thinking process

| Phase | What we did | Result |
|---|---|---|
| **Empathise** | Personas and journey of a "risky week" (heat → diarrhoea → ibuprofen → tremor); review of the audit data and guideline monitoring intervals | Pain points: levels without dose time, OTC interactions, nobody connects small signals, stigma of the diagnosis |
| **Define** | *How might we* make every lithium level interpretable and make risky combinations visible to whoever is acting at that moment — without exposing the psychiatric diagnosis? | Four design principles: (1) every value carries its context, (2) the right person at the right moment, (3) patient controls sharing, (4) explain every alert |
| **Ideate** | Trough Clock, risk-day engine, Lithium Twin, Lithium Passport (IPS) with role lens, MeasureReport for the clinic | Ranked by impact × feasibility with FHIR R4 |
| **Prototype** | Working web app + FHIR R4 server + generated, validated FHIR examples | This repository |
| **Test** | Guided 5-minute story, automated tests (Python + JavaScript), terminology checks on tx.fhir.org, IPS validation in CI | See `docs/06-demo-script.md` and the GitHub Actions |

## What is new (unique value)

1. **Trough Clock** – the time of the last dose (LOINC 29637-6) travels with the lab order and the result, so
   every level is automatically marked as valid 12-hour trough or not.
2. **Lithium Twin** – a small, explainable pharmacokinetic model calibrated on the patient's own last valid
   trough answers "what happens with ibuprofen / 600 mg / a heatwave?" and is stored as a FHIR `RiskAssessment`.
3. **Risk-day engine** – combines weather, symptoms, drugs, kidney and thyroid trends into one traffic light,
   each alert listing the FHIR resources behind it (explainable, auditable).
4. **One IPS, every prescriber** – the Lithium Passport is a standard HL7 IPS document; a `Consent`-driven role
   lens shows exactly what the GP, pharmacy, emergency team or trusted person may see.
5. **Quality you can measure** – a live `MeasureReport` compares the clinic against the 30/55/50 % baseline.

## Benefit and outcome measures (proposed evaluation)

| Outcome | Measure | Source in FHIR |
|---|---|---|
| Interpretable levels | % lithium Observations with `valid-trough` component | Observation.component |
| Monitoring adherence | % patients meeting lithium / eGFR / TSH standards | MeasureReport |
| Interaction prevention | % DetectedIssues resolved with a mitigation before dispensing | DetectedIssue.mitigation |
| Early detection | Days from first red risk day to lithium level | RiskAssessment → Observation |
| Trust and acceptance | SUS score, % patients who keep sharing with GP/pharmacy | Consent versions |
