#!/usr/bin/env python3
"""Lithium Companion demo FHIR R4 server (Python standard library only).

  python server/fhir_server.py [--port 8080] [--host 127.0.0.1] [--empty] [--auth]

Serves the web app at http://localhost:8080/ and a FHIR R4 REST API at /fhir:
  GET    /fhir/metadata                      CapabilityStatement
  GET    /fhir/{type}?patient=&code=&category=&_lastUpdated=gt...&_count=
  GET    /fhir/{type}/{id}
  POST   /fhir/{type}                        create (server assigns id)
  PUT    /fhir/{type}/{id}                   create or update (client id)
  DELETE /fhir/{type}/{id}
  POST   /fhir                               transaction or batch Bundle
  GET    /fhir/Patient/{id}/$summary         IPS document ("Lithium Passport")
         ?withhold-diagnosis=true            honours the patient's Consent

Every read of patient data writes an AuditEvent (who looked), using the
X-Requesting-Agent header as the agent display. Data is held in memory and is
pseudonymous demo data only. Not for production use.

With --auth every /fhir request except /fhir/metadata needs an
"Authorization: Bearer <token>" header. Each demo token stands for a role
(patient, clinician, pharmacist, lab system) with SMART on FHIR scopes; see
server/auth.py. Missing or unknown token: 401. Valid token, but no scope for
the interaction or the data belongs to another patient: 403, and the denied
attempt is recorded as an AuditEvent too.
"""
import argparse
import copy
import datetime as dt
import json
import os
import re
import sys
import threading
import uuid
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from lcfhir import conformance, ips, model, validate  # noqa: E402
from server import auth  # noqa: E402

FHIR_JSON = "application/fhir+json; charset=utf-8"
AUDIT_ACTIONS = {"create": "C", "read": "R", "update": "U", "delete": "D", "search": "E"}
APP_DIR = os.path.join(ROOT, "app")
ID_RE = re.compile(r"^[A-Za-z0-9\-\.]{1,64}$")
PATIENT_LINKS = ("subject", "patient")


def now():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def outcome(severity, code, text):
    return {"resourceType": "OperationOutcome",
            "issue": [{"severity": severity, "code": code, "diagnostics": text}]}


class Store:
    """Thread-safe in-memory resource store with versioning."""

    def __init__(self):
        self.lock = threading.Lock()
        self.data = {}

    def put(self, res, keep_meta=False):
        with self.lock:
            key = (res["resourceType"], res["id"])
            prev = self.data.get(key)
            version = int(prev["meta"]["versionId"]) + 1 if prev else 1
            res = copy.deepcopy(res)
            meta = res.setdefault("meta", {})
            if not keep_meta or "versionId" not in meta:
                meta["versionId"] = str(version)
                meta["lastUpdated"] = now()
            self.data[key] = res
            return res, prev is None

    def get(self, rtype, rid):
        with self.lock:
            res = self.data.get((rtype, rid))
            return copy.deepcopy(res) if res else None

    def delete(self, rtype, rid):
        with self.lock:
            return self.data.pop((rtype, rid), None) is not None

    def all(self, rtype=None):
        with self.lock:
            return [copy.deepcopy(r) for (t, _), r in self.data.items() if rtype in (None, t)]


def _patient_of(res):
    if res["resourceType"] == "Patient":
        return res["id"]
    for key in PATIENT_LINKS:
        ref = (res.get(key) or {}).get("reference", "")
        if ref.startswith("Patient/"):
            return ref.split("/", 1)[1]
    return None


def _matches(res, params):
    for name, values in params.items():
        value = values[0]
        if name in ("patient", "subject"):
            pid = value.split("/")[-1]
            if _patient_of(res) != pid:
                return False
        elif name in ("code", "category"):
            wanted = [v.split("|")[-1] for v in value.split(",")]
            nodes = [res.get("code")] if name == "code" else (res.get("category") or [])
            codes = {c.get("code") for n in nodes if n for c in n.get("coding", [])}
            if not codes.intersection(wanted):
                return False
        elif name == "entity":
            whats = {(e.get("what") or {}).get("reference") for e in res.get("entity", [])}
            if value not in whats:
                return False
        elif name == "_id":
            if res["id"] not in value.split(","):
                return False
        elif name == "_lastUpdated":
            match = re.match(r"^(gt|ge|lt|le|eq)?(.+)$", value)
            op, stamp = match.group(1) or "eq", match.group(2)
            updated = res.get("meta", {}).get("lastUpdated", "")
            ok = {"gt": updated > stamp, "ge": updated >= stamp, "lt": updated < stamp,
                  "le": updated <= stamp, "eq": updated.startswith(stamp)}[op]
            if not ok:
                return False
        elif name.startswith("_"):
            continue
        else:
            return None  # unsupported parameter
    return True


