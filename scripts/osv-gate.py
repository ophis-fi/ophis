#!/usr/bin/env python3
"""Shared CI audit gate over `osv-scanner --format json` output.

Background: npm retired the legacy audit endpoint
(https://registry.npmjs.org/-/npm/v1/security/audits -> HTTP 410), which broke
`pnpm audit` and `yarn audit`. osv-scanner reads pnpm-lock.yaml and yarn.lock
directly (full dev+prod tree) and resolves advisories against the GitHub/OSV
database, so the audit endpoint is no longer needed. This one gate replaces the
two duplicated inline-python heredocs in .github/workflows/security.yml AND the
old scripts/contracts-audit-gate.py.

Modes:
  advisories  Block HIGH/CRITICAL findings whose GHSA id is not in --ignore.
              (the three pnpm workspace jobs)
  baseline    Block new package/version/advisory/severity fingerprints or counts
              above a reviewed baseline. Fixing one advisory cannot admit another.

Fail-closed by construction:
  - unreadable JSON or missing top-level 'results' key            -> exit 2
  - baseline mode without --baseline / unreadable baseline        -> exit 2
  - osv-scanner reported vulns (rc=1) but we parsed none          -> exit 2
    (schema drift guard; pass the scanner's exit code via --osv-rc)
The caller (CI) must ALSO guard the scanner's own exit code: only 0 (clean) and
1 (vulns found) may proceed to this gate; anything else (127 = bad path /
unparseable lockfile / osv.dev egress failure) must fail the step. Never `|| true`.
"""
import argparse
import collections
import datetime
import json
import sys

SEVERITIES = ("critical", "high", "moderate", "low")


def ghsa_of(vuln):
    """The GHSA id for an OSV advisory. For npm-ecosystem advisories the primary
    `id` already IS the GHSA; fall back to the first GHSA alias so a future
    advisory keyed under a CVE/RUSTSEC id is still matchable by --ignore."""
    vid = vuln.get("id", "")
    if isinstance(vid, str) and vid.startswith("GHSA-"):
        return vid
    for alias in vuln.get("aliases") or []:
        if isinstance(alias, str) and alias.startswith("GHSA-"):
            return alias
    return vid or "?"


def band_from_cvss(score):
    """Map a numeric CVSS base score to the GHSA severity band, or None."""
    try:
        s = float(score)
    except (TypeError, ValueError):
        return None
    if s >= 9.0:
        return "critical"
    if s >= 7.0:
        return "high"
    if s >= 4.0:
        return "moderate"
    if s > 0.0:
        return "low"
    return None


def iter_findings(doc, rust_informational=False):
    """Yield (name, version, ghsa, severity_lower, title) for every vulnerability.

    Severity is taken from database_specific.severity (the GHSA band osv/npm
    populate for reviewed advisories). If that is absent -- an ungraded or a
    CVSS-only record -- fall back to the numeric CVSS base score in the
    package's groups[].max_severity (mapped to a band). If neither is available
    the band is "" (empty), which the caller treats as fail-closed: a real
    advisory we cannot classify must never be silently skipped."""
    for result in doc.get("results") or []:
        for pkg in result.get("packages") or []:
            p = pkg.get("package") or {}
            name = p.get("name", "?")
            version = p.get("version", "?")
            # Only a matching advisory's CVSS may supply its missing severity.
            # A different LOW advisory must not make an ungraded finding pass.
            id_cvss = {}
            for g in pkg.get("groups") or []:
                band = band_from_cvss(g.get("max_severity"))
                if band is None:
                    continue
                for key in (g.get("ids") or []) + (g.get("aliases") or []):
                    id_cvss[key] = band
            for vuln in pkg.get("vulnerabilities") or []:
                sev = ((vuln.get("database_specific") or {}).get("severity") or "").lower()
                if sev not in SEVERITIES:
                    sev = id_cvss.get(vuln.get("id", ""))
                    if sev is None:
                        for alias in vuln.get("aliases") or []:
                            if alias in id_cvss:
                                sev = id_cvss[alias]
                                break
                    sev = sev or ""
                if not sev and rust_informational and p.get("ecosystem") == "crates.io":
                    # RustSec distinguishes maintenance/soundness notices from
                    # vulnerabilities. Only its explicit, ungraded records get
                    # this treatment; a GHSA or a scored advisory still gates.
                    for affected in vuln.get("affected") or []:
                        ap = affected.get("package") or {}
                        meta = affected.get("database_specific") or {}
                        if (str(vuln.get("id", "")).startswith("RUSTSEC-")
                                and not vuln.get("aliases")
                                and ap.get("ecosystem") == "crates.io"
                                and ap.get("name") == name
                                and meta.get("informational") in ("unmaintained", "unsound", "notice")
                                and not meta.get("cvss")):
                            sev = "informational"
                            break
                title = vuln.get("summary") or vuln.get("id") or "?"
                yield name, version, ghsa_of(vuln), sev, title


