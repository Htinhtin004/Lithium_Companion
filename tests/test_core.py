import copy
import datetime as dt
import json
import os
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from lcfhir import conformance, ips, kvnr, model, quality, terminology, validate  # noqa: E402

TS = "2026-12-07T09:00:00+01:00"


class KvnrTest(unittest.TestCase):
    def test_known_valid_number(self):
        self.assertTrue(kvnr.is_valid("A123456780"))

    def test_wrong_check_digit_rejected(self):
        self.assertFalse(kvnr.is_valid("A123456781"))
        self.assertFalse(kvnr.is_valid("a123456780"))
        self.assertFalse(kvnr.is_valid(""))

    def test_all_demo_patients_valid(self):
        for res in model.seed_resources():
            if res["resourceType"] == "Patient":
                self.assertTrue(kvnr.is_valid(res["identifier"][0]["value"]), res["id"])


class TroughTest(unittest.TestCase):
    def test_valid_window(self):
        self.assertEqual(model.trough_status("2026-12-06T20:00:00+01:00", "2026-12-07T08:05:00+01:00"),
                         (12.1, "valid-trough"))

    def test_edges_inclusive(self):
        self.assertEqual(model.trough_status("2026-12-06T20:00:00+01:00", "2026-12-07T06:00:00+01:00")[1],
                         "valid-trough")
        self.assertEqual(model.trough_status("2026-12-06T20:00:00+01:00", "2026-12-07T10:00:00+01:00")[1],
                         "valid-trough")

    def test_outside_and_unknown(self):
        self.assertEqual(model.trough_status("2026-12-06T20:00:00+01:00", "2026-12-07T12:30:00+01:00"),
                         (16.5, "outside-window"))
        self.assertEqual(model.trough_status(None, "2026-12-07T08:00:00+01:00"), (None, "timing-unknown"))

    def test_across_dst_change(self):
        # summer time ends on 25 Oct 2026: 20:00 CEST -> 08:00 CET is 13 hours
        self.assertEqual(model.trough_status("2026-10-24T20:00:00+02:00", "2026-10-25T08:00:00+01:00"),
                         (13.0, "valid-trough"))
        self.assertEqual(model.berlin_offset(dt.date(2026, 10, 24)), "+02:00")
        self.assertEqual(model.berlin_offset(dt.date(2026, 10, 25)), "+01:00")
        self.assertEqual(model.berlin_offset(dt.date(2026, 3, 29)), "+02:00")


class DataTest(unittest.TestCase):
    def setUp(self):
        self.seed = model.seed_resources()

    def test_seed_has_no_issues(self):
        issues = []
        for res in self.seed:
            validate.check_resource(res, issues)
        self.assertEqual(issues, [])

    def test_seed_references_resolve(self):
        bundle = {"resourceType": "Bundle", "type": "collection",
                  "entry": [{"fullUrl": "urn:x:%d" % i, "resource": r} for i, r in enumerate(self.seed)]}
        self.assertEqual(validate.check_bundle(bundle), [])

    def test_unique_ids(self):
        keys = [(r["resourceType"], r["id"]) for r in self.seed]
        self.assertEqual(len(keys), len(set(keys)))

    def test_story_examples_valid(self):
        for name, res in model.story_examples().items():
            self.assertEqual(validate.check_resource(res), [], name)

    def test_conformance_resources_valid(self):
        for res in ([conformance.code_system(), conformance.capability_statement()] + conformance.value_sets()
                    + conformance.structure_definitions()):
            self.assertEqual(validate.check_resource(res), [], res["id"])

    def test_validator_catches_wrong_code_and_display(self):
        obs = copy.deepcopy(next(r for r in self.seed if r["id"] == "anna-lithium-7"))
        obs["code"]["coding"][0]["display"] = "Lithium level"
        obs["valueQuantity"]["unit"] = "mmol per litre"
        obs["component"][-1]["valueCodeableConcept"]["coding"][0]["code"] = "outside-window"
        issues = " | ".join(validate.check_resource(obs))
        self.assertIn("display", issues)
        self.assertIn("UCUM", issues)
        self.assertIn("trough-status", issues)

    def test_rebase_shifts_dates_but_not_birthdate(self):
        pat = next(r for r in self.seed if r["id"] == "anna")
        obs = next(r for r in self.seed if r["id"] == "anna-lithium-7")
        self.assertEqual(model.rebase(pat, 30)["birthDate"], pat["birthDate"])
        shifted = model.rebase(obs, 30)
        self.assertEqual(shifted["effectiveDateTime"], "2026-12-20T08:05:00+01:00")
        self.assertEqual(model.rebase({"onsetDateTime": "2018-05"}, 30)["onsetDateTime"], "2018-05")


