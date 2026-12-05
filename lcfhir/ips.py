"""International Patient Summary (IPS) builder: the "Lithium Passport".

Builds a FHIR R4 document Bundle that follows the HL7 IPS structure (Composition
LOINC 60591-5 with the required Problems, Allergies and Medication sections plus
Alerts, Results, Vital signs and Plan of care). The same algorithm runs in the
browser (app/js/core/ips.js) and in the demo server (Patient/$summary).

withhold_diagnosis=True removes every trace of the psychiatric diagnosis: the
Problems section uses emptyReason "withheld", the Condition is not included and
references to it (MedicationStatement.reasonReference, CarePlan.addresses) are
stripped. This implements the patient's Consent for pharmacies.
"""
import copy
import html
import uuid

from .terminology import BASE, LOINC, SYSTEMS, cc, coding, loinc

IPS = "http://hl7.org/fhir/uv/ips/StructureDefinition/"
NS = uuid.UUID("6f1b8f3e-7c55-4d55-9a65-1c3a2b8d0e10")

RESULT_CODES = [LOINC[k][0] for k in ("lithium", "egfr", "creatinine_mass", "sodium", "calcium", "tsh")]


def _code_of(res):
    for c in (res.get("code") or {}).get("coding", []):
        return c.get("system"), c.get("code")
    return None, None


def _subject_is(res, pid):
    target = "Patient/" + pid
    for key in ("subject", "patient"):
        if (res.get(key) or {}).get("reference") == target:
            return True
    return False


def _date_of(res):
    return res.get("effectiveDateTime") or res.get("issued") or ""


def _esc(text):
    return html.escape(str(text), quote=False)


def _table(rows, head):
    th = "".join("<th>%s</th>" % _esc(h) for h in head)
    body = "".join("<tr>%s</tr>" % "".join("<td>%s</td>" % _esc(c) for c in r) for r in rows)
    return "<table><thead><tr>%s</tr></thead><tbody>%s</tbody></table>" % (th, body)


def _div(inner):
    return {"status": "generated", "div": '<div xmlns="http://www.w3.org/1999/xhtml">%s</div>' % inner}


def _text(concept):
    if not concept:
        return ""
    if concept.get("text"):
        return concept["text"]
    for c in concept.get("coding", []):
        if c.get("display"):
            return c["display"]
    return ""


def _value(obs):
    q = obs.get("valueQuantity")
    if q:
        return "%s %s" % (q.get("value"), q.get("unit") or q.get("code"))
    for key in ("valueInteger", "valueBoolean", "valueString"):
        if key in obs:
            return str(obs[key])
    return ""


def _section(key, title, entries, rows, head, empty_reason=None, note=None):
    sec = {"title": title, "code": cc(loinc(key))}
    if entries:
        inner = _table(rows, head)
        if note:
            inner = "<p>%s</p>%s" % (_esc(note), inner)
        sec["text"] = _div(inner)
        sec["entry"] = [{"reference": "%s/%s" % (r["resourceType"], r["id"])} for r in entries]
    else:
        sec["text"] = _div("<p>%s</p>" % _esc(note or "No information available."))
        sec["emptyReason"] = cc(coding("empty_reason", *(empty_reason or ("unavailable", "Unavailable"))))
    return sec


