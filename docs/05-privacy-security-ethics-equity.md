# 5. Data protection, security, ethics and equity

## Data protection (GDPR / DSGVO)

| Topic | How the prototype handles it |
|---|---|
| Legal basis | Psychiatric data are special-category data (Art. 9). Sharing beyond the treating psychiatrist uses **explicit consent** (Art. 9(2)(a)), stored as a FHIR `Consent` with policy `OPTIN`. |
| Deny by default | `Consent.provision.type = deny`; each sharing choice is one `permit` provision with an `id`, actor (role `IRCP`), purpose and allowed resource classes/codes. |
| Granular choices | GP labs, GP mood diary, pharmacy, pharmacy diagnosis, emergency access, emergency diagnosis, trusted-person alerts — each a toggle in the app, each change a new Consent version. |
| Data minimisation | Pharmacy sees lithium, levels and drugs to avoid — not the diagnosis (unless allowed). The trusted person sees only red-day `RiskAssessment`s. The QR passport contains only what an emergency team needs; diagnosis and emergency contact (Ben) are separate Consent provisions (`emergency-diagnosis`, `emergency-contact`), and the passport shows Anna exactly what a scan reveals. |
| Diagnosis withholding | IPS variant with `emptyReason = withheld`; a test proves no trace of the diagnosis remains anywhere in the document. |
| Transparency | Every access writes an `AuditEvent`; Anna sees "who looked at my data". `Provenance` shows where lab values came from. |
| Data portability (Art. 20) | "Export all my data" downloads a FHIR transaction `Bundle`. |
| Weather data | Only the city's coordinates (Potsdam) are sent to Open-Meteo — never the user's location or identity. |
| Demo data | All persons are fictitious; KVNRs are pseudonymous with valid check digits. |

## Security (what a production system would add)

* SMART on FHIR v2 with the scopes shown in the role lens (`patient/Observation.rs?code=…`), OAuth 2 / OpenID
  Connect, short-lived tokens; in Germany integration via the **TI** (ePA, KIM, E-Rezept).
* TLS everywhere, encryption at rest, audit log retention, break-glass for emergencies (purpose `ETREAT`, always
  audited and shown to the patient).
* Medical Device Regulation: rules that recommend actions would make the software a medical device
  (MDR class IIa likely) — needs clinical validation, risk management (ISO 14971) and IEC 62304.
* The prototype server is for local demos only and binds to `127.0.0.1` by default.

### What the prototype server already enforces (`--auth`)

* **Authentication:** every `/fhir` request except `/fhir/metadata` needs `Authorization: Bearer <token>`;
  missing or unknown tokens get `401` with a `WWW-Authenticate: Bearer` header.
* **Role-based access with SMART on FHIR v2 scopes** ([server/auth.py](../server/auth.py)):
  * *patient* (`patient/*.rs`, `patient/Observation.cu`, …) — only Anna's own compartment. Searches are filtered,
    reads and writes of another patient's data get `403`, and an update is checked against the stored version,
    so the subject cannot be rewritten to take over someone else's record.
  * *clinician* (`user/*.cruds`) — full access for the treating psychiatrist.
  * *pharmacist* — medicines, allergies and lab values, **no `Condition` scope**: diagnosis searches get `403`
    and `$summary` is always produced with the diagnosis withheld (data minimisation enforced by the server,
    not only by the app).
  * *lab system* (`system/Observation.cu`, `system/Provenance.c`, …) — writes results, cannot browse records.
* **Accountability:** the `AuditEvent` agent is now the authenticated user (`Practitioner/dr-weber`,
  `Organization/apotheke-am-markt`, …) instead of a self-reported header, and denied attempts are recorded too
  (`outcome = 4`), so Anna's "who looked at my data" also shows who *tried*.
* **Known gaps:** tokens are fixed demo values (no OAuth 2 flow, no expiry, no refresh), there is no TLS, and
  scopes are not yet derived from Anna's `Consent` at request time. A production system would issue
  short-lived tokens from a SMART authorization server whose scopes follow the Consent.

## Ethics

* **Autonomy:** the patient decides what is shared; an *advance agreement made while well* can allow reminders
  during early mania signs for a limited time (Ulysses-style), reviewed every 6 months.
* **No surveillance:** the trusted person only receives red alerts, never the diary.
* **Explainability:** every alert shows its evidence; the Lithium Twin shows its assumptions and sources.
* **No autonomous dosing:** the app never tells a patient to change the dose; dose changes are clinician
  `MedicationRequest`s.
* **Alert fatigue:** one aggregated traffic light per day instead of many pop-ups; info-level items stay quiet.

## Equity and accessibility

* German and English UI; plain-language actions (no lab jargon in the patient view).
* Runs entirely in the browser (internet only for the optional weather forecast and live code check), no account needed for the demo, low data use, no third-party trackers or
  fonts.
* QR passport works with any phone camera and without internet — useful for people without smartphone data plans; its text is German + English so it also works abroad
  or when travelling.
* Accessibility: semantic HTML, keyboard navigation, visible focus, ARIA labels on charts and toggles, colour is
  never the only signal (level words "All good / Take care / Act now").
* Risk of bias: thresholds are population values; personal `Goal` ranges (e.g. older adults 0.4–0.7) and
  clinician review are built in.
