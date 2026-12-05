#!/usr/bin/env python3
"""Offline project checks for every JSON file under fhir/ (run in CI).

Exit code 0 when no issues are found, 1 otherwise.
"""
import glob
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from lcfhir import validate  # noqa: E402


def main():
    files = sorted(glob.glob(os.path.join(ROOT, "fhir", "**", "*.json"), recursive=True))
    total = 0
    for path in files:
        rel = os.path.relpath(path, ROOT).replace(os.sep, "/")
        with open(path, encoding="utf-8") as fh:
            res = json.load(fh)
        if res.get("resourceType") == "Bundle":
            issues = validate.check_bundle(res)
            if "diagnosis-withheld" in rel:
                leaks = validate.check_no_diagnosis(res)
                issues += ["diagnosis leaks into withheld passport: %s" % m for m in leaks]
        else:
            issues = validate.check_resource(res)
        total += len(issues)
        print("%-62s %s" % (rel, "ok" if not issues else "%d issue(s)" % len(issues)))
        for issue in issues:
            print("    - " + issue)
    print("\n%d files checked, %d issue(s)." % (len(files), total))
    return 1 if total else 0


if __name__ == "__main__":
    sys.exit(main())
