"""
Verilay Patchmap - lightweight frontend regression test.

What it does (plain English):
  Serves this folder on a local web address, opens Patchmap in a headless browser (no window) and goes
  through the main features: each product, a KB search, build lookup, compare, date search, error search,
  a broken link, Compare / Clear all buttons, dark mode, the About page and an update page.
  It fails if any JavaScript error appears, if a Patchmap file fails to load, or if a feature doesn't show
  what it should. The examples are picked from the current data, so the weekly refresh doesn't break it.
  Outside addresses (Cloudflare analytics, Microsoft links) are blocked, so it never depends on the internet.

Run (from the patchmap folder):
    py -m pip install playwright
    py tests\\test_frontend.py                  (uses the Edge browser already on Windows)
On GitHub it uses Playwright's own Chromium (PATCHMAP_BROWSER=chromium).
Exit code 0 = all good; 1 = something broke (each problem is listed).
"""

import functools
import http.server
import json
import os
import re
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
MON = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()
failures = []


def j(rel):
    return json.loads((DATA / rel).read_text(encoding="utf-8"))


def serve():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass
    handler = functools.partial(Quiet, directory=str(ROOT))
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"


def examples():
    """Pick test inputs from the current data."""
    index = j("index.json")
    ver = "win11-25h2" if "win11-25h2" in index["scope"] else index["scope"][0]
    vf = j(f"versions/{ver}.json")
    latest = vf["months"][0]
    kb = next(u["kb"] for u in latest["updates"] if re.fullmatch(r"KB\d+", u["kb"]))
    builds = [b for b in j("builds.json") if b["version"] == ver and b["build"].startswith("10.0.")]
    major = max(int(b["build"].split(".")[2]) for b in builds)
    same = sorted({b["build"] for b in builds if int(b["build"].split(".")[2]) == major}, key=lambda b: int(b.split(".")[3]))
    rel = j("release_info.json")
    extra = [x for x in rel.get("extra", []) if x["version"] == ver]
    day = extra[-1]["released"] if extra else latest["released"]
    y, m, d = day.split("-")
    problems = j("known_issues.json")["issues"] + j("release_health.json")["issues"] + j("kb_articles.json")["issues"]
    coded = []
    for p in problems:
        code = re.search(r"0x[0-9A-Fa-f]{2,8}", p["title"])
        if code and p["status"] != "fixed" and p["versions"]:
            coded.append((p["versions"][0], code.group(0), p))
    return {"scope": index["scope"], "ver": ver, "kb": kb, "build": same[-1].removeprefix("10.0."),
            "older": same[0].removeprefix("10.0."), "day": f"{int(d)} {MON[int(m) - 1]}", "coded": coded}