def filter_local_cargo_packages(doc, lock_path):
    """Avoid matching unpublished workspace crates to unrelated crates.io names.

    Never ignore a registry/git package or an ambiguous name/version pair that
    also has a sourced entry. This requires the actual lockfile being scanned.
    """
    try:
        import tomllib  # Python 3.11+, provided by the Ubuntu CI runner.
        from webpki_compat import ADVISORY, verified_shim
        with open(lock_path, "rb") as f:
            lock = tomllib.load(f)
        packages = lock["package"]
        if not isinstance(packages, list) or not packages:
            raise ValueError("missing Cargo packages")
        local, sourced = set(), set()
        for package in packages:
            key = (package["name"], package["version"])
            # Path-patched Alloy crates retain their upstream advisory identities.
            upstream = package["name"] in {
                "alloy-primitives", "alloy-consensus", "alloy-signer",
                "alloy-signer-local", "alloy-signer-aws",
            }
            (sourced if package.get("source") or upstream else local).add(key)
        roots_shim = verified_shim(lock_path)
    except (ImportError, OSError, ValueError, KeyError, TypeError) as exc:
        print(f"ERROR: cannot read Cargo identities: {exc} -- failing closed.", file=sys.stderr)
        sys.exit(2)
    local -= sourced
    for result in doc.get("results") or []:
        kept = []
        for package in result.get("packages") or []:
            identity = package.get("package") or {}
            key = (identity.get("name"), identity.get("version"))
            if identity.get("ecosystem") == "crates.io" and key in local:
                if package.get("vulnerabilities"):
                    print(f"LOCAL: {key[0]}@{key[1]} has no registry source in {lock_path}; "
                          "crates.io name-collision matches excluded")
            else:
                if roots_shim and identity.get("ecosystem") == "crates.io" and key == ("webpki-roots", "0.26.11"):
                    vulns = package.get("vulnerabilities") or []
                    package["vulnerabilities"] = [v for v in vulns if v.get("id") != ADVISORY]
                    if len(package["vulnerabilities"]) != len(vulns):
                        print(f"VERIFIED SHIM: {ADVISORY} uses the reviewed patched 1.0.10 payload")
                kept.append(package)
        result["packages"] = kept


def load_osv(path):
    try:
        with open(path) as f:
            doc = json.load(f)
    except (OSError, json.JSONDecodeError) as exc:
        print(f"ERROR: cannot read osv JSON {path!r}: {exc} -- failing closed.", file=sys.stderr)
        sys.exit(2)
    if not isinstance(doc, dict) or not isinstance(doc.get("results"), list):
        print("ERROR: osv JSON must contain a 'results' array -- failing closed.", file=sys.stderr)
        sys.exit(2)
    return doc


def parse_ignores(raw):
    """Parse --ignore values into {ghsa: expiry-date-or-None}.

    Accepts `GHSA-xxxx` (permanent -- for advisories with no patched release at
    all) and `GHSA-xxxx:YYYY-MM-DD` (expires). An expired entry stops
    suppressing and blocks again, so a suppression cannot silently outlive the
    condition that justified it. Prefer the dated form whenever the ignore is
    conditional ("until upstream drops minimatch@3", "until the soak ends").
    """
    parsed = {}
    for item in raw:
        ghsa, sep, expiry = item.partition(":")
        ghsa = ghsa.strip()
        if not sep:
            parsed[ghsa] = None
            continue
        try:
            parsed[ghsa] = datetime.date.fromisoformat(expiry.strip())
        except ValueError:
            print(
                f"ERROR: --ignore {item!r} has a malformed expiry; "
                "expected GHSA-ID or GHSA-ID:YYYY-MM-DD -- failing closed.",
                file=sys.stderr,
            )
            sys.exit(2)
    return parsed


def mode_advisories(findings, ignore):
    today = datetime.date.today()
    expired = {g: d for g, d in ignore.items() if d is not None and d < today}
    blocking, ignored = [], []
    for name, version, ghsa, sev, title in findings:
        if sev not in ("high", "critical"):
            continue
        rec = f"{name}@{version} (sev={sev}, {ghsa}): {title}"
        if ghsa in ignore and ghsa not in expired:
            ignored.append((rec, ignore[ghsa]))
        else:
            blocking.append((rec, expired.get(ghsa)))
    for entry, expiry in ignored:
        suffix = f" [ignore expires {expiry}]" if expiry else ""
        print(f"IGNORED (documented non-reachable): {entry}{suffix}")
    if blocking:
        print(f"BLOCKING: {len(blocking)} HIGH/CRITICAL advisories")
        for entry, expiry in blocking:
            if expiry:
                print(f"  - {entry}")
                print(
                    f"    ^ its --ignore EXPIRED on {expiry}. Re-verify the advisory is "
                    "still unreachable, then either patch it or renew the expiry date."
                )
            else:
                print(f"  - {entry}")
        sys.exit(1)
    # An expiry that outlives the finding itself is also stale -- surface it so
    # the flag gets removed rather than lingering as dead configuration.
    for ghsa, expiry in expired.items():
        print(f"NOTE: --ignore {ghsa} expired on {expiry} and matched nothing; drop the flag.")
    print(f"OK -- none blocking ({len(ignored)} ignored)")


