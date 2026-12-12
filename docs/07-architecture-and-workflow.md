# 7. Architecture and development workflow

## Architecture

```
                 lcfhir/  (Python, single source of truth: terminology, model, IPS, quality)
                    │
        tools/generate_fhir.py ──► fhir/examples, fhir/ips, fhir/terminology, fhir/seed   (committed, validated)
                    │          └─► app/js/seed-data.js  (same data + code tables for the browser)
                    │
   ┌────────────────┴───────────────────┐
   │                                    │
server/fhir_server.py                app/  (static web app, no build step, no dependencies)
 FHIR R4 REST: read, search,          ├─ js/core/   util · fhir store · rules · twin · consent · IPS · quality · QR
 create/update/delete, transaction,   ├─ js/ui/     charts · app (5 views + guided story)
 Patient/$summary, AuditEvent,        └─ tests.html + tests/core.test.js
 code validation, serves app/
   ▲                                    │  optional sync (PUT / transaction / search _lastUpdated)
   └──── tools/lab_feed.py ─────────────┘
         (simulated laboratory posts Observation + Provenance)
```

* **No build step and no third-party runtime code** — the app is plain HTML/CSS/JavaScript; the server and tools
  use only the Python standard library. Nothing to install except Python 3.10+.
* The app keeps its own in-browser FHIR store (localStorage) so it works without a server; with the server it
  can upload a transaction, pull new lab results and auto-sync.
* Demo dates are **rebased to today** (`demoToday` → today) everywhere except `birthDate`, so the story is always
  "current". Committed example files keep fixed dates (2026-12-07) so they are reproducible.

## Quality gates (GitHub Actions)

| Workflow | Runs | Checks |
|---|---|---|
| `ci.yml` | every push and pull request | Python unit tests (core + server), `generate_fhir.py --check` (committed FHIR is up to date), `validate_fhir.py` (structure, codes, IPS rules), JavaScript tests in Node |
| `fhir-validator.yml` | push to `main` touching `fhir/`, weekly, manual | official **HL7 FHIR Validator** against FHIR 4.0.1, HL7 IPS 2.0.1 and de.basisprofil.r4 1.6.0 (pinned), with the project CodeSystem/ValueSets and German profiles (`fhir/profiles`) loaded; plus a negative test that broken German resources in `tests/fhir-negative` are rejected; reports uploaded as artifacts |
| `terminology.yml` | weekly, manual | `check_terminology.py` against tx.fhir.org; report uploaded as artifact |
| `pages.yml` | push to `main` | publishes `app/` (and `fhir/` for browsing) to GitHub Pages |

## Git workflow

1. Create a branch per change: `feature/trough-clock`, `fix/consent-scope`, `docs/demo-script`.
2. Change `lcfhir/` (data, codes) or `app/` (UI) — never edit generated files by hand.
3. `python tools/generate_fhir.py` → `python tools/validate_fhir.py` → `python -m unittest discover -s tests -v`
   → open `app/tests.html` (or `node tests/js/run-node.js`).
4. Commit with a clear message (`feat: …`, `fix: …`, `docs: …`), push, open a pull request using the template.
5. CI must be green; one review; squash-merge into `main`; Pages deploys automatically.

Suggested history for the team repository:

| Commit | Content |
|---|---|
| `feat: terminology tables verified on tx.fhir.org` | `lcfhir/terminology.py`, `docs/terminology-check.md` |
| `feat: FHIR model, IPS builder and generator` | `lcfhir/`, `tools/generate_fhir.py`, `fhir/` |
| `feat: FHIR R4 demo server with $summary and audit` | `server/`, `tests/test_server.py` |
| `feat: web app core (rules, twin, consent, QR)` | `app/js/core/`, `app/tests/` |
| `feat: patient app, clinic, point of care, interop lab` | `app/js/ui/`, `app/index.html`, `app/styles.css` |
| `ci: tests, HL7 validator, terminology check, pages` | `.github/` |
| `docs: use case, data model, ethics, demo script` | `docs/`, `README.md` |
