# 3. Risk-day rules, trough logic and the Lithium Twin

> **Status: draft design proposals for a teaching prototype.** Thresholds follow common guideline values
> (e.g. NICE CG185 / BNF lithium monitoring, S3 guideline bipolar disorder) but must be confirmed by the
> clinical team before any real use. The app never tells a patient to change the dose on their own.

Implementation: `app/js/core/rules.js` (browser) — every alert lists the FHIR resources it is based on
(`evidence`), so the "Why?" button can show the data behind each decision.

## Trough timing

| Constant | Value | Where |
|---|---|---|
| Valid trough window | **10–14 h** after the last dose (ideal 12 h) | `lcfhir/terminology.py` `TROUGH_WINDOW_H` |
| Default maintenance target | 0.6–0.8 mmol/L (personal `Goal` overrides, e.g. 0.4–0.7 for Peter, 71) | `TARGET_DEFAULT`, `Goal` |
| Toxic level | ≥ 1.5 mmol/L | `TOXIC_LEVEL` |

Status of each lithium Observation: `valid-trough` (10–14 h), `outside-window`, or `timing-unknown`
(no LOINC 29637-6 component).

## Rules R1–R12

| Rule | Trigger (from FHIR data) | Level | Action shown |
|---|---|---|---|
| R1 | latest lithium ≥ 1.5 mmol/L | red | Contact clinic / emergency now; no further dose until advised |
| R2 | latest lithium above personal target | amber | Clinician review within days; check fluids and new drugs |
| R3 | latest lithium below target | amber | Check adherence and sample timing before any dose change |
| R4 | latest lithium not a valid trough | info | Interpret with caution; repeat 10–14 h after evening dose |
| R5 | ≥ 2 toxicity signs (tremor, diarrhoea, vomiting, ataxia, dysarthria, drowsiness, confusion) today/yesterday, or any severe sign (confusion, ataxia, dysarthria) | red | Urgent care today; urgent level + urea and electrolytes; crisis plan |
| R6 | one toxicity sign or a dehydration sign (diarrhoea, vomiting, fever, thirst, polyuria) | amber | Fluids; contact clinic if > 1 day; extra level may be needed |
| R7 | forecast maximum temperature ≥ 30 °C (Open-Meteo or simulated) | amber | 2.5–3 L fluids, avoid sauna / exercise in heat |
| R8 | active drug of an interacting ATC class (M01A, C09A–D, C03A) or an open `DetectedIssue` | amber | Level within about a week or an alternative |
| R9 | eGFR < 60, or falling over the last three values by ≥ 5 | amber | Monitor every 3 months; nephrology if < 45 |
| R10 | TSH > 4.2 mIU/L or calcium > 2.6 mmol/L | amber | Clinician review |
| R11 | `CarePlan` activity due or overdue (aggregated) | info, amber if > 14 days | Book blood test 12 h after evening dose |
| R12 | PHQ-9 ≥ 10 in last 14 days, or < 5 h sleep on 3 nights | amber | Contact care team, use early-warning plan |

The day level is the highest level of any alert. A **red** day is stored as a `RiskAssessment` (code
`risk-day`, `basis` = evidence) and, if the patient consented (`trusted-alerts` provision), shared with the
trusted person.

## Monitoring standards (MeasureReport)

| Standard | Window | Audit baseline |
|---|---|---|
| Lithium level | 6 months (3 months if high risk: age ≥ 65, eGFR < 60, or an interacting drug) | 30 % |
| eGFR | 6 months | 55 % |
| TSH | 6 months | 50 % |

## Lithium Twin (what-if model)

`app/js/core/twin.js` — one-compartment model with first-order absorption, once-daily prolonged-release dosing.

| Parameter | Value | Note |
|---|---|---|
| Dose conversion | mg Li₂CO₃ × 2 / 73.89 = mmol Li | two lithium ions per formula unit |
| Absorption rate ka | 0.5 h⁻¹ | prolonged-release tablet |
| Volume of distribution | 0.7 L/kg | literature range 0.6–0.9 |
| Clearance | calibrated by bisection so that the steady-state 12-h trough equals the last **valid** trough; otherwise 0.22 × eGFR × 0.06 L/h | lithium clearance ≈ 20–25 % of GFR |
| Scenario factors (clearance ×) | thiazide 0.70 · ACE inhibitor 0.75 · ARB 0.80 · NSAID 0.80 · diarrhoea/vomiting 0.80 · heatwave 0.90 | from published ranges of level increase; combined multiplicatively |
| Re-check | 5 × half-life (rounded up to days), clamped to 5–7 days | steady state |

Example (Anna, 800 mg, last valid trough 0.72 mmol/L): ibuprofen → day 7 ≈ 0.89 mmol/L; 600 mg → ≈ 0.54 mmol/L.
These numbers are covered by automated tests. The model is **illustrative**, for shared decision-making and
teaching — each forecast is stored as `RiskAssessment` with status `preliminary` and the note "Not a dosing
instruction".
