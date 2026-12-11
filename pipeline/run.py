#!/usr/bin/env python3
"""
One command per mountain: fetch DEM -> validate source -> build -> validate bundle.

  python pipeline/run.py apo
  python pipeline/run.py apo --draco --allow-draft
  python pipeline/run.py --all            # rebuild every mountain in mountains/

Without --allow-draft, the build stops if config status isn't 'reviewed'
(human sign-off on coordinates + AOR). Prints a JSON summary on the last line.
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

from common import SRC, src_dir
import validate

HERE = Path(__file__).resolve().parent


def sh(*args) -> int:
    print("$", " ".join(args), flush=True)
    return subprocess.call([sys.executable, *args], cwd=HERE.parent)


def run_one(slug: str, draco: bool, allow_draft: bool, refetch: bool) -> dict:
    res = {"slug": slug, "ok": False, "stage": None, "warnings": [], "errors": []}
    if not (src_dir(slug) / "config.json").exists():
        res["errors"].append("not scaffolded; run new_mountain.py first")
        return res

    res["stage"] = "fetch"
    if not (src_dir(slug) / "dem.tif").exists() or refetch:
        if sh(str(HERE / "fetch_dem.py"), slug, *(["--force"] if refetch else [])):
            res["errors"].append("DEM fetch failed")
            return res

    for stage in ("source", "build", "bundle"):
        res["stage"] = stage
        if stage == "build":
            if sh(str(HERE / "build.py"), slug, *(["--draco"] if draco else [])):
                res["errors"].append("build failed")
                return res
            continue
        rep = validate.run(slug, stage)
        validate.print_report(slug, stage, rep)
        res["warnings"] += [i["message"] for i in rep.items if i["level"] == "warn"]
        res["errors"] += [i["message"] for i in rep.items if i["level"] == "error"]
        if rep.failed:
            return res
        if stage == "source" and not allow_draft and any(
                i["check"] == "status" for i in rep.items if i["level"] == "warn"):
            res["errors"].append("status is draft; get human review or pass --allow-draft")
            return res

    res["stage"], res["ok"] = "done", True
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("slug", nargs="?")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--draco", action="store_true")
    ap.add_argument("--allow-draft", action="store_true")
    ap.add_argument("--refetch", action="store_true")
    a = ap.parse_args()
    if not a.slug and not a.all:
        ap.error("give a slug or --all")
    slugs = sorted(p.parent.name for p in SRC.glob("*/config.json")) if a.all else [a.slug]
    results = [run_one(s, a.draco, a.allow_draft, a.refetch) for s in slugs]
    print("RESULT " + json.dumps(results if a.all else results[0]))
    sys.exit(0 if all(r["ok"] for r in results) else 1)


if __name__ == "__main__":
    main()