class IpsTest(unittest.TestCase):
    def setUp(self):
        self.seed = model.seed_resources()

    def test_full_ips_structure(self):
        bundle = ips.build(self.seed, "anna", TS)
        self.assertEqual(validate.check_bundle(bundle), [])
        comp = bundle["entry"][0]["resource"]
        codes = [s["code"]["coding"][0]["code"] for s in comp["section"]]
        self.assertEqual(codes, ["11450-4", "48765-2", "10160-0", "104605-1", "30954-2", "8716-3", "18776-5"])
        types = [e["resource"]["resourceType"] for e in bundle["entry"]]
        self.assertIn("Condition", types)

    def test_results_section_takes_latest(self):
        bundle = ips.build(self.seed, "anna", TS)
        ids = {e["resource"]["id"] for e in bundle["entry"]}
        self.assertIn("anna-lithium-7", ids)
        self.assertNotIn("anna-lithium-6", ids)

    def test_withheld_leaves_no_trace(self):
        bundle = ips.build(self.seed, "anna", TS, withhold_diagnosis=True)
        self.assertEqual(validate.check_bundle(bundle), [])
        self.assertEqual(validate.check_no_diagnosis(bundle), [])
        problems = bundle["entry"][0]["resource"]["section"][0]
        self.assertEqual(problems["emptyReason"]["coding"][0]["code"], "withheld")

    def test_builder_does_not_mutate_store(self):
        before = json.dumps(self.seed, sort_keys=True)
        ips.build(self.seed, "anna", TS, withhold_diagnosis=True)
        self.assertEqual(before, json.dumps(self.seed, sort_keys=True))

    def test_deterministic(self):
        self.assertEqual(ips.build(self.seed, "peter", TS), ips.build(self.seed, "peter", TS))


class QualityTest(unittest.TestCase):
    def test_measure_scores(self):
        seed = model.seed_resources()
        report = quality.measure_report(seed, model.DEMO_TODAY, TS)
        scores = {g["id"]: g["measureScore"]["value"] for g in report["group"]}
        self.assertEqual(scores, {"lithium": 80.0, "renal": 80.0, "thyroid": 60.0})
        self.assertEqual(validate.check_resource(report), [])

    def test_high_risk(self):
        seed = model.seed_resources()
        self.assertTrue(quality.high_risk(seed, "peter", model.DEMO_TODAY))
        self.assertFalse(quality.high_risk(seed, "anna", model.DEMO_TODAY))


class TerminologyTest(unittest.TestCase):
    def test_quantity_rejects_unknown_unit(self):
        with self.assertRaises(ValueError):
            terminology.quantity(1, "mmol/l")

    def test_value_sets_are_small_and_known(self):
        known = terminology.known_codes()
        for vs in conformance.value_sets():
            inc = vs["compose"]["include"][0]
            self.assertLessEqual(len(inc["concept"]), 15)
            for c in inc["concept"]:
                self.assertIn((inc["system"], c["code"]), known)


class GermanBaseProfileTest(unittest.TestCase):
    """de.basisprofil.r4 1.6.0 rules the HL7 validator only applies when a resource claims the profile."""

    def setUp(self):
        self.seed = model.seed_resources()

    def _codings(self, system):
        out = []

        def walk(n):
            if isinstance(n, dict):
                if n.get("system") == system:
                    out.append(n)
                for v in n.values():
                    walk(v)
            elif isinstance(n, list):
                for v in n:
                    walk(v)
        walk(self.seed)
        return out

    def test_bfarm_atc_and_icd10gm_carry_version(self):
        for key in ("atc_de", "icd10gm"):
            codings = self._codings(terminology.SYSTEMS[key])
            self.assertTrue(codings, key)
            for c in codings:
                self.assertTrue(c.get("version"), "%s %s without version" % (key, c["code"]))

    def test_patient_and_condition_claim_german_profiles(self):
        for res in self.seed:
            if res["resourceType"] == "Patient":
                self.assertEqual(res["meta"]["profile"], [terminology.PROFILES["patient"]])
            if res["resourceType"] == "Condition":
                self.assertEqual(res["meta"]["profile"], [terminology.PROFILES["condition"]])

    def test_weight_uses_german_vital_sign_profile_with_snomed(self):
        weights = [r for r in self.seed if r["resourceType"] == "Observation"
                   and r["code"]["coding"][0]["code"] == terminology.LOINC["weight"][0]]
        self.assertTrue(weights)
        for w in weights:
            self.assertEqual(w["meta"]["profile"], [terminology.PROFILES["weight"]])
            self.assertIn(terminology.sct("body_weight"), w["code"]["coding"])

    def test_validator_catches_missing_version(self):
        cond = copy.deepcopy(next(r for r in self.seed if r["resourceType"] == "Condition"))
        del cond["code"]["coding"][1]["version"]
        self.assertIn("without version", " | ".join(validate.check_resource(cond)))


if __name__ == "__main__":
    unittest.main()
