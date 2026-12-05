# Contributing

1. **One source of truth.** Codes live in `lcfhir/terminology.py`, resources in `lcfhir/model.py`.
   Never edit `fhir/**` or `app/js/seed-data.js` by hand — run `python tools/generate_fhir.py`.
2. **New code?** Add it to the table with the exact display, run `python tools/check_terminology.py`
   and commit the updated `docs/terminology-check.md`. Prefer standard codes; use the local CodeSystem
   only when no standard concept fits, and document why.
3. **Before a pull request:**
   ```bash
   python tools/generate_fhir.py
   python tools/validate_fhir.py
   python -m unittest discover -s tests -v
   node tests/js/run-node.js        # or open app/tests.html
   ```
4. **UI text** is bilingual: every string goes through `L('English', 'Deutsch')`. All dynamic text is
   escaped with `U.esc`.
5. **No real patient data**, ever. Demo persons are fictitious; KVNRs are generated with `lcfhir/kvnr.py`.
6. Branch names `feature/…`, `fix/…`, `docs/…`; commit messages `feat: …`, `fix: …`, `docs: …`, `ci: …`.
