#!/usr/bin/env python3
"""Simulate the laboratory: post a coded lithium result to a FHIR server.

  python tools/lab_feed.py --value 0.72                  # Anna, valid trough
  python tools/lab_feed.py --value 1.1 --patient anna    # the "risky week" result
  python tools/lab_feed.py --server http://hapi.example/fhir --value 0.7
  python tools/lab_feed.py --value 0.72 --token demo-lab-system   # server started with --auth

The script reads the patient's last MedicationAdministration from the server,
stamps the time of last dose (LOINC 29637-6) and the derived hours and trough
status on the Observation, then PUTs it together with a Provenance (lab as
author). The web app shows the result after "Pull from server" or with
auto-sync switched on.
"""
import argparse
import datetime as dt
import json
import os
import sys
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from lcfhir import model  # noqa: E402

HEADERS = {"Accept": "application/fhir+json", "Content-Type": "application/fhir+json",
           "X-Requesting-Agent": "MVZ Labor Potsdam (lab feed script)"}


def call(method, url, body=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def last_dose(server, pid):
    bundle = call("GET", "%s/MedicationAdministration?patient=%s" % (server, pid))
    times = sorted(e["resource"]["effectiveDateTime"] for e in bundle.get("entry", [])
                   if "effectiveDateTime" in e["resource"])
    return times[-1] if times else None


def goal_range(server, pid):
    try:
        goal = call("GET", "%s/Goal/%s-goal" % (server, pid))
        rng = goal["target"][0]["detailRange"]
        return rng["low"]["value"], rng["high"]["value"]
    except (urllib.error.HTTPError, KeyError, IndexError):
        return 0.6, 0.8


def main():
    p = argparse.ArgumentParser(description="Post a simulated lithium lab result")
    p.add_argument("--server", default="http://localhost:8080/fhir")
    p.add_argument("--patient", default="anna")
    p.add_argument("--value", type=float, required=True, help="serum lithium in mmol/L")
    p.add_argument("--sampled", help="sample time (ISO 8601 with offset); default: 12 h 05 min after the "
                                     "last dose (a correctly timed trough)")
    p.add_argument("--now", action="store_true", help="use the current time as sample time")
    p.add_argument("--token", help="bearer token, needed when the server runs with --auth "
                                   "(demo lab token: demo-lab-system)")
    args = p.parse_args()
    if args.token:
        HEADERS["Authorization"] = "Bearer " + args.token

    server = args.server.rstrip("/")
    dose = last_dose(server, args.patient)
    if args.sampled:
        sampled = args.sampled
    elif args.now or not dose:
        sampled = dt.datetime.now().astimezone().replace(microsecond=0).isoformat()
    else:
        planned = dt.datetime.fromisoformat(dose) + dt.timedelta(hours=12, minutes=5)
        current = dt.datetime.now().astimezone().replace(microsecond=0)
        sampled = (planned if planned <= current else current).isoformat()
    target = goal_range(server, args.patient)
    stamp = dt.datetime.now().strftime("%Y%m%d%H%M%S")
    obs = model.lab_obs(args.patient, "lithium", args.value, sampled, 0, target=target, last_dose=dose)
    obs["id"] = "%s-lithium-lab-%s" % (args.patient, stamp)
    issued = dt.datetime.now().astimezone().replace(microsecond=0).isoformat()
    obs["issued"] = issued
    prov = model.provenance(args.patient, 0, [obs], issued, model.ref("Organization", "labor-potsdam"))
    prov["id"] = "%s-prov-lab-%s" % (args.patient, stamp)
    try:
        call("PUT", "%s/Observation/%s" % (server, obs["id"]), obs)
        call("PUT", "%s/Provenance/%s" % (server, prov["id"]), prov)
    except urllib.error.HTTPError as err:
        print("Server rejected the result:", err.code, err.read().decode("utf-8")[:400])
        return 1
    except urllib.error.URLError as err:
        print("Cannot reach %s (%s). Is the server running?" % (server, err.reason))
        return 1
    status = obs["component"][-1]["valueCodeableConcept"]["coding"][0]["code"]
    hours = next((c["valueQuantity"]["value"] for c in obs["component"] if "valueQuantity" in c), None)
    print("Posted Observation/%s: lithium %.2f mmol/L, %s (%s h after last dose %s)" % (
        obs["id"], args.value, status, hours, dose))
    return 0


if __name__ == "__main__":
    sys.exit(main())