class FhirHandler(SimpleHTTPRequestHandler):
    server_version = "LithiumCompanionFHIR/2.0"
    store = None
    base_url = "http://localhost:8080/fhir"
    auth_required = False
    user = None

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=APP_DIR, **kwargs)

    # ---- plumbing -------------------------------------------------------
    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Accept, Authorization, X-Requesting-Agent")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Expose-Headers", "Location, ETag")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def send_json(self, status, body, headers=None):
        data = json.dumps(body, ensure_ascii=False, indent=1).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", FHIR_JSON)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > 5_000_000:
            raise ValueError("request body too large")
        raw = self.rfile.read(length) if length else b""
        body = json.loads(raw.decode("utf-8") or "null")
        if not isinstance(body, dict) or "resourceType" not in body:
            raise ValueError("body must be a FHIR resource (JSON object with resourceType)")
        return body

    def fhir_path(self):
        url = urlparse(self.path)
        if url.path != "/fhir" and not url.path.startswith("/fhir/"):
            return None, None
        parts = [p for p in url.path[len("/fhir"):].split("/") if p]
        return parts, parse_qs(url.query)

    def audit(self, action, what, result="0"):
        """Record an AuditEvent. result "0" = success, "4" = minor failure (access denied)."""
        if self.user:
            who = {"reference": self.user.reference, "display": self.user.display}
        else:
            who = {"display": (self.headers.get("X-Requesting-Agent") or "Unidentified client")[:120]}
        event = {
            "resourceType": "AuditEvent",
            "id": str(uuid.uuid4()),
            "type": {"system": "http://terminology.hl7.org/CodeSystem/audit-event-type", "code": "rest",
                     "display": "RESTful Operation"},
            "action": action,
            "recorded": now(),
            "outcome": result,
            "agent": [{"who": who, "requestor": True}],
            "source": {"observer": {"reference": "Device/lithium-companion-app"}},
            "entity": [{"what": {"reference": w}} for w in what[:20]],
        }
        self.store.put(event)

    # ---- access control (only active with --auth) ---------------------------
    def authenticate(self):
        """Look up the bearer token. Returns False after sending 401 if it is missing or unknown."""
        self.user = None
        if not self.auth_required:
            return True
        self.user = auth.authenticate(self.headers.get("Authorization"))
        if self.user is None:
            self.send_json(401, outcome("error", "login", "missing or invalid bearer token"),
                           {"WWW-Authenticate": 'Bearer realm="lithium-companion", error="invalid_token"'})
            return False
        return True

    def may(self, interaction, res):
        """True if the current user may do `interaction` on `res` (always True without --auth)."""
        if self.user is None:
            return True
        return auth.allowed(self.user, interaction, res, _patient_of, self.store.get)[0]

    def permit(self, interaction, res):
        """Like may(), but sends 403 and audits the denied attempt when access is refused."""
        if self.user is None:
            return True
        ok, reason = auth.allowed(self.user, interaction, res, _patient_of, self.store.get)
        if not ok:
            self.forbid(interaction, reason, res)
        return ok

    def forbid(self, interaction, reason, res=None):
        what = []
        if res is not None:
            pid = auth.compartment(res, _patient_of, self.store.get)
            what = ["Patient/%s" % pid] if pid else ["%s/%s" % (res["resourceType"], res.get("id", ""))]
        self.audit(AUDIT_ACTIONS[interaction], what, result="4")
        self.send_json(403, outcome("error", "forbidden", "%s: %s" % (self.user.role, reason)))

    # ---- verbs ------------------------------------------------------------
    def do_OPTIONS(self):
        self.send_response(HTTPStatus.NO_CONTENT)
        self.end_headers()

    def do_GET(self):
        parts, query = self.fhir_path()
        if parts is None:
            return super().do_GET()
        try:
            if parts == ["metadata"]:
                return self.send_json(200, conformance.capability_statement())
            if not self.authenticate():
                return None
            if len(parts) == 3 and parts[0] == "Patient" and parts[2] == "$summary":
                return self.summary(parts[1], query)
            if len(parts) == 1:
                return self.search(parts[0], query)
            if len(parts) == 2:
                res = self.store.get(parts[0], parts[1])
                if not res:
                    return self.send_json(404, outcome("error", "not-found", "%s/%s not found" % tuple(parts)))
                if not self.permit("read", res):
                    return None
                if _patient_of(res):
                    self.audit("R", ["%s/%s" % tuple(parts)])
                return self.send_json(200, res, {"ETag": 'W/"%s"' % res["meta"]["versionId"]})
            return self.send_json(400, outcome("error", "not-supported", "unsupported path"))
        except Exception as exc:  # pragma: no cover - defensive
            return self.send_json(500, outcome("fatal", "exception", str(exc)))

    def do_POST(self):
        parts, _ = self.fhir_path()
        if parts is None:
            return self.send_json(404, outcome("error", "not-found", "not found"))
        if not self.authenticate():
            return None
        try:
            body = self.read_body()
        except (ValueError, json.JSONDecodeError) as exc:
            return self.send_json(400, outcome("error", "structure", str(exc)))
        if not parts:
            if body["resourceType"] != "Bundle" or body.get("type") not in ("transaction", "batch"):
                return self.send_json(400, outcome("error", "invalid", "POST /fhir expects a transaction or batch"))
            return self.transaction(body)
        if len(parts) != 1 or parts[0] != body["resourceType"]:
            return self.send_json(400, outcome("error", "invalid", "resourceType does not match the URL"))
        body["id"] = str(uuid.uuid4())
        if not self.permit("create", body):
            return None
        return self.write(body, created_status=201)

    def do_PUT(self):
        parts, _ = self.fhir_path()
        if parts is None or len(parts) != 2:
            return self.send_json(400, outcome("error", "invalid", "PUT expects /fhir/{type}/{id}"))
        if not self.authenticate():
            return None
        try:
            body = self.read_body()
        except (ValueError, json.JSONDecodeError) as exc:
            return self.send_json(400, outcome("error", "structure", str(exc)))
        if body["resourceType"] != parts[0] or body.get("id") != parts[1]:
            return self.send_json(400, outcome("error", "invalid", "resourceType/id do not match the URL"))
        existing = self.store.get(*parts)
        # An update must be allowed on the stored version too, so a patient cannot take over
        # someone else's resource by rewriting its subject.
        if existing and not self.permit("update", existing):
            return None
        if not self.permit("update" if existing else "create", body):
            return None
        return self.write(body)

    def do_DELETE(self):
        parts, _ = self.fhir_path()
        if parts is None or len(parts) != 2:
            return self.send_json(400, outcome("error", "invalid", "DELETE expects /fhir/{type}/{id}"))
        if not self.authenticate():
            return None
        existing = self.store.get(*parts)
        if existing and not self.permit("delete", existing):
            return None
        if not existing and self.user and not self.user.can("delete", parts[0]):
            return self.forbid("delete", "no scope grants delete on %s" % parts[0])
        self.store.delete(*parts)
        return self.send_json(200, outcome("information", "informational", "deleted"))

    # ---- operations ---------------------------------------------------------
    def check(self, res):
        if res["resourceType"] not in validate.RESOURCE_TYPES:
            return ["unsupported resourceType %s" % res["resourceType"]]
        if not ID_RE.match(str(res.get("id", ""))):
            return ["invalid id"]
        return [i for i in validate.check_resource(res) if "unknown code" in i or "bad " in i or "UCUM" in i]

    def write(self, res, created_status=None):
        problems = self.check(res)
        if problems:
            return self.send_json(422, outcome("error", "processing", "; ".join(problems[:5])))
        saved, created = self.store.put(res)
        loc = "%s/%s/%s/_history/%s" % (self.base_url, saved["resourceType"], saved["id"], saved["meta"]["versionId"])
        status = created_status or (201 if created else 200)
        return self.send_json(status, saved, {"Location": loc, "ETag": 'W/"%s"' % saved["meta"]["versionId"]})

    def search(self, rtype, query):
        if self.user and not self.user.can("search", rtype):
            return self.forbid("search", "no scope grants search on %s" % rtype)
        count = int((query.pop("_count", ["500"]) or ["500"])[0])
        results = []
        for res in self.store.all(rtype):
            ok = _matches(res, query)
            if ok is None:
                return self.send_json(400, outcome("error", "not-supported", "unsupported search parameter"))
            # With a patient/ scope, results outside the patient's own compartment are left out.
            if ok and self.may("search", res):
                results.append(res)
        results.sort(key=lambda r: r.get("meta", {}).get("lastUpdated", ""), reverse=True)
        results = results[:max(0, min(count, 1000))]
        pids = {_patient_of(r) for r in results if _patient_of(r)}
        if pids and rtype != "AuditEvent":
            self.audit("E", ["Patient/%s" % p for p in sorted(pids)])
        bundle = {
            "resourceType": "Bundle", "id": str(uuid.uuid4()), "type": "searchset", "total": len(results),
            "link": [{"relation": "self", "url": self.base_url + self.path[len("/fhir"):]}],
            "entry": [{"fullUrl": "%s/%s/%s" % (self.base_url, r["resourceType"], r["id"]), "resource": r,
                       "search": {"mode": "match"}} for r in results],
        }
        return self.send_json(200, bundle)

    def summary(self, pid, query):
        resources = self.store.all()
        patient = next((r for r in resources if r["resourceType"] == "Patient" and r["id"] == pid), None)
        if patient is None:
            return self.send_json(404, outcome("error", "not-found", "Patient/%s not found" % pid))
        if not self.permit("read", patient):
            return None
        withhold = (query.get("withhold-diagnosis") or ["false"])[0].lower() == "true"
        # A role without Condition access (the pharmacy) always gets the summary without diagnoses.
        if self.user and not self.user.can("read", "Condition"):
            withhold = True
        bundle = ips.build(resources, pid, now(), withhold_diagnosis=withhold)
        self.audit("R", ["Patient/%s" % pid])
        return self.send_json(200, bundle)

    def transaction(self, bundle):
        entries, out = bundle.get("entry", []), []
        is_tx = bundle["type"] == "transaction"
        prepared = []
        for e in entries:
            res, req = e.get("resource"), e.get("request", {})
            method = req.get("method", "PUT" if res and res.get("id") else "POST")
            if not res or method not in ("PUT", "POST"):
                prepared.append((None, "400", "only PUT and POST entries are supported"))
                continue
            if method == "POST":
                res = dict(res, id=str(uuid.uuid4()))
            if self.user:
                existing = self.store.get(res["resourceType"], str(res.get("id", ""))) if method == "PUT" else None
                checks = [("update", existing), ("update", res)] if existing else [("create", res)]
                for interaction, target in checks:
                    if not self.may(interaction, target):
                        return self.forbid(interaction, "bundle entry %s/%s not allowed" % (
                            res["resourceType"], res.get("id", "")), target)
            problems = self.check(res)
            prepared.append((res, None, "; ".join(problems)) if problems else (res, None, None))
        if is_tx and any(p[1] or p[2] for p in prepared):
            first = next(p for p in prepared if p[1] or p[2])
            return self.send_json(400, outcome("error", "processing", "transaction rolled back: %s" % first[2]))
        for res, status, problem in prepared:
            if res is None or problem:
                out.append({"response": {"status": status or "422", "outcome": outcome("error", "processing", problem)}})
                continue
            saved, created = self.store.put(res)
            out.append({"fullUrl": "%s/%s/%s" % (self.base_url, saved["resourceType"], saved["id"]),
                        "response": {"status": "201 Created" if created else "200 OK",
                                     "location": "%s/%s/_history/%s" % (saved["resourceType"], saved["id"],
                                                                         saved["meta"]["versionId"]),
                                     "lastModified": saved["meta"]["lastUpdated"]}})
        kind = "transaction-response" if is_tx else "batch-response"
        return self.send_json(200, {"resourceType": "Bundle", "id": str(uuid.uuid4()), "type": kind, "entry": out})