def main():
    srv, base = serve()
    ex = examples()
    browser_name = os.environ.get("PATCHMAP_BROWSER", "msedge")
    with sync_playwright() as p:
        browser = p.chromium.launch(channel=None if browser_name == "chromium" else browser_name)
        page = browser.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(f"JavaScript error: {e}"))
        # console errors from Patchmap's own files only (blocked outside addresses also log "failed to load")
        page.on("console", lambda m: m.type == "error" and (m.location or {}).get("url", base).startswith(base)
                and errors.append(f"console error: {m.text}"))
        page.on("response", lambda r: r.url.startswith(base) and r.status >= 400 and errors.append(f"{r.status} {r.url[len(base):]}"))
        # never reach the internet: analytics, fonts, Microsoft links
        page.route(re.compile(r"^(?!" + re.escape(base) + ").*"), lambda route: route.abort())

        def step(name, hash_, expect=None, where="#results", absent=None):
            errors.clear()
            page.goto(f"{base}/#" + hash_ if hash_ is not None else base + "/")
            page.reload()   # a fresh load each time, like opening a shared link
            try:
                page.wait_for_function("() => { const m = document.getElementById('months');"
                                       " return m && !/Loading/.test(m.innerText) || document.getElementById('results').innerText.trim(); }",
                                       timeout=15000)
                page.wait_for_timeout(300)
            except Exception:
                failures.append(f"{name}: page never finished loading")
                return
            text = page.inner_text(where)
            if expect and not re.search(expect, text, re.I):
                failures.append(f"{name}: expected /{expect}/ in {where}, got: {text[:160]!r}")
            if absent and re.search(absent, text, re.I):
                failures.append(f"{name}: didn't expect /{absent}/ in {where}")
            for e in errors:
                failures.append(f"{name}: {e}")
            print(("ok   " if not any(f.startswith(name + ":") for f in failures) else "FAIL ") + name)

        v = ex["ver"]
        step("home page", None, r"\w", where="#months")
        for s in ex["scope"]:
            step(f"product {s}", f"v={s}", r"20\d\d", where="#months")
        step("unknown product in link", "v=no-such-version", r"20\d\d", where="#months")
        step("KB search", f"v={v}&q={ex['kb']}", re.escape(ex["kb"]))
        step("build lookup (Build box)", f"v={v}&b={ex['build']}", re.escape(ex["build"]), where="body")
        step("Build box + search", f"v={v}&b={ex['build']}&q=print", "Your build", where="#buildctx")
        step("build typed in search", f"v={v}&q={ex['build']}", re.escape(ex["build"]))
        step("compare two builds", f"v={v}&q={ex['older']}%20to%20{ex['build']}", r"Compare builds")
        step("date search", f"v={v}&q={ex['day'].replace(' ', '%20')}", r"released on")
        step("month search", f"v={v}&q=November", r"Windows updates in")
        step("area", f"v={v}&a=print", r"Printing", where="#results")
        step("nothing found", f"v={v}&q=zzqqzz", r"Nothing matches")
        # short names: "iis" must also find fixes Microsoft titles "Internet Information Services"
        long_iis = [(s, f["cve"]) for s in ex["scope"] for mo in j(f"versions/{s}.json")["months"]
                    for a in mo["areas"].values() for c, fx in a["components"].items() for f in fx
                    if "internet information services" in (c + f["title"]).lower() and "iis" not in (c + f["title"]).lower()]
        if long_iis:
            step("short name search (iis)", f"v={long_iis[0][0]}&q=iis", re.escape(long_iis[0][1]))
        labels = {"microsoft": "Confirmed by Microsoft", "reported": "Reported, not confirmed", "inferred": "Patchmap's inference"}
        seen = set()
        for ver_, code, prob in ex["coded"]:
            ev = prob.get("evidence") or ("microsoft" if prob.get("origin") == "microsoft" else "reported")
            if ev in seen:
                continue
            seen.add(ev)
            step(f"error search {code} ({ev})", f"v={ver_}&q={code}", re.escape(labels[ev]), where="body")

        # buttons: Compare opens its bar and closes it again, Clear all goes back to the start
        errors.clear()
        page.goto(f"{base}/#v={v}&q={ex['kb']}")
        page.reload()
        page.wait_for_selector("#results .issue", timeout=15000)
        if page.is_visible("#clearall"):
            page.click("#clearall")
            page.wait_for_timeout(300)
            if page.input_value("#q") or page.inner_text("#results").strip():
                failures.append("Clear all: the search wasn't cleared")
        else:
            failures.append("Clear all: button not shown while a search is on screen")
        page.click("#cmpbtn")
        if page.is_hidden("#cmpbar"):
            failures.append("Compare button: the compare bar didn't open")
        page.click("#cmpbtn")
        page.wait_for_timeout(200)
        if page.is_visible("#cmpbar"):
            failures.append("Compare button: clicking it again didn't close the compare bar")
        page.click("#theme")
        if page.get_attribute("html", "data-theme") != "dark":
            failures.append("Dark mode button: didn't switch to dark")
        page.click("#theme")
        for e in errors:
            failures.append(f"buttons: {e}")
        print("ok   buttons (Compare open/close, Clear all, dark mode)" if not any(f.startswith(("Compare", "Clear", "Dark", "buttons")) for f in failures) else "FAIL buttons")

        # About page and a generated update page (only if build_pages.py has run)
        for name, path, expect in [("About page", "/about.html", "Confirmed by Microsoft"),
                                   ("update page", f"/kb/{ex['kb']}/", ex["kb"])]:
            if path.startswith("/kb/") and not (ROOT / "kb" / ex["kb"] / "index.html").exists():
                print(f"skip {name} (pages not built)")
                continue
            errors.clear()
            page.goto(base + path)
            page.wait_for_timeout(500)
            if expect not in page.inner_text("body"):
                failures.append(f"{name}: {expect!r} not on the page")
            for e in errors:
                failures.append(f"{name}: {e}")
            print(("ok   " if not any(f.startswith(name) for f in failures) else "FAIL ") + name)
        browser.close()
    srv.shutdown()
    if failures:
        print(f"\n{len(failures)} problem(s):")
        for f in failures:
            print("  -", f)
        return 1
    print("\nFrontend checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
