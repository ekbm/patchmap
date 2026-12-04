"""
Verilay Patchmap - data integrity checks (run before every publish).

Why: Patchmap's numbers come from several Microsoft sources joined together. A change on Microsoft's side
(a new label, an early placeholder month, a renamed product) can quietly make a count wrong without any
error. These checks catch that before the site is published. If any check fails, the GitHub workflow
stops and the live site keeps last week's data.

What it checks (plain English):
  1. Every data file opens and has the fields the site needs.
  2. Months: 12 of them, in order, none empty, none in the future, a file for each.
  3. Counts add up: each version's fix count = the fixes listed under it; area counts = fixes tagged with
     that area; exploited counts = fixes flagged exploited; month totals = the fixes in the month file.
  4. Links hold: every update (KB) a fix or build points to has its own file, and vice versa.
  5. Problems: known status, versions Patchmap covers, unique ids, https sources, valid evidence label.
  6. Release dates: real dates, not in the future, extra updates (previews etc.) in covered months.
  7. Independent recount (only where Microsoft's raw files are in cache/, i.e. right after a refresh):
     re-counts every version's fixes straight from Microsoft's file in a different way and compares.

Run (from the patchmap folder):
    py scripts\\check_data.py
Exit code 0 = all good; 1 = something is wrong (each problem is listed).
"""

import datetime as dt
import glob
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CACHE = ROOT / "cache"
sys.path.insert(0, str(Path(__file__).resolve().parent))

STATUSES = {"open", "mitigated", "fix-rolling-out", "fix-available", "fixed"}
EVIDENCE = {"microsoft", "reported", "inferred"}
KB = re.compile(r"KB\d{6,7}")
CVE = re.compile(r"CVE-\d{4}-\d{4,7}")
DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
MONTH = re.compile(r"\d{4}-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)")
WIN_BUILD = re.compile(r"10\.0\.\d{5}\.\d+")
C2R = "Click-to-Run update"
MON = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()

problems = []
notes = []


def bad(msg):
    problems.append(msg)


def load(rel):
    p = DATA / rel
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception as e:  # missing or broken file
        bad(f"{rel}: can't be read ({e.__class__.__name__}: {e})")
        return None


def month_key(m):
    y, mon = m.split("-")
    return int(y), MON.index(mon)


def is_date(s):
    try:
        dt.date.fromisoformat(s)
        return bool(DATE.fullmatch(s))
    except (TypeError, ValueError):
        return False


def check_all_json_opens():
    for p in sorted(DATA.rglob("*.json")):
        try:
            json.loads(p.read_text(encoding="utf-8"))
        except Exception as e:
            bad(f"{p.relative_to(ROOT)}: not valid JSON ({e})")