def load_seed(store, rebase=True):
    """Load the demo data; by default shift its dates so the demo plays 'today'."""
    delta = (dt.date.today() - model.DEMO_TODAY).days if rebase else 0
    for res in model.seed_resources():
        store.put(model.rebase(res, delta))
    return len(store.all())


def make_server(host="127.0.0.1", port=8080, empty=False, rebase=True, require_auth=False):
    store = Store()
    if not empty:
        load_seed(store, rebase)
    handler = type("Handler", (FhirHandler,), {"store": store, "auth_required": require_auth,
                                               "base_url": "http://%s:%d/fhir" % (
                                                   "localhost" if host in ("127.0.0.1", "0.0.0.0") else host, port)})
    return ThreadingHTTPServer((host, port), handler), store


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--empty", action="store_true", help="start without the demo seed data")
    parser.add_argument("--no-rebase", action="store_true",
                        help="keep the original demo dates (anchored on %s)" % model.DEMO_TODAY)
    parser.add_argument("--auth", action="store_true",
                        help="require a bearer token with SMART scopes on every /fhir request (demo tokens)")
    args = parser.parse_args()
    httpd, store = make_server(args.host, args.port, args.empty, rebase=not args.no_rebase,
                               require_auth=args.auth)
    print("Lithium Companion FHIR server: %d resources loaded" % len(store.all()))
    print("  App:  http://localhost:%d/" % args.port)
    print("  FHIR: http://localhost:%d/fhir/metadata" % args.port)
    if args.auth:
        print("  Auth: on. Send 'Authorization: Bearer <token>' with one of these demo tokens:")
        for token, info in auth.DEMO_USERS.items():
            print("    %-22s %-11s %s" % (token, info["role"], " ".join(info["scopes"])))
    else:
        print("  Auth: off (start with --auth to require role-based tokens)")
    print("Press Ctrl+C to stop.")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