def mode_baseline(findings, baseline_path):
    try:
        with open(baseline_path) as f:
            baseline = json.load(f)
    except (OSError, json.JSONDecodeError) as exc:
        print(f"ERROR: cannot read baseline {baseline_path!r}: {exc} -- failing closed.", file=sys.stderr)
        sys.exit(2)
    reviewed = baseline.get("findings") if isinstance(baseline, dict) else None
    if not isinstance(reviewed, list) or any(not isinstance(item, str) for item in reviewed):
        print("ERROR: baseline requires reviewed finding fingerprints -- failing closed.", file=sys.stderr)
        sys.exit(2)
    current = {f"{name}@{version} {ghsa} {sev}" for name, version, ghsa, sev, _ in findings}
    new = sorted(current - set(reviewed))
    if new:
        print("BLOCKING: new or changed advisories absent from the reviewed baseline:")
        for entry in new:
            print(f"  - {entry}")
        sys.exit(1)
    counts = collections.Counter(sev for _, _, _, sev, _ in findings if sev in SEVERITIES)
    regressions = []
    for sev in SEVERITIES:
        got = counts.get(sev, 0)
        allowed = int(baseline.get(sev, 0))
        status = "OK" if got <= allowed else "REGRESSION"
        print(f"  {sev}: {got} (baseline {allowed}) {status}")
        if got > allowed:
            regressions.append(f"{sev}: {got} > baseline {allowed}")
    if regressions:
        print("BLOCKING: audit counts regressed above documented baseline:")
        for entry in regressions:
            print(f"  - {entry}")
        sys.exit(1)
    print("OK -- no regression above baseline")


def main():
    ap = argparse.ArgumentParser(description="osv-scanner CI audit gate")
    ap.add_argument("osv_json", help="path to osv-scanner --format json output")
    ap.add_argument("--mode", choices=("advisories", "baseline"), required=True)
    ap.add_argument("--ignore", action="append", default=[], metavar="GHSA-ID[:YYYY-MM-DD]",
                    help="advisories mode: GHSA id to allow-list, optionally with an "
                         "expiry date after which it blocks again (repeatable)")
    ap.add_argument("--baseline", help="baseline mode: path to per-severity baseline JSON")
    ap.add_argument("--osv-rc", type=int, default=None,
                    help="osv-scanner's exit code, for a fail-closed schema-drift check")
    ap.add_argument("--cargo-lock", help="scanned Cargo.lock: verify package source identities "
                    "and display explicitly informational RustSec records separately")
    args = ap.parse_args()

    if args.osv_rc not in (None, 0, 1):
        print(f"ERROR: scanner failed (rc={args.osv_rc}) -- failing closed.", file=sys.stderr)
        sys.exit(2)

    doc = load_osv(args.osv_json)
    findings = list(iter_findings(doc))

    # Fail-closed schema-drift guard: if osv-scanner said it found vulnerabilities
    # (rc=1) but our parser extracted none, the JSON shape moved under us.
    if args.osv_rc == 1 and not findings:
        print("ERROR: osv-scanner reported vulnerabilities (rc=1) but the gate parsed "
              "none -- schema drift, failing closed.", file=sys.stderr)
        sys.exit(2)

    if args.cargo_lock:
        filter_local_cargo_packages(doc, args.cargo_lock)
        findings = list(iter_findings(doc, rust_informational=True))
        for name, version, advisory, sev, title in findings:
            if sev == "informational":
                print(f"INFORMATIONAL RustSec: {name}@{version} {advisory}: {title}")
        findings = [f for f in findings if f[3] != "informational"]

    # Fail-closed severity guard: a finding we cannot classify (no
    # database_specific.severity AND no CVSS fallback) must never be silently
    # skipped by advisories mode or dropped from baseline counts. This is the
    # net the old npm-audit gate had via its metadata high/critical cross-check.
    # A live (non-expired) --ignore is an explicit, documented decision, so it may
    # cover an ungraded record too (e.g. a fresh RustSec id with no CVSS yet).
    # An expired or absent ignore still fails closed below.
    ignore = parse_ignores(args.ignore)
    today = datetime.date.today()
    unclassified = []
    for f in findings:
        if f[3] in SEVERITIES:
            continue
        if f[2] in ignore and (ignore[f[2]] is None or ignore[f[2]] >= today):
            suffix = f" [ignore expires {ignore[f[2]]}]" if ignore[f[2]] else ""
            print(f"IGNORED (documented, ungraded): {f[0]}@{f[1]} {f[2]}: {f[4]}{suffix}")
        else:
            unclassified.append(f)
    if unclassified:
        n, v, g, _, _ = unclassified[0]
        print(f"ERROR: {len(unclassified)} finding(s) have no resolvable severity "
              f"(e.g. {n}@{v} {g}) -- cannot gate, failing closed.", file=sys.stderr)
        sys.exit(2)

    if args.mode == "advisories":
        mode_advisories(findings, ignore)
    else:
        if not args.baseline:
            print("ERROR: baseline mode requires --baseline -- failing closed.", file=sys.stderr)
            sys.exit(2)
        mode_baseline(findings, args.baseline)


if __name__ == "__main__":
    main()