def main():
    today = dt.datetime.now(dt.timezone.utc).date()
    tomorrow = (today + dt.timedelta(days=1)).isoformat()
    check_all_json_opens()

    # ---- index: the list of products and months ----
    index = load("index.json") or {}
    scope = index.get("scope") or []
    labels = index.get("labels") or {}
    if not scope:
        bad("index.json: no products in 'scope'")
    for v in scope:
        if not labels.get(v):
            bad(f"index.json: no label for {v}")
    months = [m["month"] for m in index.get("months", [])]
    if len(months) != 12:
        bad(f"index.json: {len(months)} months, expected 12")
    if months != sorted(months, key=month_key):
        bad(f"index.json: months out of order: {months}")
    if len(set(months)) != len(months):
        bad("index.json: a month is listed twice")
    for m in index.get("months", []):
        if not MONTH.fullmatch(m.get("month", "")):
            bad(f"index.json: odd month id {m.get('month')!r}")
        if not is_date(m.get("released")) or m["released"] > tomorrow:
            bad(f"index.json: {m.get('month')} has a bad or future release date {m.get('released')!r}")
        if not m.get("fix_count"):
            bad(f"index.json: {m.get('month')} has no fixes (an empty placeholder month from Microsoft?)")
        if not (DATA / "months" / f"{m['month']}.json").exists():
            bad(f"data/months/{m['month']}.json is missing")
    for p in glob.glob(str(DATA / "months" / "*.json")):
        if Path(p).stem not in months:
            bad(f"data/months/{Path(p).name}: a month file that isn't in index.json (left over?)")

    # ---- month files: all fixes of a month, every product ----
    month_cves = {}
    for m in index.get("months", []):
        mf = load(f"months/{m['month']}.json")
        if not mf:
            continue
        cves = [f.get("cve") for f in mf.get("fixes", [])]
        month_cves[m["month"]] = {f["cve"]: f for f in mf.get("fixes", []) if f.get("cve")}
        if mf.get("fix_count") != len(cves) or m.get("fix_count") != len(cves):
            bad(f"{m['month']}: fix_count {mf.get('fix_count')} (index {m.get('fix_count')}) but {len(cves)} fixes listed")
        if len(set(cves)) != len(cves):
            bad(f"{m['month']}: the same CVE is listed twice")
        for f in mf.get("fixes", []):
            if not CVE.fullmatch(f.get("cve") or ""):
                bad(f"{m['month']}: odd CVE id {f.get('cve')!r}")
            if not f.get("kbs"):
                bad(f"{m['month']}: {f.get('cve')} has no update that fixes it")
            for ver, kbs in (f.get("kbs") or {}).items():
                if ver not in scope:
                    bad(f"{m['month']}: {f.get('cve')} lists product {ver!r} that isn't in scope")
                for k in kbs:
                    if k != C2R and not KB.fullmatch(k):
                        bad(f"{m['month']}: {f.get('cve')} has odd update id {k!r}")

    # ---- update (KB) files ----
    updates = {}
    for p in glob.glob(str(DATA / "updates" / "KB*.json")):
        u = json.loads(Path(p).read_text(encoding="utf-8"))
        updates[Path(p).stem] = u
        if u.get("kb") != Path(p).stem:
            bad(f"updates/{Path(p).name}: says it is {u.get('kb')!r}")
        if u.get("month") not in months:
            bad(f"updates/{Path(p).name}: month {u.get('month')!r} isn't one of the 12 months")
        for ver, b in (u.get("versions") or {}).items():
            if ver not in scope:
                bad(f"updates/{Path(p).name}: product {ver!r} isn't in scope")
            if b and ver.startswith(("win", "server")) and not WIN_BUILD.fullmatch(b):
                bad(f"updates/{Path(p).name}: odd Windows build {b!r} for {ver}")
        all_month_cves = set().union(*month_cves.values()) if month_cves else set()
        missing = [c for c in u.get("fixes", []) if c not in all_month_cves]
        if missing:
            bad(f"updates/{Path(p).name}: {len(missing)} fixes not found in any month (e.g. {missing[0]})")

    # ---- one file per product: the drill-down the site shows ----
    referenced = set()
    for ver in scope:
        vf = load(f"versions/{ver}.json")
        if not vf:
            continue
        if vf.get("version") != ver:
            bad(f"versions/{ver}.json says it is {vf.get('version')!r}")
        seen = []
        for m in vf.get("months", []):
            mid = m.get("month")
            seen.append(mid)
            if mid not in months:
                bad(f"{ver} {mid}: month isn't in index.json")
                continue
            fixes = {}
            for tag, a in m.get("areas", {}).items():
                tagged = [f for fx in a["components"].values() for f in fx]
                if a.get("count") != len(tagged):
                    bad(f"{ver} {mid}: area {tag} says {a.get('count')} fixes, lists {len(tagged)}")
                for f in tagged:
                    fixes[f["cve"]] = f
                    mf = month_cves.get(mid, {}).get(f["cve"])
                    if not mf:
                        bad(f"{ver} {mid}: {f['cve']} isn't in the month's file")
                    elif tag not in mf.get("tags", []):
                        bad(f"{ver} {mid}: {f['cve']} shown under {tag} but tagged {mf.get('tags')}")
                    elif sorted(mf["kbs"].get(ver, [])) != sorted(f.get("kbs", [])):
                        bad(f"{ver} {mid}: {f['cve']} updates differ from the month's file")
            if m.get("fix_count") != len(fixes):
                bad(f"{ver} {mid}: fix_count {m.get('fix_count')} but {len(fixes)} different fixes listed")
            expected = {c for c, f in month_cves.get(mid, {}).items() if ver in f.get("kbs", {})}
            if expected != set(fixes):
                bad(f"{ver} {mid}: shows {len(fixes)} fixes, the month's file has {len(expected)} for it")
            exp = sum(1 for f in fixes.values() if f.get("exploited"))
            if m.get("exploited_count") != exp:
                bad(f"{ver} {mid}: exploited_count {m.get('exploited_count')} but {exp} flagged")
            for u in m.get("updates", []):
                if u["kb"] == C2R:
                    continue
                referenced.add(u["kb"])
                if u["kb"] not in updates:
                    bad(f"{ver} {mid}: update {u['kb']} has no file in data/updates")
        if seen != sorted(seen, key=month_key, reverse=True):
            bad(f"{ver}: months not newest first")
        if ver.startswith(("win11-24", "win11-25", "server")) and (not seen or seen[0] != months[-1]):
            bad(f"{ver}: no fixes in the latest month {months[-1] if months else '?'} (product name changed at Microsoft?)")

    # ---- builds: the build number lookup ----
    builds = load("builds.json") or []
    by_build = {}
    for b in builds:
        referenced.add(b["kb"])
        if b["version"] not in scope:
            bad(f"builds.json: product {b['version']!r} isn't in scope")
        if b["kb"] not in updates:
            bad(f"builds.json: {b['kb']} has no file in data/updates")
        elif updates[b["kb"]]["versions"].get(b["version"]) != b["build"]:
            bad(f"builds.json: {b['kb']} {b['version']} build {b['build']} differs from its update file")
        if b["month"] not in months:
            bad(f"builds.json: {b['kb']} month {b['month']!r} isn't one of the 12 months")
        key = (b["version"], b["build"])
        if key in by_build and by_build[key] != b["kb"]:
            notes.append(f"builds.json: build {b['build']} ({b['version']}) belongs to both {by_build[key]} and {b['kb']}")
        by_build[key] = b["kb"]
    orphans = sorted(set(updates) - referenced)
    if orphans:
        bad(f"data/updates: {len(orphans)} update files nothing points to (left over?), e.g. {orphans[0]}")

    # ---- release dates and updates without security fixes ----
    rel = load("release_info.json") or {}
    for kb, d in (rel.get("dates") or {}).items():
        if not KB.fullmatch(kb):
            bad(f"release_info.json: odd update id {kb!r}")
        for build, day in d.items():
            if not is_date(day) or day > tomorrow:
                bad(f"release_info.json: {kb} {build} has a bad or future date {day!r}")
    have = {(b["version"], b["kb"]) for b in builds}
    for x in rel.get("extra") or []:
        where = f"release_info.json extra {x.get('kb')} {x.get('version')}"
        if x.get("version") not in scope:
            bad(f"{where}: product isn't in scope")
        if x.get("month") not in months:
            bad(f"{where}: month {x.get('month')!r} isn't covered")
        if not WIN_BUILD.fullmatch(x.get("build") or ""):
            bad(f"{where}: odd build {x.get('build')!r}")
        if not is_date(x.get("released")) or x["released"] > tomorrow:
            bad(f"{where}: bad or future date {x.get('released')!r}")
        if (x.get("version"), x.get("kb")) in have:
            bad(f"{where}: also in builds.json (listed twice)")

    # ---- known problems, from all three sources ----
    ids = {}
    for src in ("known_issues.json", "release_health.json", "kb_articles.json"):
        d = load(src) or {}
        for i in d.get("issues", []):
            where = f"{src} {i.get('id')}"
            for field in ("id", "title", "status", "versions", "sources"):
                if not i.get(field):
                    bad(f"{where}: no {field}")
            if i.get("id") in ids:
                bad(f"{where}: id also used in {ids[i['id']]}")
            ids[i.get("id")] = src
            if i.get("status") not in STATUSES:
                bad(f"{where}: unknown status {i.get('status')!r}")
            if "evidence" in i and i["evidence"] not in EVIDENCE:
                bad(f"{where}: unknown evidence {i['evidence']!r} (use microsoft, reported or inferred)")
            if src == "known_issues.json" and "evidence" not in i:
                bad(f"{where}: hand-written problem without an evidence label (microsoft, reported or inferred)")
            if i.get("origin") == "microsoft" and i.get("evidence", "microsoft") != "microsoft":
                bad(f"{where}: comes from Microsoft but labelled {i.get('evidence')!r}")
            for v in i.get("versions", []):
                if v not in scope:
                    bad(f"{where}: product {v!r} isn't in scope")
            for s in i.get("sources", []):
                if not str(s.get("url", "")).startswith("https://"):
                    bad(f"{where}: source {s.get('name')!r} has no https link")
            if i.get("checked") and not is_date(str(i["checked"])[:10]):
                bad(f"{where}: odd 'checked' date {i.get('checked')!r}")
            lists = [i.get("caused_by") or [], i.get("fixed_by") or []]
            for pv in (i.get("by_version") or {}).values():
                lists += [pv.get("caused_by") or [], pv.get("fixed_by") or []]
            for k in (k for ks in lists for k in ks):
                if not KB.fullmatch(k):
                    bad(f"{where}: odd update id {k!r}")

    # ---- exploited list (CISA) ----
    kev = load("kev.json") or {}
    for c, x in list(kev.items())[:100000]:
        if not CVE.fullmatch(c) or not is_date(x.get("added")):
            bad(f"kev.json: odd entry {c!r}")
            break

    # ---- independent recount from Microsoft's raw files (only right after a refresh) ----
    recount(index, scope, month_cves)

    for n in notes:
        print("note:", n)
    if problems:
        print(f"\n{len(problems)} data problem(s) found:")
        for p in problems[:200]:
            print("  -", p)
        return 1
    print(f"Data checks passed: {len(scope)} products, {len(months)} months, {len(updates)} updates, {len(ids)} problems.")
    return 0


