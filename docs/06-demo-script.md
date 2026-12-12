# 6. Five-minute live demo script

**Setup (before the talk):** `python server/fhir_server.py` → open <http://localhost:8080>, press **Reset**,
switch on **Code lens** if the audience is technical. Keep a terminal ready for the lab feed (optional).

| Time | Click | Say |
|---|---|---|
| 0:00 | Overview | "Lithium works in a window of 0.6 to 0.8. Heat, diarrhoea or ibuprofen can push it to toxic within days. In a UK audit only 30 % of patients got the monitoring they should. The knowledge exists — coordination does not." |
| 0:30 | **▶ Start the 5-minute story** → Step 1 | "Anna, 34. Everything green: her last level was a valid 12-hour trough — the Trough Clock knows, because every level carries the time of the last dose, LOINC 29637-6." |
| 1:00 | Step 2 | "Her daily check-in: three taps. Each answer is a coded Observation — watch the FHIR wire on the right." Click one entry to show the JSON and the code table. |
| 1:30 | Step 3 | "A heatwave is forecast. Preventive amber: drink more." |
| 2:00 | Step 4 → Point of care | "She sprains her ankle; the walk-in doctor proposes ibuprofen. Lithium is in her IPS, so a DetectedIssue fires — and the Lithium Twin predicts 0.72 → 0.89 mmol/L in a week." |
| 2:30 | Step 5 | "Paracetamol instead — the DetectedIssue is closed with a coded mitigation." |
| 3:00 | Step 6 → Patient app | "Diarrhoea, then tremor. No single clinician saw heat, diarrhoea and tremor together. The engine did: RED, stored as a RiskAssessment, and Ben is notified because Anna consented." Open "Why?". |
| 3:30 | Step 7 → Clinic | "Urgent level: 1.1 mmol/L, a valid trough. Anna is now top of Dr. Weber's risk-sorted list." (Optional: `python tools/lab_feed.py --value 1.1` with auto-sync on.) |
| 4:00 | Step 8 | "Dr. Weber tries 600 mg in the twin, prescribes it — a new MedicationRequest — and the CarePlan schedules a re-check in 7 days." |
| 4:30 | Step 9 → Point of care, Pharmacist / Emergency | "The pharmacy sees lithium and what to avoid, but not the diagnosis. Every look is an AuditEvent Anna can see. The same IPS works in an emergency department abroad — even as an offline QR code." |
| 4:50 | Interop Lab → IPS | "Under the hood: FHIR R4 with German base profiles, an IPS document, LOINC, SNOMED CT, UCUM, ICD-10-GM and ATC — all 80 codes checked on the HL7 terminology server (German ICD-10-GM and ATC on tx.fhir.de)." |

**Backup if something fails:** every step also works by clicking manually; the app needs no internet
(the weather card falls back to "simulate heatwave").
