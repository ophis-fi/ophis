"""Require an exact, checked-in pnpm patch for each reviewed advisory match."""
import json
from pathlib import Path
import sys


def main(report_path, workspace, advisory_ids):
    project = Path(workspace)
    report = json.loads(Path(report_path).read_text())
    patches = json.loads((project / "package.json").read_text())["pnpm"]["patchedDependencies"]
    # pnpm prepare/install validates the hash and applies the patch. Match exact versions here.
    expected = {key for key, path in patches.items() if (project / path).is_file()}
    matches = {
        f"{package['package']['name']}@{package['package']['version']}"
        for result in report.get("results") or []
        for package in result.get("packages") or []
        for item in package.get("vulnerabilities", [])
        if {item["id"], *item.get("aliases", [])} & advisory_ids
    }
    missing = matches - expected
    if missing:
        raise SystemExit(f"Reviewed advisory matches packages without exact patches: {sorted(missing)}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], set(sys.argv[3:]))