def build(resources, pid, timestamp, withhold_diagnosis=False):
    by_ref = {"%s/%s" % (r["resourceType"], r["id"]): r for r in resources}
    patient = by_ref["Patient/" + pid]
    mine = [r for r in resources if _subject_is(r, pid)]

    def of(rtype):
        return [copy.deepcopy(r) for r in mine if r["resourceType"] == rtype]

    conditions = [c for c in of("Condition")
                  if not any(x.get("code") == "resolved" for x in c["clinicalStatus"]["coding"])]
    meds = [m for m in of("MedicationStatement") if m.get("status") == "active"]
    allergies = of("AllergyIntolerance")
    flags = [f for f in of("Flag") if f.get("status") == "active"]
    careplans = [c for c in of("CarePlan") if c.get("status") == "active"]

    latest = {}
    for obs in of("Observation"):
        system, code = _code_of(obs)
        if system == SYSTEMS["loinc"] and code in RESULT_CODES:
            if code not in latest or _date_of(obs) > _date_of(latest[code]):
                latest[code] = obs
    results = [latest[c] for c in RESULT_CODES if c in latest]
    for obs in results:
        for key in ("basedOn", "derivedFrom", "hasMember"):
            obs.pop(key, None)
    weights = sorted([o for o in of("Observation") if _code_of(o) == (SYSTEMS["loinc"], "29463-7")],
                     key=_date_of)
    vitals = weights[-1:]

    if withhold_diagnosis:
        conditions = []
        for m in meds:
            m.pop("reasonReference", None)
            m.pop("reasonCode", None)
        for c in careplans:
            c.pop("addresses", None)

    sections = [
        _section("sec_problems", "Problems", conditions,
                 [(_text(c["code"]), _text(c.get("clinicalStatus"))) for c in conditions],
                 ("Problem", "Status"),
                 empty_reason=("withheld", "Information Withheld") if withhold_diagnosis else None,
                 note="Withheld at the patient's request (Consent)." if withhold_diagnosis else None),
        _section("sec_allergies", "Allergies and Intolerances", allergies,
                 [(_text(a["code"]),) for a in allergies], ("Allergy or intolerance",)),
        _section("sec_meds", "Medication Summary", meds,
                 [(_text(m["medicationCodeableConcept"]), m["dosage"][0].get("text", "")) for m in meds],
                 ("Medication", "Dosage")),
        _section("sec_alerts", "Alerts", flags, [(_text(f["code"]),) for f in flags], ("Alert",)),
        _section("sec_results", "Results", results,
                 [(_text(o["code"]), _value(o), _date_of(o)[:10]) for o in results],
                 ("Test", "Result", "Date")),
        _section("sec_vitals", "Vital Signs", vitals,
                 [(_text(o["code"]), _value(o), _date_of(o)[:10]) for o in vitals],
                 ("Vital sign", "Value", "Date")),
        _section("sec_plan", "Plan of Care", careplans,
                 [(a["detail"]["code"]["coding"][0]["display"], a["detail"]["scheduledPeriod"]["start"])
                  for c in careplans for a in c.get("activity", [])],
                 ("Planned test", "Due")),
    ]

    content = [patient] + conditions + allergies + meds + flags + results + vitals + careplans
    # include supporting resources that the content refers to (Goal, Practitioner, Organization, Device)
    device = by_ref.get("Device/lithium-companion-app")
    extra = [device] if device else []
    seen = {"%s/%s" % (r["resourceType"], r["id"]) for r in content + extra}
    queue = list(content)
    while queue:
        res = queue.pop()
        for target in _references(res):
            if target not in seen and target in by_ref and target.split("/")[0] in (
                    "Goal", "Practitioner", "Organization", "Device"):
                seen.add(target)
                found = copy.deepcopy(by_ref[target])
                extra.append(found)
                queue.append(found)

    variant = "withheld" if withhold_diagnosis else "full"
    comp_id = str(uuid.uuid5(NS, "composition/%s/%s/%s" % (pid, variant, timestamp)))
    bundle_id = str(uuid.uuid5(NS, "bundle/%s/%s/%s" % (pid, variant, timestamp)))
    name = patient["name"][0]
    composition = {
        "resourceType": "Composition",
        "id": comp_id,
        "meta": {"profile": [IPS + "Composition-uv-ips"]},
        "text": _div("<p>International Patient Summary (Lithium Passport) for %s %s</p>" % (
            _esc(" ".join(name.get("given", []))), _esc(name.get("family", "")))),
        "status": "final",
        "type": cc(loinc("ips_doc")),
        "subject": {"reference": "Patient/" + pid},
        "date": timestamp,
        "author": [{"reference": "Device/lithium-companion-app"}],
        "title": "International Patient Summary - Lithium Passport",
        "confidentiality": "N" if withhold_diagnosis else "R",
        "section": sections,
    }
    entries = [composition] + content + extra
    return {
        "resourceType": "Bundle",
        "id": bundle_id,
        "meta": {"profile": [IPS + "Bundle-uv-ips"]},
        "identifier": {"system": "urn:ietf:rfc:3986", "value": "urn:uuid:" + bundle_id},
        "type": "document",
        "timestamp": timestamp,
        "entry": [{"fullUrl": "%s/%s/%s" % (BASE, r["resourceType"], r["id"]), "resource": r}
                  for r in entries],
    }


def _references(node):
    out = []
    if isinstance(node, dict):
        ref = node.get("reference")
        if isinstance(ref, str) and "/" in ref and not ref.startswith(("http", "urn:", "#")):
            out.append(ref)
        for value in node.values():
            out.extend(_references(value))
    elif isinstance(node, list):
        for value in node:
            out.extend(_references(value))
    return out


references = _references
