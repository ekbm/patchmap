"""
Verilay Patchmap - what kind of update each KB is (hotpatch, baseline, out-of-band, preview).

Why: Microsoft's security data calls most updates just "Security Update", but hotpatches
(patch Windows in memory, no restart) behave differently from full cumulative updates.
Microsoft's release information pages list every update with its type, including a hotpatch
calendar that marks each month as "Hotpatch" or "Baseline (Restart)".

Reads 2 pages (Windows 11, Windows Server) and saves data/kb_titles.json:
    {"KB5132043": {"kind": "hotpatch", "builds": ["26200.9911", ...], "type": "2026-11 B"}, ...}
Also counts Microsoft security data marked "Security Hotpatch Update" (e.g. Server 2022 Azure Edition).

Also saves data/release_info.json from the same pages: the real release ("availability") date of every update,
and the updates Microsoft's security data doesn't list because they carry no security fixes (optional previews,
some out-of-band fixes), so build lookup, compare and the month view know them too:
    {"dates": {"KB5129195": {"26200.9457": "2026-09-14"}, ...},
     "extra": [{"version": "win11-25h2", "kb": "KB5132057", "build": "10.0.26200.10075", "month": "2026-Nov",
                "released": "2026-11-19", "kind": "preview"}, ...]}

Run after fetch_msrc.py:
    py scripts\\fetch_kb_titles.py
"""

import datetime as dt
import html
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
OUT = DATA / "kb_titles.json"
PAGES = ["https://learn.microsoft.com/en-us/windows/release-health/windows11-release-information",
         "https://learn.microsoft.com/en-us/windows/release-health/windows-server-release-info"]


def cells(row):
    return [html.unescape(re.sub(r"<[^>]+>", "", c)).replace("\xa0", " ").strip()
            for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row, re.S)]


MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def release_info(pages):
    """Real release dates per update and build, and the updates missing from the security data (previews etc.)."""
    builds = json.loads((DATA / "builds.json").read_text(encoding="utf-8"))
    index = json.loads((DATA / "index.json").read_text(encoding="utf-8"))
    covered = {m["month"] if isinstance(m, dict) else m for m in index["months"]}
    have = {(b["version"], b["kb"]) for b in builds}
    dates, rows = {}, []
    for prefix, page in pages:
        # which of our versions each build number (e.g. 26200) belongs to, on this page's side (Windows 11 / Server)
        major_ver = {}
        for b in builds:
            if b["version"].startswith(prefix) and b["build"].startswith("10.0."):
                major_ver[b["build"].split(".")[2]] = b["version"]
        for table in re.findall(r"<table.*?</table>", page, re.S):
            first = re.search(r"<tr>(.*?)</tr>", table, re.S)
            head = cells(first.group(1)) if first else []
            if "Availability date" not in head or "KB article" not in head or "Build" not in head:
                continue   # the summary tables ("Latest update") give the version's first date, not the update's
            i_date, i_build, i_kb = head.index("Availability date"), head.index("Build"), head.index("KB article")
            i_type = head.index("Update type") if "Update type" in head else None
            for row in re.findall(r"<tr>(.*?)</tr>", table, re.S)[1:]:
                c = cells(row)
                if len(c) <= max(i_date, i_build, i_kb) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", c[i_date]):
                    continue
                kb = re.search(r"KB\d{6,7}", c[i_kb])
                build = c[i_build]
                if not kb or not re.fullmatch(r"\d{5}\.\d+", build):
                    continue
                kb = kb.group(0)
                d = dates.setdefault(kb, {})
                d[build] = min(d.get(build, c[i_date]), c[i_date])
                ver = major_ver.get(build.split(".")[0])
                y, m, _ = c[i_date].split("-")
                month = f"{y}-{MONTHS[int(m) - 1]}"
                if ver and (ver, kb) not in have and month in covered:
                    utype = c[i_type] if i_type is not None else ""
                    kind = ("preview" if utype.upper().endswith(" D") else "out-of-band" if "OOB" in utype.upper()
                            else "hotpatch" if "Hotpatch" in " ".join(c) else "standard")
                    rows.append({"version": ver, "kb": kb, "build": "10.0." + build, "month": month,
                                 "released": c[i_date], "kind": kind, "type": utype})
                    have.add((ver, kb))
    out = {"about": "Real release dates, and updates without security fixes (previews, some out-of-band fixes), from Microsoft's "
                    "Windows release information pages, collected by scripts/fetch_kb_titles.py.",
           "checked": dt.date.today().isoformat(), "dates": dict(sorted(dates.items())),
           "extra": sorted(rows, key=lambda r: (r["released"], r["version"]))}
    (DATA / "release_info.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"release_info.json: dates for {len(dates)} updates; {len(rows)} updates without security fixes added")


def main():
    known = {}
    pages = []
    for url in PAGES:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (patchmap-fetch/0.1)"})
        page = urllib.request.urlopen(req, timeout=60).read().decode("utf-8", "replace")
        pages.append(("win11" if "windows11" in url else "server", page))
        for row in re.findall(r"<tr>(.*?)</tr>", page, re.S):
            c = cells(row)
            kb = next((x for x in c if re.fullmatch(r"KB\d{6,7}", x)), None)
            if not kb:
                continue
            text = " | ".join(c)
            build = next((x for x in c if re.fullmatch(r"\d{5}\.\d+", x)), None)
            utype = next((x for x in c if re.fullmatch(r"\d{4}[-.]\d{2} \w+", x)), None)
            if "Hotpatch" in text:
                kind = "hotpatch"
            elif "Baseline" in text:
                kind = "baseline"
            elif utype and utype.split()[-1].upper() == "OOB":
                kind = "out-of-band"
            elif utype and utype.split()[-1].upper() == "D":
                kind = "preview"
            else:
                kind = "standard"
            e = known.setdefault(kb, {"kind": kind, "builds": [], "type": utype})
            # a specific label (hotpatch/baseline/OOB/preview) beats "standard" from another table
            if e["kind"] == "standard" and kind != "standard":
                e["kind"] = kind
            if build and build not in e["builds"]:
                e["builds"].append(build)
            if utype and not e.get("type"):
                e["type"] = utype
    # Microsoft's security data also marks some hotpatches (e.g. Windows Server 2022 Azure Edition)
    for p in (DATA / "updates").glob("KB*.json"):
        u = json.loads(p.read_text(encoding="utf-8"))
        if "hotpatch" in (u.get("type") or "").lower():
            known.setdefault(u["kb"], {"kind": "hotpatch", "builds": [], "type": None})["kind"] = "hotpatch"
    OUT.write_text(json.dumps(dict(sorted(known.items())), indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    release_info(pages)
    kinds = {}
    for v in known.values():
        kinds[v["kind"]] = kinds.get(v["kind"], 0) + 1
    print(f"Done: {len(known)} updates typed: {kinds}")


if __name__ == "__main__":
    sys.exit(main())
