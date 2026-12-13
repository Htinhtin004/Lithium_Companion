"""Role-based access with SMART scopes (server started with require_auth=True)."""
import json
import os
import subprocess
import sys
import threading
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from lcfhir import model, validate  # noqa: E402
from server import auth, fhir_server  # noqa: E402

PATIENT, CLINICIAN, PHARMACIST, LAB = ("demo-patient-anna", "demo-clinician-weber", "demo-pharmacist",
                                       "demo-lab-system")


class ScopeTest(unittest.TestCase):
    def test_v2_and_v1_syntax(self):
        self.assertEqual(auth.Scope("patient/Observation.rs").perms, "rs")
        self.assertEqual(auth.Scope("user/*.read").perms, "rs")
        self.assertEqual(auth.Scope("user/*.write").perms, "cud")
        self.assertEqual(auth.Scope("system/*.*").perms, "cruds")

    def test_invalid_scopes_rejected(self):
        for bad in ("Observation.read", "patient/Observation", "doctor/*.rs", "user/*.rx", "patient/obs.rs"):
            with self.assertRaises(ValueError, msg=bad):
                auth.Scope(bad)

    def test_covers(self):
        scope = auth.Scope("user/Observation.rs")
        self.assertTrue(scope.covers("read", "Observation"))
        self.assertTrue(scope.covers("search", "Observation"))
        self.assertFalse(scope.covers("update", "Observation"))
        self.assertFalse(scope.covers("read", "Condition"))

    def test_bearer_parsing(self):
        self.assertEqual(auth.authenticate("Bearer " + CLINICIAN).role, "clinician")
        self.assertEqual(auth.authenticate("bearer  " + PATIENT).patient, "anna")
        for bad in (None, "", "Bearer", "Basic " + CLINICIAN, "Bearer nope"):
            self.assertIsNone(auth.authenticate(bad))

    def test_demo_users_parse(self):
        for token, info in auth.DEMO_USERS.items():
            self.assertTrue(auth.User(token, info).scopes)


class AuthServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd, cls.store = fhir_server.make_server("127.0.0.1", 0, rebase=False, require_auth=True)
        cls.port = cls.httpd.server_address[1]
        cls.base = "http://127.0.0.1:%d/fhir" % cls.port
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def call(self, method, path, token=None, body=None):
        headers = {"Accept": "application/fhir+json", "Content-Type": "application/fhir+json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8")), resp.headers
        except urllib.error.HTTPError as err:
            with err:
                return err.code, json.loads(err.read().decode("utf-8")), err.headers

    def ids(self, bundle):
        return {e["resource"]["id"] for e in bundle.get("entry", [])}

    # ---- authentication -------------------------------------------------------
    def test_metadata_is_public(self):
        self.assertEqual(self.call("GET", "/metadata")[0], 200)

    def test_missing_token_401(self):
        status, body, headers = self.call("GET", "/Patient/anna")
        self.assertEqual(status, 401)
        self.assertEqual(body["issue"][0]["code"], "login")
        self.assertIn("Bearer", headers["WWW-Authenticate"])

    def test_unknown_token_401(self):
        self.assertEqual(self.call("GET", "/Patient/anna", "stolen-token")[0], 401)

    def test_write_without_token_401(self):
        obs = model.survey_obs("anna", "anna-anon", {"coding": [model.sct("tremor")]}, "2026-12-07",
                               valueBoolean=True)
        self.assertEqual(self.call("PUT", "/Observation/anna-anon", body=obs)[0], 401)
        self.assertEqual(self.call("GET", "/Observation/anna-anon", CLINICIAN)[0], 404)

    # ---- patient: own compartment only ---------------------------------------------
    def test_patient_reads_own_record(self):
        self.assertEqual(self.call("GET", "/Patient/anna", PATIENT)[0], 200)
        self.assertEqual(self.call("GET", "/Observation/anna-lithium-1", PATIENT)[0], 200)

    def test_patient_cannot_read_other_patient(self):
        status, body, _ = self.call("GET", "/Patient/jonas", PATIENT)
        self.assertEqual(status, 403)
        self.assertEqual(body["issue"][0]["code"], "forbidden")
        self.assertEqual(self.call("GET", "/Observation/jonas-lithium-1", PATIENT)[0], 403)
        self.assertEqual(self.call("GET", "/Patient/jonas/$summary", PATIENT)[0], 403)

    def test_patient_search_only_returns_own_data(self):
        status, body, _ = self.call("GET", "/Observation?code=http://loinc.org|14334-7", PATIENT)
        self.assertEqual(status, 200)
        self.assertTrue(body["total"] > 0)
        self.assertTrue(all(i.startswith("anna-") for i in self.ids(body)))
        status, body, _ = self.call("GET", "/Observation?patient=jonas", PATIENT)
        self.assertEqual((status, body["total"]), (200, 0))

    def test_patient_provenance_resolved_through_target(self):
        self.assertEqual(self.call("GET", "/Provenance/anna-prov-1", PATIENT)[0], 200)
        self.assertEqual(self.call("GET", "/Provenance/jonas-prov-1", PATIENT)[0], 403)

    def test_patient_logs_symptom_but_not_for_others(self):
        own = model.survey_obs("anna", "anna-auth-tremor", {"coding": [model.sct("tremor")]}, "2026-12-07",
                               valueBoolean=True)
        self.assertEqual(self.call("PUT", "/Observation/anna-auth-tremor", PATIENT, own)[0], 201)
        other = model.survey_obs("jonas", "jonas-auth-tremor", {"coding": [model.sct("tremor")]}, "2026-12-07",
                                 valueBoolean=True)
        self.assertEqual(self.call("PUT", "/Observation/jonas-auth-tremor", PATIENT, other)[0], 403)

    def test_patient_cannot_hijack_other_patients_resource(self):
        hijack = model.survey_obs("anna", "jonas-lithium-1", {"coding": [model.sct("tremor")]}, "2026-12-07",
                                  valueBoolean=True)
        self.assertEqual(self.call("PUT", "/Observation/jonas-lithium-1", PATIENT, hijack)[0], 403)

    def test_patient_cannot_delete(self):
        self.assertEqual(self.call("DELETE", "/Observation/anna-lithium-2", PATIENT)[0], 403)
        self.assertEqual(self.call("GET", "/Observation/anna-lithium-2", PATIENT)[0], 200)

    def test_patient_sees_who_looked(self):
        self.call("GET", "/Patient/anna", CLINICIAN)
        status, body, _ = self.call("GET", "/AuditEvent?entity=Patient/anna", PATIENT)
        self.assertEqual(status, 200)
        whos = {e["resource"]["agent"][0]["who"].get("reference") for e in body["entry"]}
        self.assertIn("Practitioner/dr-weber", whos)
        status, body, _ = self.call("GET", "/AuditEvent?entity=Patient/jonas", PATIENT)
        self.assertEqual(body["total"], 0)

    # ---- clinician -------------------------------------------------------------
    def test_clinician_full_access(self):
        self.assertEqual(self.call("GET", "/Patient/jonas", CLINICIAN)[0], 200)
        status, body, _ = self.call("GET", "/Condition?patient=anna", CLINICIAN)
        self.assertEqual(status, 200)
        self.assertTrue(body["total"] > 0)
        status, full, _ = self.call("GET", "/Patient/anna/$summary", CLINICIAN)
        self.assertEqual(status, 200)
        self.assertEqual(validate.check_bundle(full), [])

    # ---- pharmacist: medicines yes, diagnosis no ---------------------------------------
    def test_pharmacist_reads_medication_and_labs(self):
        self.assertEqual(self.call("GET", "/MedicationStatement?patient=anna", PHARMACIST)[0], 200)
        self.assertEqual(self.call("GET", "/Observation/anna-lithium-1", PHARMACIST)[0], 200)

    def test_pharmacist_cannot_see_diagnosis(self):
        self.assertEqual(self.call("GET", "/Condition?patient=anna", PHARMACIST)[0], 403)

    def test_pharmacist_summary_withholds_diagnosis(self):
        status, bundle, _ = self.call("GET", "/Patient/anna/$summary", PHARMACIST)
        self.assertEqual(status, 200)
        self.assertEqual(validate.check_no_diagnosis(bundle), [])

    def test_pharmacist_cannot_change_lab_values(self):
        status, obs, _ = self.call("GET", "/Observation/anna-lithium-1", PHARMACIST)
        self.assertEqual(self.call("PUT", "/Observation/anna-lithium-1", PHARMACIST, obs)[0], 403)

    def test_denied_access_is_audited(self):
        self.call("GET", "/Condition?patient=anna", PHARMACIST)
        status, body, _ = self.call("GET", "/AuditEvent", CLINICIAN)
        denied = [e["resource"] for e in body["entry"] if e["resource"]["outcome"] == "4"]
        self.assertTrue(any(a["agent"][0]["who"]["reference"] == "Organization/apotheke-am-markt"
                            for a in denied))

    # ---- lab system --------------------------------------------------------------
    def test_lab_system_writes_but_cannot_browse(self):
        self.assertEqual(self.call("GET", "/Patient/anna", LAB)[0], 403)
        self.assertEqual(self.call("GET", "/Condition?patient=anna", LAB)[0], 403)

    def test_lab_feed_script_with_token(self):
        script = os.path.join(ROOT, "tools", "lab_feed.py")
        args = [sys.executable, script, "--server", self.base, "--patient", "anna", "--value", "0.71",
                "--sampled", "2026-12-07T08:06:00+01:00"]
        denied = subprocess.run(args, capture_output=True, text=True, timeout=60)
        self.assertNotEqual(denied.returncode, 0)
        out = subprocess.run(args + ["--token", LAB], capture_output=True, text=True, timeout=60)
        self.assertEqual(out.returncode, 0, out.stdout + out.stderr)

    def test_transaction_checks_every_entry(self):
        own = model.survey_obs("anna", "anna-tx-auth", {"coding": [model.sct("fever")]}, "2026-12-07",
                               valueBoolean=True)
        other = model.survey_obs("jonas", "jonas-tx-auth", {"coding": [model.sct("fever")]}, "2026-12-07",
                                 valueBoolean=True)
        tx = {"resourceType": "Bundle", "type": "transaction",
              "entry": [{"resource": own, "request": {"method": "PUT", "url": "Observation/anna-tx-auth"}},
                        {"resource": other, "request": {"method": "PUT", "url": "Observation/jonas-tx-auth"}}]}
        self.assertEqual(self.call("POST", "", PATIENT, tx)[0], 403)
        self.assertEqual(self.call("GET", "/Observation/anna-tx-auth", CLINICIAN)[0], 404)


if __name__ == "__main__":
    unittest.main()
