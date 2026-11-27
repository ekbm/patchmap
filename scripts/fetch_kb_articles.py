"""
Verilay Patchmap - finds known problems Microsoft lists on its UPDATE PAGES and in the articles those pages link to.

Why: some problems never reach the Windows release health pages (read by fetch_release_health.py). Example: the
November 2026 NTLM sign-in problem was only written up in Microsoft's article KB5135557, which November's update
pages link to ("To learn more, see NTLM signing security improvements in Windows").

What it does (plain English), once a week:
  1. For each Windows update from the last 2 months, open Microsoft's page for it (support.microsoft.com/help/<number>).
  2. Read its "Known issues in this update" section (one fold-out item per problem).
  3. Follow the Microsoft articles the page links to, and look for a "Known issue" section in each.
  4. Save each problem Patchmap doesn't already have from release health: its title, the updates involved, error codes
     and similar search words, a rough status, and a link to Microsoft's page.
It does NOT copy Microsoft's descriptions; people follow the link for the details.

Run (from the patchmap folder):
    py scripts\\fetch_kb_articles.py

Writes data/kb_articles.json (merged into the website with the other problem lists) and, when something new turns up
or a page couldn't be read, cache/new_problems.md (the weekly workflow turns that into a GitHub issue for Moses).
"""

import datetime as dt
import html
import json
import re
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
CACHE = ROOT / "cache"
SITE = "https://support.microsoft.com"
RECENT_MONTHS = 2          # how many of the newest months' updates to read
MAX_ARTICLES = 40          # safety limit on linked articles per run
PAUSE = 3                  # seconds between pages: Microsoft's site blocks fast readers (403), so read politely
UA = {"User-Agent": "Mozilla/5.0 (patchmap-fetch/0.1; +https://patchmap.verilay.dev)"}


def fetch(url):
    """Return the page's HTML, or None if it couldn't be read (the weekly note lists those)."""
    for attempt in range(2):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return r.read().decode("utf-8", "replace")
        except (urllib.error.URLError, TimeoutError):
            if attempt:
                return None
            time.sleep(3)


def plain(fragment):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", fragment))).strip()


def norm(title):
    """Compare titles loosely: 'November security update might fail…' == 'november security update might fail'."""
    return re.sub(r"[^a-z0-9]+", " ", title.lower()).strip()


def section(page, heading_id):
    """HTML from an <h2 id="<heading_id>"> heading (a regex) up to the next <h2>, or ''."""
    m = re.search(r'<h2 id="(?:' + heading_id + r')"[^>]*>', page)
    if not m:
        return ""
    end = page.find("<h2", m.end())
    return page[m.end(): end if end > 0 else len(page)]


def status_of(txt):
    """A rough status from Microsoft's own words. Anything unclear stays 'open' (people follow the link)."""
    t = txt.lower()
    fixed = re.findall(r"(?:resolved|fixed|addressed) (?:in|by)[^.]{0,80}?KB(\d{6,7})", txt, re.I)
    if fixed or ("resolution for this issue" in t and "working on a resolution" not in t):
        return "fixed", ["KB" + k for k in fixed]
    if "workaround" in t or "mitigation" in t:
        return "mitigated", []
    return "open", []


def keywords(txt, extra=()):
    """Search words: error codes (0x…, STATUS_…), event IDs and registry value names. Facts, not Microsoft's prose."""
    # only codes Microsoft presents as errors ("error code 0x80070306, 0x800f0989, or 0x800f0993"),
    # not flags in a sample network trace ("Negotiate Flags: 0xe0898215")
    words = set()
    for m in re.finditer(r"(?:error|code|codes)\b[^.:]{0,30}?((?:0x[0-9A-Fa-f]{8}[,\s]*(?:or\s+|and\s+)?)+)", txt, re.I):
        words |= set(re.findall(r"0x[0-9A-Fa-f]{8}", m.group(1)))
    words |= set(re.findall(r"\bSTATUS_[A-Z_]{4,}\b", txt))
    words |= {f"event {e}" for e in re.findall(r"Event ID:?\s*(\d{3,5})", txt)}
    words |= set(extra)
    return sorted(words)


