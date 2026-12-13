"""Role-based access control for the demo FHIR server, using SMART on FHIR scopes.

Bearer tokens are fixed demo values, one per role, so the live demo cannot fail
on a login screen. A real deployment would get tokens from a SMART on FHIR /
OAuth 2 authorization server (in Germany: the TI identity provider) instead of
this table. Enable with ``python server/fhir_server.py --auth``.

Scope syntax (SMART App Launch v2, with the v1 forms still understood):

    patient/Observation.rs      read + search, only inside the patient's own compartment
    user/*.cruds                everything the user is allowed to do, any patient
    system/Observation.cu       a backend system (lab) may create + update
    patient/*.read              v1 form, same as patient/*.rs

Permission letters: c = create, r = read, u = update, d = delete, s = search.
"""
import hmac
import re

INTERACTIONS = {"create": "c", "read": "r", "update": "u", "delete": "d", "search": "s"}
V1_PERMISSIONS = {"read": "rs", "write": "cud", "*": "cruds"}
SCOPE_RE = re.compile(r"^(patient|user|system)/(\*|[A-Z][A-Za-z]+)\.([a-z*]+)$")

# Resources that never belong to one patient (directory and terminology data).
# A patient/ scope may read them; every other resource must sit in the patient's compartment.
REFERENCE_TYPES = {"Practitioner", "Organization", "Device", "Medication", "CodeSystem", "ValueSet"}

# Clinical resource types a pharmacist needs for dispensing and interaction checks.
PHARMACY_TYPES = ("Patient", "MedicationStatement", "MedicationRequest", "MedicationAdministration",
                  "AllergyIntolerance", "Observation", "Flag")

DEMO_USERS = {
    "demo-patient-anna": {
        "role": "patient", "display": "Anna Muster (patient)", "reference": "Patient/anna",
        "patient": "anna",
        "scopes": ["patient/*.rs", "patient/Observation.cu", "patient/MedicationAdministration.cu",
                   "patient/Consent.cru"],
    },
    "demo-clinician-weber": {
        "role": "clinician", "display": "Dr. med. Julia Weber (psychiatrist)",
        "reference": "Practitioner/dr-weber",
        "scopes": ["user/*.cruds"],
    },
    "demo-pharmacist": {
        "role": "pharmacist", "display": "Apotheke am Markt (pharmacist)",
        "reference": "Organization/apotheke-am-markt",
        # No Condition scope: the pharmacy sees medicines and labs, never the psychiatric diagnosis.
        "scopes": ["user/%s.rs" % t for t in PHARMACY_TYPES] + ["user/DetectedIssue.crus"],
    },
    "demo-lab-system": {
        "role": "lab-system", "display": "MVZ Labor Potsdam (lab feed)",
        "reference": "Organization/labor-potsdam",
        # The lab reads the last dose and target to stamp the trough, then writes the result.
        "scopes": ["system/Observation.cu", "system/Provenance.c", "system/MedicationAdministration.s",
                   "system/Goal.r"],
    },
}


class Scope:
    __slots__ = ("context", "rtype", "perms", "text")

    def __init__(self, text):
        match = SCOPE_RE.match(text)
        if not match:
            raise ValueError("not a supported SMART scope: %r" % text)
        self.context, self.rtype, perms = match.groups()
        perms = V1_PERMISSIONS.get(perms, perms)
        if not perms or set(perms) - set("cruds"):
            raise ValueError("bad permissions in scope %r" % text)
        self.perms = perms
        self.text = text

    def covers(self, interaction, rtype):
        return self.rtype in ("*", rtype) and INTERACTIONS[interaction] in self.perms


class User:
    def __init__(self, token_id, info):
        self.id = token_id
        self.role = info["role"]
        self.display = info["display"]
        self.reference = info["reference"]
        self.patient = info.get("patient")
        self.scopes = [Scope(s) for s in info["scopes"]]

    def granting_scope(self, interaction, rtype):
        """The most permissive scope that allows the interaction, preferring user/system over patient."""
        hits = [s for s in self.scopes if s.covers(interaction, rtype)]
        hits.sort(key=lambda s: s.context == "patient")
        return hits[0] if hits else None

    def can(self, interaction, rtype):
        return self.granting_scope(interaction, rtype) is not None


def authenticate(header, users=None):
    """Return the User for an 'Authorization: Bearer <token>' header, or None."""
    users = DEMO_USERS if users is None else users
    if not header:
        return None
    kind, _, token = header.partition(" ")
    if kind.lower() != "bearer" or not token.strip():
        return None
    token = token.strip()
    for known, info in users.items():
        if hmac.compare_digest(known.encode(), token.encode()):
            return User(known, info)
    return None


def compartment(res, patient_of, lookup):
    """Patient id a resource belongs to, or None.

    patient_of covers subject/patient links; AuditEvent and Provenance point at their patient
    indirectly, so they are resolved through their entity/target references.
    """
    pid = patient_of(res)
    if pid:
        return pid
    if res["resourceType"] == "AuditEvent":
        refs = [(e.get("what") or {}).get("reference", "") for e in res.get("entity", [])]
    elif res["resourceType"] == "Provenance":
        refs = [t.get("reference", "") for t in res.get("target", [])]
    else:
        return None
    for ref in refs:
        if ref.startswith("Patient/"):
            return ref.split("/", 1)[1]
        if "/" in ref:
            target = lookup(*ref.split("/", 1))
            if target and patient_of(target):
                return patient_of(target)
    return None


def allowed(user, interaction, res, patient_of, lookup):
    """Decide one interaction on one resource. Returns (ok, reason)."""
    scope = user.granting_scope(interaction, res["resourceType"])
    if scope is None:
        return False, "no scope grants %s on %s" % (interaction, res["resourceType"])
    if scope.context != "patient":
        return True, scope.text
    pid = compartment(res, patient_of, lookup)
    if pid is None:
        if res["resourceType"] in REFERENCE_TYPES and interaction in ("read", "search"):
            return True, scope.text
        return False, "%s is outside the patient compartment" % res["resourceType"]
    if pid != user.patient:
        return False, "%s belongs to another patient" % res["resourceType"]
    return True, scope.text