def recount(index, scope, month_cves):
    """Count each product's fixes straight from Microsoft's monthly file, a different way from fetch_msrc.py:
    a fix counts for a product when Microsoft lists any update for that product's ids (no KB parsing)."""
    try:
        import fetch_msrc as F
    except Exception as e:
        notes.append(f"recount skipped: can't load fetch_msrc.py ({e})")
        return
    done = 0
    for m in index.get("months", []):
        raw_p = CACHE / f"{m['month']}.json"
        if not raw_p.exists():
            continue
        raw = json.loads(raw_p.read_text(encoding="utf-8"))
        rel = raw["DocumentTracking"]["InitialReleaseDate"][:10]
        cutoff = (dt.date.fromisoformat(rel) - dt.timedelta(days=7)).isoformat()
        names = {p["ProductID"]: p["Value"] for p in raw["ProductTree"]["FullProductName"]}
        new = [v for v in raw.get("Vulnerability", [])
               if min((h.get("Date", "")[:10] for h in v.get("RevisionHistory", []) if h.get("Date")), default=rel) >= cutoff]
        for ver in scope:
            pids = {p for p, n in names.items() if F.product_matches(n, F.SCOPE.get(ver, []))}
            ours = {v["CVE"] for v in new
                    if pids & {p for r in v.get("Remediations", []) if r.get("Type") == 2 for p in r.get("ProductID", [])}}
            shown = {c for c, f in month_cves.get(m["month"], {}).items() if ver in f.get("kbs", {})}
            if ours != shown:
                extra, miss = sorted(shown - ours), sorted(ours - shown)
                bad(f"recount {ver} {m['month']}: site has {len(shown)}, Microsoft's file has {len(ours)}"
                    + (f"; missing e.g. {miss[0]}" if miss else "") + (f"; extra e.g. {extra[0]}" if extra else ""))
        done += 1
    notes.append(f"independent recount: {done} of {len(index.get('months', []))} months checked against Microsoft's raw files"
                 + ("" if done else " (no raw files in cache/: run after a refresh)"))


if __name__ == "__main__":
    sys.exit(main())