def main():
    today = dt.date.today().isoformat()
    index = json.loads((DATA / "index.json").read_text(encoding="utf-8"))
    month_ids = [m["month"] if isinstance(m, dict) else m for m in index["months"]]
    # newest months, whichever order index.json lists them in
    key = lambda m: (int(m.split("-")[0]), ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].index(m.split("-")[1]))
    recent = set(sorted(month_ids, key=key)[-RECENT_MONTHS:])
    rules = json.loads((DATA / "area_tags.json").read_text(encoding="utf-8"))["tags"]
    rules = [(t, re.compile(r["match"], re.I)) for t, r in rules.items()]
    tag = lambda txt: [t for t, rx in rules if rx.search(txt)][:2] or ["other"]

    # What Patchmap already has, so nothing is listed twice
    known = [i for f in ("release_health.json", "known_issues.json")
             for i in json.loads((DATA / f).read_text(encoding="utf-8")).get("issues", [])]
    have = {norm(i["title"]) for i in known}
    COMMON = set("might fail failed fails update updates updated devices device windows error errors after with some unable "
                 "when some your from that this other issue issues install installing installed".split())
    words = lambda t: {w for w in norm(t).split() if len(w) >= 4 and w not in COMMON}
    known_words = [words(i["title"]) for i in known]
    known_codes = {c.lower() for i in known for c in re.findall(r"0x[0-9A-Fa-f]{8}", i["title"] + " " + i.get("summary", "") + " " + i.get("status_note", ""))}
    def already_known(title, codes):
        if norm(title) in have or {c.lower() for c in codes} & known_codes:
            return True
        w = words(title)
        return any(len(w & kw) >= 3 for kw in known_words)
    old_path = DATA / "kb_articles.json"
    old_ids = {i["id"] for i in json.loads(old_path.read_text(encoding="utf-8")).get("issues", [])} if old_path.exists() else set()

    updates = {}
    for p in sorted((DATA / "updates").glob("KB*.json")):
        u = json.loads(p.read_text(encoding="utf-8"))
        vers = [v for v in u.get("versions", {}) if v.startswith(("win11", "server"))]
        if u.get("month") in recent and vers:
            updates[u["kb"]] = {"month": u["month"], "versions": vers}
    print(f"Reading Microsoft's pages for {len(updates)} updates from {', '.join(sorted(recent))}")

    issues, unreadable, articles = {}, [], {}   # articles: url -> {"title", "kbs": set()}
    for kb, u in sorted(updates.items()):
        url = f"{SITE}/help/{kb[2:]}"
        page = fetch(url)
        if not page:
            unreadable.append(url)
            continue
        # 1. "Known issues in this update": <details><summary>Title</summary>…</details>
        for summ, body in re.findall(r"<details>\s*<summary>(.*?)</summary>(.*?)</details>", section(page, "known-issues-in-this-update"), re.S):
            title = plain(summ)
            st, fixed_by = status_of(plain(body))
            if not title or st == "fixed" or already_known(title, keywords(plain(body))):
                continue   # already on Patchmap (maybe under another title), or Microsoft says it's fixed
            key = "msk-" + norm(title).replace(" ", "-")[:60]
            e = issues.setdefault(key, {
                "id": key, "origin": "microsoft", "title": title, "summary": "", "areas": tag(title + " " + plain(body)[:600]),
                "months": [], "versions": [], "status": st, "ms_status": "Listed on the update's page", "checked": today,
                "sources": [{"name": f"Microsoft: {kb} known issues", "url": url + "#known-issues-in-this-update"}],
                "keywords": keywords(plain(body)), "by_version": {}, "found_on": "update page",
            })
            if u["month"] not in e["months"]:
                e["months"].append(u["month"])
            for v in u["versions"]:
                if v not in e["versions"]:
                    e["versions"].append(v)
                pv = e["by_version"].setdefault(v, {"caused_by": [], "fixed_by": [], "url": e["sources"][0]["url"]})
                pv["fixed_by"] = sorted(set(pv["fixed_by"]) | set(fixed_by))   # started-by is unknown: the problem may be older than this update
        # 2. Microsoft articles this update page links to (e.g. KB5135557)
        for href, label in re.findall(r'href="(/en-us/(?:help/\d+|topic/[^"#]+))"[^>]*>([^<]{3,160})</a>', page):
            if re.fullmatch(r"/en-us/help/(\d+)", href) and "KB" + href.rsplit("/", 1)[1] in updates:
                continue   # another update page, already read
            a = articles.setdefault(SITE + href, {"title": plain(label), "kbs": set()})
            a["kbs"].add(kb)
        time.sleep(PAUSE)

    print(f"Following {min(len(articles), MAX_ARTICLES)} linked Microsoft articles")
    for url, a in list(articles.items())[:MAX_ARTICLES]:
        time.sleep(PAUSE)
        page = fetch(url)
        if not page:
            unreadable.append(url)
            continue
        h1 = re.search(r"<h1[^>]*>(.*?)</h1>", page, re.S)
        art_title = plain(h1.group(1)) if h1 else a["title"]
        if re.search(r"KB\d{6,7}.*OS Build|update history", art_title, re.I):
            continue   # another update page or an update-history list, not an article (their problems come via release health)
        sec = section(page, "known-issues?")
        if not sec:
            continue
        title = f"{art_title} (known issue)"
        if norm(title) in have or norm(art_title) in have:
            continue
        txt = plain(sec)
        st, fixed_by = status_of(txt)
        kb_num = re.search(r"KB ID:\s*(\d{6,7})", plain(page))
        art_kb = "KB" + kb_num.group(1) if kb_num else ""
        # registry value names the article introduces (its h3 headings that look like setting names)
        settings = [plain(x) for x in re.findall(r"<h3[^>]*>(.*?)</h3>", page, re.S) if re.fullmatch(r"[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+){2,}", plain(x))]   # CamelCase setting names like ClientAllowUnsignedNtlm
        key = "msa-" + (art_kb[2:] if art_kb else norm(art_title).replace(" ", "-")[:50])
        vers = sorted({v for k in a["kbs"] for v in updates[k]["versions"]})
        e = issues[key] = {
            "id": key, "origin": "microsoft", "title": title, "summary": "", "areas": tag(art_title + " " + txt[:600]),
            "months": sorted({updates[k]["month"] for k in a["kbs"]}), "versions": vers, "status": st,
            "ms_status": "Listed in a Microsoft article", "checked": today,
            "sources": [{"name": f"Microsoft: {art_title}" + (f" ({art_kb})" if art_kb else ""), "url": url}],
            "keywords": keywords(txt, [art_kb] + settings if art_kb else settings),
            "by_version": {}, "found_on": "linked article",
        }
        for v in vers:
            caused = sorted(k for k in a["kbs"] if v in updates[k]["versions"])   # the updates that brought the change
            e["by_version"][v] = {"caused_by": caused, "fixed_by": fixed_by, "url": url + "#known-issue"}
        time.sleep(PAUSE)

    # A page that couldn't be read this week keeps last week's findings, so a busy day doesn't make problems vanish
    if old_path.exists() and unreadable:
        for i in json.loads(old_path.read_text(encoding="utf-8")).get("issues", []):
            if i["id"] not in issues and any(s["url"].split("#")[0] in unreadable for s in i.get("sources", [])):
                issues[i["id"]] = i
    out = sorted(issues.values(), key=lambda i: i["id"])
    old_path.write_text(json.dumps({
        "about": "Collected by scripts/fetch_kb_articles.py from Microsoft's update pages and the Microsoft articles they link to: "
                 "problems that aren't on the release health pages. Titles, codes and links only; follow the links for Microsoft's details.",
        "checked": today, "pages_unreadable": unreadable, "issues": out,
    }, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Done: {len(out)} problems -> data/kb_articles.json ({len(unreadable)} pages couldn't be read)")

    # The weekly note: only when something is new, or pages couldn't be read
    new = [i for i in out if i["id"] not in old_ids]
    note = CACHE / "new_problems.md"
    CACHE.mkdir(exist_ok=True)
    if new or unreadable:
        lines = [f"Patchmap's weekly check of Microsoft's update pages ({today}).", ""]
        if new:
            lines += [f"**{len(new)} new problem{'s' if len(new) > 1 else ''}** found (now on Patchmap automatically):", ""]
            lines += [f"- {i['title']} ({', '.join(i['versions'])}) [Microsoft's page]({i['sources'][0]['url']})" for i in new]
            lines += [""]
        if unreadable:
            lines += [f"**{len(unreadable)} page{'s' if len(unreadable) > 1 else ''} couldn't be read** (Microsoft's site was busy or changed layout):", ""]
            lines += [f"- {u}" for u in unreadable] + [""]
        lines += ["Nothing to do unless something looks wrong. This note is created by scripts/fetch_kb_articles.py."]
        note.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"Wrote {note.relative_to(ROOT)} ({len(new)} new, {len(unreadable)} unreadable)")
    elif note.exists():
        note.unlink()


if __name__ == "__main__":
    main()
