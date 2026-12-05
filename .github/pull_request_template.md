## What changes

<!-- One or two sentences. Link the issue. -->

## Standards impact

- [ ] No change to FHIR resources or codes
- [ ] Changed `lcfhir/` and re-ran `python tools/generate_fhir.py`
- [ ] New codes checked with `python tools/check_terminology.py`

## Checks

- [ ] `python -m unittest discover -s tests -v`
- [ ] `python tools/validate_fhir.py`
- [ ] `app/tests.html` (or `node tests/js/run-node.js`) all green
- [ ] Tried the change in the app (and in German)
