#!/usr/bin/env python3
"""Check every standard code of the project against a FHIR terminology server ($validate-code).

    python tools/check_terminology.py                         # HL7 public server tx.fhir.org
    python tools/check_terminology.py --markdown docs/terminology-check.md
    python tools/check_terminology.py --tx https://my-ontoserver/fhir

Only codes are sent (no patient data). Local codes of the project CodeSystem are skipped.
German BfArM code systems (ICD-10-GM, ATC) are checked, with their version, on the German terminology
server tx.fhir.de (option --tx-de), because tx.fhir.org does not serve them.
Exit code 1 if any code is reported NOT valid; systems the server does not know are listed as
"not checked" (for example the German BfArM ATC system on some servers) and do not fail the run.
"""
import argparse
import datetime
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from lcfhir import terminology as T  # noqa: E402

LABELS = {T.SYSTEMS["loinc"]: "LOINC", T.SYSTEMS["sct"]: "SNOMED CT", T.SYSTEMS["ucum"]: "UCUM",
          T.SYSTEMS["atc"]: "ATC (WHO)", T.SYSTEMS["atc_de"]: "ATC (BfArM)", T.SYSTEMS["icd10gm"]: "ICD-10-GM"}

UNKNOWN_SYSTEM = re.compile(r"(unknown code ?system|(code ?system|CodeSystem)\S*\s.{0,120}(could not be found|not found|unknown|not supported))", re.I)


def items():
    for code in sorted(c for s, c in T.known_codes() if s == T.SYSTEMS["loinc"]):
        yield T.SYSTEMS["loinc"], code
    for code in sorted(c for s, c in T.known_codes() if s == T.SYSTEMS["sct"]):
        yield T.SYSTEMS["sct"], code
    for code, _ in T.ICD10GM.values():
        yield T.SYSTEMS["icd10gm"], code
    for code in list(T.ATC) + list(T.ATC_CLASSES):
        yield T.SYSTEMS["atc"], code
    for code in T.ATC_DE:
        yield T.SYSTEMS["atc_de"], code
    for unit in T.UCUM:
        yield T.SYSTEMS["ucum"], unit


GERMAN = {T.SYSTEMS["icd10gm"]: T.ICD10GM_VERSION, T.SYSTEMS["atc_de"]: T.ATC_DE_VERSION}


def check(tx, system, code):
    params = {"url": system, "code": code}
    if system in GERMAN:
        params["version"] = GERMAN[system]
    query = urllib.parse.urlencode(params)
    req = urllib.request.Request(tx.rstrip("/") + "/CodeSystem/$validate-code?" + query,
                                 headers={"Accept": "application/fhir+json", "User-Agent": "lithium-companion-terminology-check"})
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            body = json.load(resp)
    except urllib.error.HTTPError as err:
        with err:
            try:
                body = json.load(err)
            except ValueError:
                return {"status": "not checked", "message": "HTTP %d" % err.code}
    except (urllib.error.URLError, TimeoutError, OSError) as err:
        return {"status": "not checked", "message": str(err)}
    if body.get("resourceType") == "OperationOutcome":
        msg = "; ".join(i.get("diagnostics") or (i.get("details") or {}).get("text", "") for i in body.get("issue", []))
        return {"status": "not checked", "message": msg[:160]}
    params = {p["name"]: p for p in body.get("parameter", [])}
    result = params.get("result", {}).get("valueBoolean")
    display = params.get("display", {}).get("valueString", "")
    message = params.get("message", {}).get("valueString", "")
    if result is True:
        expected = T.display_for(system, code)
        note = ""
        if expected and display and system != T.SYSTEMS["ucum"] and expected.lower() != display.lower():
            note = "server display: " + display
        return {"status": "valid", "display": display, "message": note}
    if result is False and UNKNOWN_SYSTEM.search(message):
        return {"status": "not checked", "message": message[:160]}
    return {"status": "NOT VALID", "display": display, "message": message[:200]}


def project_display(system, code):
    """Text the project uses for a code (UCUM: the unit's name; BfArM ATC: the display used in MedicationStatement)."""
    if system == T.SYSTEMS["ucum"]:
        return T.UCUM.get(code, "")
    if system == T.SYSTEMS["atc_de"]:
        return T.ATC_DE.get(code, "")
    return T.display_for(system, code) or ""


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--tx", default="https://tx.fhir.org/r4", help="terminology server base URL")
    ap.add_argument("--tx-de", default="https://tx.fhir.de/fhir",
                    help="server for the German BfArM code systems (ICD-10-GM, ATC)")
    ap.add_argument("--markdown", help="write the results as a Markdown table to this file")
    args = ap.parse_args()

    todo = list(dict.fromkeys(items()))
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(
            lambda sc: (sc[0], sc[1], check(args.tx_de if sc[0] in GERMAN else args.tx, *sc)), todo))

    counts = {}
    for system, code, r in results:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
        print("%-11s %-12s %-18s %s" % (r["status"], LABELS.get(system, system), code, r.get("message", "")))
    print("\n" + ", ".join("%s: %d" % kv for kv in sorted(counts.items())))

    if args.markdown:
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        lines = ["# Terminology check", "", "Generated by `tools/check_terminology.py` against `%s` (German BfArM ICD-10-GM and ATC: `%s`) on %s." % (args.tx, args.tx_de, stamp), "",
                 "*Project display* is the text the project uses; *Server display* is what the terminology server returned. "
                 "For UCUM the project column gives the unit's plain-language name (UCUM quantities carry the code itself). "
                 "*Note* is only filled when something needs attention (a different display, or a code that could not be checked).", "",
                 "| System | Code | Project display | Server display | Result | Note |", "|---|---|---|---|---|---|"]
        for system, code, r in results:
            cells = (LABELS.get(system, system), code, project_display(system, code), r.get("display", ""),
                     r["status"], r.get("message", "") or "—")
            lines.append("| %s | `%s` | %s | %s | %s | %s |" % tuple(str(c).replace("|", "/") for c in cells))
        lines += ["", "Summary: " + ", ".join("%s %d" % kv for kv in sorted(counts.items())), ""]
        os.makedirs(os.path.dirname(os.path.abspath(args.markdown)), exist_ok=True)
        with open(args.markdown, "w", encoding="utf-8") as fh:
            fh.write("\n".join(lines))
        print("written", args.markdown)
    return 1 if counts.get("NOT VALID") else 0


if __name__ == "__main__":
    sys.exit(main())
