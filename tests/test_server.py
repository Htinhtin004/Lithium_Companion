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
from server import fhir_server  # noqa: E402


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd, cls.store = fhir_server.make_server("127.0.0.1", 0, rebase=False)
        cls.port = cls.httpd.server_address[1]
        cls.base = "http://127.0.0.1:%d/fhir" % cls.port
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def call(self, method, path, body=None, agent=None):
        headers = {"Accept": "application/fhir+json", "Content-Type": "application/fhir+json"}
        if agent:
            headers["X-Requesting-Agent"] = agent
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            with err:
                return err.code, json.loads(err.read().decode("utf-8"))

    def test_metadata(self):
        status, body = self.call("GET", "/metadata")
        self.assertEqual(status, 200)
        self.assertEqual(body["fhirVersion"], "4.0.1")

    def test_read_and_audit(self):
        status, body = self.call("GET", "/Patient/anna", agent="Dr. Julia Weber")
        self.assertEqual(status, 200)
        self.assertEqual(body["identifier"][0]["value"], "A123456780")
        status, audits = self.call("GET", "/AuditEvent?entity=Patient/anna")
        self.assertEqual(status, 200)
        whos = [e["resource"]["agent"][0]["who"]["display"] for e in audits["entry"]]
        self.assertIn("Dr. Julia Weber", whos)

    def test_search_by_code(self):
        status, body = self.call("GET", "/Observation?patient=anna&code=http://loinc.org|14334-7")
        self.assertEqual(status, 200)
        ids = {e["resource"]["id"] for e in body["entry"]}
        self.assertTrue({"anna-lithium-%d" % i for i in range(1, 8)} <= ids)

    def test_unknown_search_param_rejected(self):
        status, body = self.call("GET", "/Observation?flavour=sweet")
        self.assertEqual(status, 400)
        self.assertEqual(body["resourceType"], "OperationOutcome")

    def test_not_found(self):
        status, _ = self.call("GET", "/Patient/nobody")
        self.assertEqual(status, 404)

    def test_put_and_version(self):
        obs = model.survey_obs("anna", "anna-test-tremor", {"coding": [model.sct("tremor")]}, "2026-12-07",
                               valueBoolean=True)
        status, saved = self.call("PUT", "/Observation/anna-test-tremor", obs)
        self.assertEqual(status, 201)
        status, saved = self.call("PUT", "/Observation/anna-test-tremor", obs)
        self.assertEqual(status, 200)
        self.assertEqual(saved["meta"]["versionId"], "2")

    def test_bad_code_rejected(self):
        obs = model.survey_obs("anna", "anna-bad", {"coding": [{"system": "http://snomed.info/sct",
                                                                "code": "999999999"}]}, "2026-12-07",
                               valueBoolean=True)
        status, body = self.call("PUT", "/Observation/anna-bad", obs)
        self.assertEqual(status, 422)
        self.assertIn("unknown code", body["issue"][0]["diagnostics"])

    def test_transaction_all_or_nothing(self):
        good = model.survey_obs("jonas", "jonas-tx-1", {"coding": [model.sct("fever")]}, "2026-12-07",
                                valueBoolean=True)
        bad = dict(good, id="jonas-tx-2", code={"coding": [{"system": "http://loinc.org", "code": "0000-0"}]})
        tx = {"resourceType": "Bundle", "type": "transaction",
              "entry": [{"resource": good, "request": {"method": "PUT", "url": "Observation/jonas-tx-1"}},
                        {"resource": bad, "request": {"method": "PUT", "url": "Observation/jonas-tx-2"}}]}
        status, _ = self.call("POST", "", tx)
        self.assertEqual(status, 400)
        self.assertEqual(self.call("GET", "/Observation/jonas-tx-1")[0], 404)
        tx["entry"] = tx["entry"][:1]
        status, body = self.call("POST", "", tx)
        self.assertEqual(status, 200)
        self.assertEqual(body["type"], "transaction-response")

    def test_summary_full_and_withheld(self):
        status, full = self.call("GET", "/Patient/anna/$summary")
        self.assertEqual(status, 200)
        self.assertEqual(validate.check_bundle(full), [])
        status, hidden = self.call("GET", "/Patient/anna/$summary?withhold-diagnosis=true")
        self.assertEqual(status, 200)
        self.assertEqual(validate.check_no_diagnosis(hidden), [])

    def test_static_app_served(self):
        with urllib.request.urlopen("http://127.0.0.1:%d/index.html" % self.port, timeout=10) as resp:
            self.assertEqual(resp.status, 200)
            self.assertIn(b"Lithium Companion", resp.read())

    def test_lab_feed_script(self):
        script = os.path.join(ROOT, "tools", "lab_feed.py")
        out = subprocess.run([sys.executable, script, "--server", self.base, "--patient", "anna", "--value", "0.74",
                              "--sampled", "2026-12-07T08:06:00+01:00"],
                             capture_output=True, text=True, timeout=60)
        self.assertEqual(out.returncode, 0, out.stdout + out.stderr)
        self.assertIn("valid-trough", out.stdout)
        status, body = self.call("GET", "/Observation?patient=anna&code=14334-7")
        self.assertTrue(any(e["resource"]["id"].startswith("anna-lithium-lab-") for e in body["entry"]))


if __name__ == "__main__":
    unittest.main()
