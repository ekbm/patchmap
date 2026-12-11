// Verilay Patchmap v0.1: reads data/*.json and draws the step-by-step drill-down.
const state = { ver: "server-2022", q: "", area: "", data: null, tags: {}, issues: [] };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Escaped, because month names go straight into the page in several places (Verilay scan, 17 Nov 2026).
const monthName = (id) => { const [y, m] = String(id).split("-"); return esc(`${({Jan:"January",Feb:"February",Mar:"March",Apr:"April",May:"May",Jun:"June",Jul:"July",Aug:"August",Sep:"September",Oct:"October",Nov:"November",Dec:"December"})[m] || m} ${y}`); };
const label = (tag) => (state.tags[tag] && state.tags[tag].label) || (tag === "other" ? "Other" : tag);
const getJSON = (p) => fetch(p).then((r) => { if (!r.ok) throw new Error(p); return r.json(); });

function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  // A link that names a version wins; otherwise open on the version this browser used last.
  let last = ""; try { last = localStorage.getItem("pm-ver") || ""; } catch (e) {}
  if (h.get("v") || last) state.ver = h.get("v") || last;
  state.q = h.get("q") || "";
  state.area = h.get("a") || "";
  state.build = h.get("b") || "";   // the device's build (Build box): kept apart from the search, so both can be used together
}
function writeHash() {
  const h = new URLSearchParams();
  h.set("v", state.ver);
  if (state.build) h.set("b", state.build);
  if (state.q) h.set("q", state.q);
  if (state.area) h.set("a", state.area);
  history.replaceState(null, "", "#" + h.toString());
  try { localStorage.setItem("pm-ver", state.ver); } catch (e) {}
}

function setupTheme() {
  const btn = $("theme");
  const show = () => { btn.textContent = document.documentElement.dataset.theme === "dark" ? "Light" : "Dark"; };
  btn.onclick = () => {
    const dark = document.documentElement.dataset.theme !== "dark";
    if (dark) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem("pm-theme", dark ? "dark" : "light"); } catch (e) {}
    show();
  };
  show();
}

async function init() {
  setupTheme();
  readHash();
  // Ask for every file at once (not one after another), and fill the version box
  // as soon as the small version list arrives, so it isn't blank while the rest loads.
  const indexP = getJSON("data/index.json");
  indexP.then((index) => {
    const sel = $("ver");
    sel.innerHTML = index.scope.map((v) => `<option value="${esc(v)}">${esc(index.labels[v])}</option>`).join("");
    sel.value = index.scope.includes(state.ver) ? state.ver : index.scope[0];
  }).catch(() => {});
  const [index, tags, issues, ms, builds, files, kbinfo, hotpatch, tshoot, kev, msArticles, rel] = await Promise.all([
    indexP, getJSON("data/area_tags.json"), getJSON("data/known_issues.json"),
    getJSON("data/release_health.json").catch(() => ({ issues: [] })),
    getJSON("data/builds.json").catch(() => []),
    getJSON("data/files/index.json").catch(() => ({})),
    getJSON("data/kb_titles.json").catch(() => ({})),
    getJSON("data/files/hotpatch_index.json").catch(() => ({})),
    getJSON("data/troubleshooting.json").catch(() => null),
    getJSON("data/kev.json").catch(() => ({})),
    getJSON("data/kb_articles.json").catch(() => ({ issues: [] })),
    getJSON("data/release_info.json").catch(() => ({ dates: {}, extra: [] })),
  ]);
  Object.assign(state, { files, kbinfo, hotpatch, tshoot, kev });
  state.tags = tags.tags;
  // hand-written problems + release health + problems found on Microsoft's update pages and linked articles
  state.issues = issues.issues.concat(ms.issues, msArticles.issues || []);
  // Real release dates (Microsoft's release information pages): the security data only gives each month's Patch Tuesday.
  // Updates without security fixes (optional previews, some out-of-band fixes) join the list too, so build lookup,
  // compare, the month view and date search know them.
  state.reldates = rel.dates || {};
  const KIND_TYPE = { preview: "Preview, optional", "out-of-band": "Out-of-band", hotpatch: "Hotpatch", standard: "Update" };
  state.builds = builds.map((x) => Object.assign({}, x, { released: relDate(x.kb, x.build) || x.released, dated: !!relDate(x.kb, x.build) }))
    .concat((rel.extra || []).map((x) => ({ version: x.version, kb: x.kb, build: x.build, month: x.month, released: x.released,
      dated: true, type: KIND_TYPE[x.kind] || "Update", extra: true })));
  state.labels = index.labels;
  state.scope = index.scope;
  state.generated = index.generated;
  $("gen").textContent = `Data updated ${index.generated}.`;
  // Same date, near the top where people actually see it: "Data updated 18 Nov 2026 · refreshed every Wednesday"
  const g = String(index.generated || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  // more than 9 days old = a weekly refresh was missed: say so instead of looking fresh
  const stale = g && (Date.now() - Date.UTC(+g[1], +g[2] - 1, +g[3])) / 864e5 > 9;
  if (g) $("gentop").innerHTML = `<span class="freshbadge${stale ? " stale" : ""}"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="8" cy="8" r="6.5"/><path d="M8 4.5V8l2.5 1.5"/></svg>` +
    `<span><b>Data updated ${+g[3]} ${"Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[+g[2] - 1]} ${g[1]}</b> · ${stale ? "may be out of date: the weekly refresh is late" : "refreshed every Wednesday"}</span></span>`;
  const sel = $("ver");
  sel.innerHTML = index.scope.map((v) => `<option value="${esc(v)}">${esc(index.labels[v])}</option>`).join("");
  if (!index.scope.includes(state.ver)) state.ver = index.scope[0];
  sel.value = state.ver;
  sel.onchange = () => {
    state.ver = sel.value;
    state.build = "";   // a build belongs to its version
    // a build comparison belongs to the old version: clear it, or it would switch the version straight back
    if (parseBuildPair(state.q)) { state.q = ""; q.value = ""; }
    load();
  };
  const q = $("q");
  q.value = state.q;
  let t;
  q.oninput = () => { clearTimeout(t); t = setTimeout(() => { state.q = q.value.trim(); render(); }, 200); };
  setupSuggest();
  // The Build box is its own filter: it no longer fills the search box, so you can pick a build AND search an error
  $("bld").onchange = () => {
    state.build = $("bld").value;
    if (parseBuild(state.q) && !parseBuildPair(state.q)) { state.q = ""; $("q").value = ""; }   // an old typed build would clash
    render();
  };
  window.addEventListener("hashchange", () => { readHash(); sel.value = state.ver; q.value = state.q; load(); });
  await load();
}

async function load() {
  // a link or saved choice naming a version Patchmap doesn't have (old, mistyped) opens the first version instead
  if (state.scope && !state.scope.includes(state.ver)) { state.ver = state.scope[0]; $("ver").value = state.ver; }
  $("months").innerHTML = '<p class="muted">Loading…</p>';
  try { state.data = await getJSON(`data/versions/${state.ver}.json`); }
  catch (e) { $("months").innerHTML = '<p class="muted">This version\'s data couldn\'t be loaded. Refresh the page to try again.</p>'; return; }
  fillBuilds();
  render();
}

// The compare bar's drop-downs: Windows builds for the version on screen, newest first. Only builds of the version's
// own build series (e.g. 26200 for 25H2), so an odd build listed under the wrong version can't be picked.
function fillCompare(run) {
  const bar = $("cmpbar");
  if (!bar || bar.hidden) return;
  const ca = $("cmpa"), cb = $("cmpb");
  const key = (b) => b.split(".").map(Number);
  let wb = state.builds.filter((x) => x.version === state.ver && /^10\.0\./.test(x.build));
  const major = wb.length ? key(wb.reduce((m, x) => (key(x.build)[3] > key(m.build)[3] ? x : m)).build)[2] : 0;
  const seen = new Set();
  wb = wb.filter((x) => key(x.build)[2] === major && !seen.has(x.build) && seen.add(x.build)).sort((x, y) => key(y.build)[3] - key(x.build)[3]);
  bar.dataset.ver = state.ver;
  if (wb.length < 2) {
    ca.innerHTML = cb.innerHTML = '<option value="">Compare works for Windows versions</option>';
    ca.disabled = cb.disabled = true;
    return;
  }
  ca.disabled = cb.disabled = false;
  const kind = (kb) => kindLabel(kb) || ({ standard: "Full update", "out-of-band": "Out-of-band" })[kbKind(kb)] || "Update";
  const mon = (mid) => { const [y, m] = mid.split("-"); return `${m} ${y}`; };
  const opt = (x) => { const s = x.build.replace(/^10\.0\./, ""); return `<option value="${esc(s)}">${esc(s)} · ${esc(x.kb)} · ${esc(mon(x.month))} · ${esc(kind(x.kb))}</option>`; };
  ca.innerHTML = cb.innerHTML = wb.map(opt).join("");
  // start with a recent build and the newest one, unless the search already holds a pair
  const pair = parseBuildPair(state.q || "");
  const has = (v) => wb.some((x) => x.build.endsWith(v));
  if (pair && has(pair[0].text) && has(pair[1].text)) { ca.value = pair[0].text.replace(/^10\.0\./, ""); cb.value = pair[1].text.replace(/^10\.0\./, ""); }
  else { ca.selectedIndex = Math.min(3, wb.length - 1); cb.selectedIndex = 0; if (run) { $("q").value = `${ca.value} to ${cb.value}`; state.q = $("q").value; render(); } }
}

function render() {
  // the compare bar only stays open while the search holds a comparison (typing or picking something else closes it)
  if ($("cmpbar") && !$("cmpbar").hidden && $("cmpbar").dataset.ver === state.ver && !parseBuildPair(state.q)) closeCompare();
  if ($("cmpbar") && !$("cmpbar").hidden && $("cmpbar").dataset.ver !== state.ver) fillCompare(true);
  if ($("clearall")) $("clearall").hidden = !(state.q || state.area || state.build || sg.mode || ($("cmpbar") && !$("cmpbar").hidden));
  writeHash();
  syncBuildMenu();
  renderChips();
  renderIssues();
  const pair = parseBuildPair(state.q);
  if (pair) $("buildctx").innerHTML = "";
  if (pair) {
    const [h1, h2] = [findBuild(pair[0]), findBuild(pair[1])];
    if (h1 && h2 && h1.version === h2.version && h1.version !== state.ver) { state.ver = h1.version; $("ver").value = h1.version; load(); return; }
    $("issues").innerHTML = "";
    const res = compareCard(pair, h1, h2);
    $("results").innerHTML = res.html;
    $("results").querySelectorAll("button[data-a]").forEach((x) => (x.onclick = () => { state.area = state.area === x.dataset.a ? "" : x.dataset.a; render(); }));
    if (res.months) renderMonths(res.months); else $("months").innerHTML = "";
    return;
  }
  // A build typed into the search: if it's one of this version's listed builds, move it to the Build box (frees the search)
  const dq = !pair && parseDateQ(state.q);
  if (dq) {
    $("buildctx").innerHTML = ""; $("issues").innerHTML = ""; $("months").innerHTML = "";
    $("results").innerHTML = dateCard(dq);
    return;
  }
  const typed = parseBuild(state.q);
  if (typed && $("bld") && [...$("bld").options].some((o) => o.value === typed.text)) {
    state.build = typed.text; state.q = ""; $("q").value = ""; render(); return;
  }
  const dev = state.build ? parseBuild(state.build) : null;
  $("buildctx").innerHTML = dev && state.q ? buildContext(dev) : "";
  if (dev && !state.q) {
    $("issues").innerHTML = "";
    $("results").innerHTML = buildCard(dev, findBuild(dev));
    renderMonths();
    return;
  }
  const b = typed;
  if (b) {
    const hit = findBuild(b);
    if (hit && hit.version !== state.ver) { state.ver = hit.version; $("ver").value = hit.version; load(); return; }
    $("issues").innerHTML = "";
    $("results").innerHTML = buildCard(b, hit);
    renderMonths();
    return;
  }
  if (/^[\w.-]+\.(dll|exe|sys|cpl|drv|ocx|efi|mui|winmd)$/i.test(state.q)) {
    $("issues").innerHTML = ""; $("months").innerHTML = "";
    const name = state.q.toLowerCase();
    $("results").innerHTML = '<p class="muted">Loading file history…</p>';
    loadNames().then(() => fileHistory(name)).then((h) => { if (state.q.toLowerCase() === name) $("results").innerHTML = h; });
    return;
  }
  const kbq = /^kb\d{6,7}$/i.test(state.q) ? state.q.toUpperCase() : null;
  if (kbq && !state.builds.some((x) => x.kb === kbq && x.version === state.ver)) {
    const other = state.builds.find((x) => x.kb === kbq);
    if (other) { state.ver = other.version; $("ver").value = other.version; load(); return; }
  }
  if (state.q.length >= 2) { $("issues").innerHTML = ""; renderSearch(); $("months").innerHTML = ""; }
  else { $("results").innerHTML = state.area ? areaCard(state.area) : ""; renderMonths(); if (state.area) loadNames().then(() => { if (state.area && !state.q) $("results").innerHTML = areaCard(state.area); }); }
}

// ---- Build menu: pick a build of the chosen Windows version ----
function fillBuilds() {
  const sel = $("bld"), field = $("bldfield");
  const list = state.builds.filter((x) => x.version === state.ver && x.build.startsWith("10.0."));
  if (!list.length) { field.hidden = true; sel.innerHTML = ""; return; }   // Exchange, SQL Server, Microsoft 365: no Windows builds
  field.hidden = false;
  const byBuild = new Map();
  for (const x of list) (byBuild.get(x.build) || byBuild.set(x.build, []).get(x.build)).push(x);
  const builds = [...byBuild.keys()].sort((a, b) => bparts(b)[3] - bparts(a)[3]);
  sel.innerHTML = `<option value="">All builds</option>` + builds.map((b) => {
    const xs = byBuild.get(b);
    const kbs = xs.map((x) => x.kb + (kindLabel(x.kb) ? " · " + kindLabel(x.kb) : "")).join(", ");
    return `<option value="${esc(b)}">${esc(b.replace(/^10\.0\./, ""))} · ${esc(kbs)} · ${esc(monthName(xs[0].month))}</option>`;
  }).join("");
  syncBuildMenu();
}
function syncBuildMenu() {
  const sel = $("bld");
  if (!sel || !sel.options.length) return;
  // links may carry the short form people see in winver (26200.9974) as well as 10.0.26200.9974
  const want = /^\d{5}\.\d+$/.test(state.build || "") ? "10.0." + state.build : state.build || "";
  sel.value = [...sel.options].some((o) => o.value === want) ? want : "";
  if (sel.value) state.build = sel.value;
  if (state.build && sel.value !== state.build) state.build = "";   // not a build of this version
}

// ---- Build number lookup (R1) ----
// Accepts 10.0.20348.5870, 20348.5870 or "OS Build 20348.5870".
function parseBuild(q) {
  const m = String(q).toLowerCase().replace(/^os\s*build\s*/, "").match(/^(?:10\.0\.)?(\d{5})\.(\d{1,5})$/);
  return m ? { major: +m[1], rev: +m[2], text: `10.0.${m[1]}.${m[2]}` } : null;
}
const bparts = (s) => s.split(".").map(Number);
function findBuild(b) {
  const same = state.builds.filter((x) => x.build.startsWith("10.0.") && bparts(x.build)[2] === b.major);
  if (!same.length) return null;
  // Several versions can share a build family (e.g. 26100): pick the one whose builds are closest.
  const byVer = {};
  same.forEach((x) => (byVer[x.version] = byVer[x.version] || []).push(x));
  let best = null;
  for (const [ver, list] of Object.entries(byVer)) {
    list.sort((a, c) => bparts(a.build)[3] - bparts(c.build)[3]);
    const dist = Math.min(...list.map((x) => Math.abs(bparts(x.build)[3] - b.rev)));
    if (!best || dist < best.dist) best = { version: ver, list, dist };
  }
  const list = best.list;
  const exact = list.filter((x) => bparts(x.build)[3] === b.rev);
  const earlier = list.filter((x) => bparts(x.build)[3] < b.rev);
  const later = list.filter((x) => bparts(x.build)[3] > b.rev);
  return { version: best.version, exact, nearest: earlier[earlier.length - 1] || null, later, list };
}
// ---- Compare two builds (R2) ----
// Accepts "20348.5622 to 20348.5870", "... vs ...", "... -> ...", or two builds separated by a space or comma.
function parseBuildPair(q) {
  const parts = String(q).toLowerCase().replace(/os\s*build\s*/g, "").split(/\s*(?:\bto\b|\bvs\.?|->|→|,|\s)\s*/).filter(Boolean);
  if (parts.length !== 2) return null;
  // KB numbers work too ("KB5122882 to KB5131090"): turn each into its Windows build number.
  const isKb = (p) => /^kb\d{6,7}$/.test(p);
  if (isKb(parts[0]) || isKb(parts[1])) {
    const vers = (p) => isKb(p) ? state.builds.filter((x) => x.kb.toLowerCase() === p && x.build.startsWith("10.0.")).map((x) => x.version) : null;
    const va = vers(parts[0]), vb = vers(parts[1]);
    // pick a Windows version both have (prefer the one on screen), e.g. Windows 11 updates cover 3 versions
    const common = (va || vb || []).filter((v) => (!va || va.includes(v)) && (!vb || vb.includes(v)));
    const ver = common.includes(state.ver) ? state.ver : common[0];
    const toBuild = (p) => {
      if (!isKb(p)) return parseBuild(p);
      const hit = state.builds.find((x) => x.kb.toLowerCase() === p && x.version === ver);
      return hit ? Object.assign(parseBuild(hit.build), { kb: p.toUpperCase() }) : { major: 0, rev: 0, text: p.toUpperCase(), kb: p.toUpperCase() };
    };
    return [toBuild(parts[0]), toBuild(parts[1])];
  }
  const a = parseBuild(parts[0]), b = parseBuild(parts[1]);
  return a && b ? [a, b] : null;
}
function refOf(hit) { return hit.exact[0] || hit.nearest; }
function compareCard(pair, h1, h2) {
  const card = (title, body) => `<div class="issue build"><span class="pill src">Compare builds</span><span class="it">${title}</span>${body}</div>`;
  if (!h1 || !h2) {
    const bad = (!h1 ? pair[0] : pair[1]).text;
    const help = /^KB/.test(bad)
      ? `Comparing by KB works for Windows updates Patchmap lists (last 12 months), and both updates must be for the same Windows version. Check the KB numbers, or compare build numbers instead (run <code>winver</code>).`
      : `Check the number with <code>winver</code>. Patchmap covers ${Object.values(state.labels).map(esc).join(", ")}.`;
    return { html: card(`Can't compare: Patchmap can't match ${esc(bad)}`, `<div class="is">${help}</div>`) };
  }
  if (h1.version !== h2.version) return { html: card("These builds are different Windows versions", `<div>${esc(pair[0].text)} is ${esc(state.labels[h1.version])}; ${esc(pair[1].text)} is ${esc(state.labels[h2.version])}. Compare two builds of the same version.</div>`) };
  let [a, b, ha, hb] = [pair[0], pair[1], h1, h2];
  let swapped = "";
  if (a.rev > b.rev) { [a, b, ha, hb] = [b, a, h2, h1]; swapped = `<div class="is">Put in order: older build first.</div>`; }
  const vlabel = state.labels[ha.version];
  if (a.rev === b.rev) return { html: card(`Both are build ${esc(a.text)} (${esc(vlabel)})`, `<div>Same build, so the same updates and fixes. If one machine misbehaves, the difference isn't the Windows update.</div>`) };
  const months = state.data.months.map((m) => m.month);
  const ra = refOf(ha), rb = refOf(hb);
  const ia = ra ? months.indexOf(ra.month) : months.length;   // older build's month (bigger index = older)
  const ib = rb ? months.indexOf(rb.month) : months.length;
  const between = state.data.months.filter((m, i) => i < ia && i >= ib); // months after A, up to and including B
  const ups = ha.list.filter((x) => { const r = bparts(x.build)[3]; return r > a.rev && r <= b.rev; });
  const desc = (h, x, ref) => h.exact.length ? `${ref.kb}, ${monthName(ref.month)}` : ref ? `not a listed update; after ${ref.kb} (${monthName(ref.month)})` : "older than 12 months";
  const fixes = between.reduce((n, m) => n + m.fix_count, 0);
  const areaTotals = {};
  between.forEach((m) => Object.entries(m.areas).forEach(([t, a2]) => (areaTotals[t] = (areaTotals[t] || 0) + a2.count)));
  const areas = Object.entries(areaTotals).sort((x, y) => y[1] - x[1])
    .map(([t, n]) => `<button class="chip" data-a="${esc(t)}">${esc(label(t))} ${n}</button>`).join(" ");
  // Problems that started in between: by month, plus any Microsoft ties to one of the updates in between
  const upKbs = [...new Set(ups.map((x) => x.kb))];
  const pv = (i) => (i.by_version && i.by_version[state.ver]) || {};
  const seenP = new Set();
  const problems = between.flatMap((m) => issuesFor(m.month))
    .concat(state.issues.filter((i) => (pv(i).caused_by || []).some((k) => upKbs.includes(k))))
    .filter((i) => !seenP.has(i.id) && seenP.add(i.id));
  const notFixed = problems.filter((i) => i.status === "open").length;
  const prob = problems.length
    ? `<div><b>${problems.length} known problem${problems.length > 1 ? "s" : ""}</b> started in between (${notFixed} not fixed yet): ` +
      problems.map((i) => `${esc(i.title)} <span class="pill ${esc(i.status)}">${esc(STATUS_LABEL[i.status] || i.status)}</span>`).join("; ") + `</div>`
    : `<div>No known problems started in between.</div>`;
  // Problems Microsoft says an update in between fixed: the newer build has the fix, the older one doesn't
  const fixedP = state.issues.filter((i) => (pv(i).fixed_by || []).some((k) => upKbs.includes(k)));
  const fixedLine = fixedP.length
    ? `<div><b>${fixedP.length} known problem${fixedP.length > 1 ? "s" : ""} fixed</b> in between (Microsoft says): ` +
      fixedP.map((i) => `${esc(i.title)} <span class="is">(fixed by ${esc((pv(i).fixed_by || []).filter((k) => upKbs.includes(k)).join(", "))})</span>`).join("; ") + `</div>`
    : "";
  // Each update in between, with its type and a link to its page
  const upList = upKbs.map((k) => {
    const x = ups.find((u) => u.kb === k);
    return `<li><b>${esc(k)}</b> · build ${esc(x.build.replace(/^10\.0\./, ""))} · ${x.dated ? "released " + esc(niceDate(x.released)) + " · " : ""}${updateType(x)}` +
      (state.builds.some((y) => y.kb === k) ? ` · <a href="/kb/${esc(k)}/">Details ›</a>` : "") + `</li>`;
  }).join("");
  const sameMonth = !between.length && rb ? monthName(rb.month) : "";
  const body =
    `<div>Older: <b>${esc(a.text)}</b> (${esc(desc(ha, a, ra))})<br>Newer: <b>${esc(b.text)}</b> (${esc(desc(hb, b, rb))})</div>` + swapped +
    `<div><b>${upKbs.length} update${upKbs.length === 1 ? "" : "s"}</b> in between${upKbs.length ? ":" : "."}</div>` +
    (upList ? `<ul class="cmp-ups">${upList}</ul>` : "") +
    (between.length ? `<div><b>${fixes} security fixes</b> from ${between.length} month${between.length > 1 ? "s" : ""}. By area (click to filter):</div><div class="chips">${areas}</div>`
                    : `<div>Both builds are from ${esc(sameMonth || "the same month")}, so their security fixes are the same. The difference is the update${upKbs.length === 1 ? "" : "s"} above: open Details to see the files and fixes ${upKbs.length === 1 ? "it" : "each one"} changed.</div>`) +
    prob + fixedLine + (between.length ? `<div class="is">The months in between are listed below.</div>` : "");
  return { html: card(`What changed between two ${esc(vlabel)} builds`, body), months: between.length ? new Set(between.map((m) => m.month)) : null };
}

// ---- Update types and troubleshooting (hotpatch label + "Something broke?") ----
const KIND_LABEL = { hotpatch: "Hotpatch", baseline: "Baseline", "out-of-band": "Out-of-band", preview: "Preview" };
function kbKind(kb) { return ((state.kbinfo || {})[kb] || {}).kind || ""; }
function kindLabel(kb) {
  // "Baseline" only means something where hotpatching is mainstream (Windows 11, Server 2025); elsewhere it's just the monthly update
  const k = kbKind(kb);
  if (k === "baseline" && !/^(win11|server-2025)/.test(state.ver)) return "";
  return KIND_LABEL[k] || "";
}
function kbBadge(kb) { const k = kindLabel(kb); return k ? ` <span class="pill src" title="${k === "Hotpatch" ? "Patched in memory, no restart" : ""}">${k}</span>` : ""; }
function fullUpdateFor(ref, hit) {
  // the full (non-hotpatch) update for the same month and version, newest build first
  const same = hit.list.filter((x) => x.month === ref.month && x.kb !== ref.kb && kbKind(x.kb) !== "hotpatch");
  return same.sort((a, c) => bparts(c.build)[3] - bparts(a.build)[3])[0] || null;
}
function hotpatchNote(ref, hit) {
  if (kbKind(ref.kb) !== "hotpatch") return "";
  const full = fullUpdateFor(ref, hit);
  return `<div class="is">This is a <b>hotpatch</b>: Windows was patched in memory, without a restart.` +
    (full ? ` The full update for the same month is <b>${esc(full.kb)}</b> (build ${esc(full.build)}), which replaces the files on disk.` : "") + `</div>`;
}
function kbFixStats(kb, month) {
  // A fix published in an earlier month can be delivered by a later update, so look at every month.
  const seen = new Map(), areas = {};
  for (const m of state.data.months) for (const [t, a] of Object.entries(m.areas)) for (const fx of Object.values(a.components)) for (const f of fx) {
    if (!(f.kbs || []).includes(kb)) continue;
    seen.set(f.cve, f);
    areas[t] = areas[t] || new Set(); areas[t].add(f.cve);
  }
  const all = [...seen.values()];
  const crit = all.filter((f) => f.severity === "Critical").length;
  const exploited = all.filter((f) => f.exploited);
  const exAreas = {};
  for (const [t, set] of Object.entries(areas)) { const n = exploited.filter((f) => set.has(f.cve)).length; if (n && t !== "other") exAreas[t] = n; }
  return { total: seen.size, crit, exploited: exploited.length, ransomware: exploited.filter((f) => f.ransomware).length,
           likely: all.filter((f) => f.likely && !f.exploited).length, exAreas,
           areas: Object.entries(areas).map(([t, set]) => [t, set.size]).sort((a, b) => b[1] - a[1]) };
}
function exploitLine(st, kb) {
  if (!st.total) return `<div class="is">No security fixes listed for ${esc(kb)}: it's an optional preview or a non-security fix.</div>`;
  const where = Object.entries(st.exAreas).sort((a, b) => (b[0] === "print") - (a[0] === "print") || b[1] - a[1]).map(([t, n]) => `${n} in ${label(t)}`).join(", ");
  if (st.exploited) return `<div class="xp-line"><b>${st.exploited} of its ${st.total} fixes ${st.exploited === 1 ? "is" : "are"} being exploited</b>${where ? ` (${esc(where)})` : ""}${st.ransomware ? `, ${st.ransomware} used in ransomware` : ""}. Attackers are using ${st.exploited === 1 ? "this weakness" : "these weaknesses"}: don't stay without ${esc(kb)} for long.</div>`;
  return `<div class="is">None of its ${st.total} fixes are known to be exploited (Microsoft and CISA, as of ${esc(state.generated)})${st.likely ? `; Microsoft rates ${st.likely} as more likely to be exploited` : ""}.</div>`;
}
function tsList(items) { return items && items.length ? `<ul class="sw-list">${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""; }
function tshootBlock(ref) {
  const T = state.tshoot;
  if (!T || !ref) return "";
  const st = kbFixStats(ref.kb, ref.month);
  const hit = findBuild(parseBuild(ref.build));
  const full = kbKind(ref.kb) === "hotpatch" && hit ? fullUpdateFor(ref, hit) : null;
  const areaBits = st.areas.filter(([t]) => T.areas[t]).sort((x, y) => (y[0] === "print") - (x[0] === "print")).map(([t, n]) => {
    const a = T.areas[t];
    return `<details><summary><span class="l">${esc(label(t))}</span><span class="r">${n} fix${n === 1 ? "" : "es"} in this update</span></summary>` +
      `<div class="is">Where to look</div>${tsList(a.logs)}<div class="is">What to check</div>${tsList(a.checks)}` +
      (a.stopgap && a.stopgap.length ? `<div class="is">Stopgap</div>${tsList(a.stopgap)}` : "") + `</details>`;
  }).join("");
  const top = st.areas.slice(0, 4).map(([t, n]) => `${label(t)} ${n}`).join(", ");
  return `<details class="tshoot"><summary><span class="l">Something broke after ${esc(ref.kb)}?</span><span class="r">steps</span></summary>` +
    tsList(T.general) +
    (kbKind(ref.kb) === "hotpatch" ? `<p class="is"><b>Hotpatch:</b> ${esc(T.hotpatch)}${full ? ` For this machine that's <b>${esc(full.kb)}</b> (build ${esc(full.build)}).` : ""}</p>` : "") +
    `<div class="is"><b>Before removing it:</b> ${esc(ref.kb)} carries ${st.total} security fixes${st.crit ? ` (${st.crit} critical)` : ""}${top ? `, most in ${esc(top)}` : ""}.</div>` + exploitLine(st, ref.kb) +
    tsList(T.uninstall) +
    (areaBits ? `<div class="is"><b>By area</b> (open the one that's failing):</div>${areaBits}` : "") +
    `<div class="is">Searching an error code (for example 0xC1 or 0x0000011b) shows any matching guidance. Not Microsoft advice; check Microsoft's page for the update.</div></details>`;
}
function areaCard(t) {
  if (!state.tags[t] && t !== "other") return "";
  const months = state.data.months.filter((m) => m.areas[t]);
  if (!months.length) return "";
  const latest = months[0];
  const comps = {};
  for (const m of months) for (const [c, fx] of Object.entries(m.areas[t].components)) comps[c] = (comps[c] || 0) + fx.length;
  const topComps = Object.entries(comps).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const key = ["spoolsv.exe", "localspl.dll", "win32spl.dll", "kerberos.dll", "lsasrv.dll", "msv1_0.dll", "srv2.sys", "mrxsmb.sys", "rpcrt4.dll", "gdi32full.dll"];
  const files = fileNamesForVersion().filter(([, tg]) => tg.includes(t)).map(([n]) => n).sort((a, b) => key.includes(b) - key.includes(a)).slice(0, 6);
  const pats = ((state.tshoot || {}).patterns || []).filter((p) => p.area === t);
  const open = state.issues.filter((i) => i.versions.includes(state.ver) && i.areas.includes(t) && i.status !== "fixed");
  let exN = 0;
  for (const m of months) for (const fx of Object.values(m.areas[t].components)) exN += fx.filter((f) => f.exploited).length;
  return `<div class="issue build"><span class="pill src">Area</span><span class="it">${esc(label(t))} on ${esc(state.data.label)}</span>` +
    `<div>Latest: ${esc(monthName(latest.month))} (${latest.updates.map((u) => esc(u.kb) + kbBadge(u.kb)).join(", ")}): <b>${latest.areas[t].count} fixes</b>. ${months.length} of the last ${state.data.months.length} months touched this area.${exN ? ` <span class="xp-txt">${exN} exploited fix${exN > 1 ? "es" : ""} in 12 months</span> (search “exploited”).` : ""}${open.length ? ` <b>${open.length} known problem${open.length > 1 ? "s" : ""} not fixed yet.</b>` : ""}</div>` +
    jumpsRow([
      ["Parts of Windows", topComps.map(([c, n]) => jl({ q: c, a: t }, `${c.replace(/^Windows /, "")} ${n}`))],
      ["Files", files.map((f) => jl({ q: f }, f))],
      ["Errors", pats.map((p) => jl({ q: p.match[0] }, p.title.length > 40 ? p.title.slice(0, 40) + "…" : p.title))],
      ["Updates", [jl({ q: latest.updates[0] ? latest.updates[0].kb : "" }, "Latest update")]],
    ]) + `</div>`;
}
function kbJumps(ref) {
  const st = kbFixStats(ref.kb, ref.month);
  const fi = filesInfo({ month: ref.month });
  const probs = state.issues.filter((i) => i.versions.includes(state.ver) &&
    (((i.by_version || {})[state.ver] || {}).caused_by || []).includes(ref.kb) || (!i.by_version && i.versions.includes(state.ver) && i.months.includes(ref.month)));
  const codes = [...new Set(probs.flatMap((i) => (i.title.match(/0x[0-9a-f]{6,8}/gi) || [])))];
  return jumpsRow([
    ["Areas", st.areas.filter(([t]) => t !== "other").sort((x, y) => (y[0] === "print") - (x[0] === "print")).slice(0, 5).map(([t, n]) => jl({ a: t }, `${label(t)} ${n}`))],
    ["Files", fi ? [`<a class="jl" href="/kb/${esc(fi.kb)}/">Files changed in ${esc(monthName(ref.month))}</a>`] : []],
    ["Errors", codes.slice(0, 4).map((c) => jl({ q: c }, c))],
  ]);
}
function kbCard(q) {
  // Searching an update number: a summary card on top with its type, build and the troubleshooting guide.
  if (!/^kb\d{6,7}$/i.test(q)) return "";
  const kb = q.toUpperCase();
  const ref = state.builds.find((x) => x.kb === kb && x.version === state.ver);
  // Patchmap only has a page for updates in builds.json (its last 12 months), so don't link to a page that isn't there
  const msLink = `<a href="https://support.microsoft.com/help/${esc(kb.slice(2))}" rel="noopener">Microsoft's page for ${esc(kb)}</a>`;
  const hasPage = state.builds.some((x) => x.kb === kb);
  const pageLink = hasPage ? `<a href="/kb/${esc(kb)}/">Full page for ${esc(kb)}</a> · ${msLink}` : msLink;
  // Some KB numbers are Microsoft articles (guidance), not updates, e.g. KB5135557 about NTLM signing
  const article = !hasPage && state.issues.find((i) => (i.keywords || []).includes(kb));
  if (!ref) return `<div class="issue build"><span class="pill src">${article ? "Microsoft article" : "Update"}</span><span class="it">${esc(kb)}${article ? "" : kbBadge(kb)}</span>` +
    (article ? `<div>This is a Microsoft article, not an update you install. It describes a change that came with Windows updates, and a known problem with it: see the problem below.</div>`
      : hasPage ? "" : `<div>Patchmap doesn't have this update. It covers the last 12 months of updates for the versions it lists, so older updates aren't included.</div>`) +
    `<div class="is">${pageLink}</div></div>`;
  const hit = findBuild(parseBuild(ref.build));
  const newer = hit ? hit.later.filter((x) => bparts(x.build)[3] > bparts(ref.build)[3]) : [];
  return `<div class="issue build"><span class="pill src">Update</span><span class="it">${esc(kb)}${kbBadge(kb)}: ${esc(state.data.label)}, ${esc(monthName(ref.month))}, build ${esc(ref.build)}</span>` +
    (hit ? hotpatchNote(ref, hit) : "") +
    `<div>${newer.length ? `${newer.length} newer update${newer.length > 1 ? "s" : ""} since, the latest being ${esc(newer[newer.length - 1].kb)} (build ${esc(newer[newer.length - 1].build)}).` : "The newest update Patchmap knows for this version."}</div>` +
    exploitLine(kbFixStats(ref.kb, ref.month), ref.kb) + `<div class="is">${pageLink}</div>` + kbJumps(ref) + tshootBlock(ref) + `</div>`;
}
function patternHits(q) {
  const T = state.tshoot;
  if (!T || !q || q.length < 3) return [];
  const ql = q.toLowerCase();
  return T.patterns.filter((p) => p.match.some((m) => ql.includes(m) || (m.length > 4 && m.includes(ql)))).map((p) =>
    `<div class="issue build"><span class="pill src">Troubleshooting</span><span class="it">${esc(p.title)}</span>${tsList(p.advice)}` +
    `<div class="is">Basis: ${esc(p.basis)}${(p.sources || []).map((s) => ` · <a href="${esc(s.url)}" rel="noopener">${esc(s.name)}</a>`).join("")}</div>` +
    jumpsRow([["Area", p.area && state.tags[p.area] ? [jl({ a: p.area }, label(p.area))] : []], ["Files", (p.files || []).map((f) => jl({ q: f }, f))]]) + `</div>`);
}

function niceDate(d) { return new Date(d + "T00:00:00Z").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); }
// The real release date of an update on a build, from Microsoft's release information pages (or null)
function relDate(kb, build) {
  const d = (state.reldates || {})[kb];
  return d ? d[String(build || "").replace(/^10\.0\./, "")] || Object.values(d)[0] || null : null;
}
// Second Tuesday of a month: Microsoft's regular monthly release ("Patch Tuesday")
function patchTuesday(y, m) {   // m: 0-11
  const first = new Date(Date.UTC(y, m, 1)).getUTCDay();
  return new Date(Date.UTC(y, m, 1 + ((2 - first + 7) % 7) + 7)).toISOString().slice(0, 10);
}
// "3 Dec", "Dec 3", "3 December 2026", "2026-12-03", "December", "Dec 2026" -> a date range, or null
const MON3 = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function parseDateQ(q) {
  const t = String(q || "").trim().toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ");
  const today = new Date().toISOString().slice(0, 10);
  const mon = (w) => { const i = MON3.indexOf(w.slice(0, 3)); return i >= 0 && (w.length === 3 || "january february march april may june july august september october november december".split(" ").some((f) => f.startsWith(w))) ? i : -1; };
  const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const valid = (y, m, d) => { const x = new Date(Date.UTC(y, m, d)); return x.getUTCMonth() === m && x.getUTCDate() === d; };
  // without a year, the most recent such date that isn't in the future
  const pickYear = (m, d) => { const y = +today.slice(0, 4); return iso(y, m, d || 1) > today ? y - 1 : y; };
  let m;
  if ((m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/)) && valid(+m[1], +m[2] - 1, +m[3])) { const d = iso(+m[1], +m[2] - 1, +m[3]); return { from: d, to: d, day: true }; }
  if ((m = t.match(/^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/)) || (m = t.match(/^([a-z]+) (\d{1,2})(?: (\d{4}))?$/))) {
    const [dd, ww] = /^\d/.test(m[1]) ? [+m[1], m[2]] : [+m[2], m[1]];
    const mi = mon(ww);
    if (mi >= 0) { const y = m[3] ? +m[3] : pickYear(mi, dd); if (valid(y, mi, dd)) { const d = iso(y, mi, dd); return { from: d, to: d, day: true }; } }
  }
  if ((m = t.match(/^([a-z]+)(?: (\d{4}))?$/)) && mon(m[1]) >= 0 && m[1].length >= 3) {
    const mi = mon(m[1]), y = m[2] ? +m[2] : pickYear(mi, 1);
    return { from: iso(y, mi, 1), to: new Date(Date.UTC(y, mi + 1, 0)).toISOString().slice(0, 10), day: false };
  }
  return null;
}
// What came out on a day (or in a month), for every version Patchmap covers
function dateCard(r) {
  const inRange = state.builds.filter((x) => x.dated && x.released >= r.from && x.released <= r.to);
  const byKb = new Map();
  for (const x of inRange) (byKb.get(x.kb) || byKb.set(x.kb, []).get(x.kb)).push(x);
  const what = r.day ? niceDate(r.from) : monthName(`${r.from.slice(0, 4)}-${MON3[+r.from.slice(5, 7) - 1].replace(/^./, (c) => c.toUpperCase())}`);
  const line = (kb, xs) => `<li><b>${esc(kb)}</b> · ${updateType(xs[0])} · ${r.day ? "" : esc(niceDate(xs[0].released)) + " · "}` +
    `${esc([...new Set(xs.map((x) => state.labels[x.version]))].join(", "))}` +
    ` · build ${esc([...new Set(xs.map((x) => x.build.replace(/^10\.0\./, "")))].join(", "))} · <a href="/kb/${esc(kb)}/">Details ›</a></li>`;
  const sorted = [...byKb.entries()].sort((a, b) => a[1][0].released.localeCompare(b[1][0].released));
  let body;
  if (sorted.length) {
    body = `<div><b>${sorted.length} update${sorted.length === 1 ? "" : "s"}</b> released ${r.day ? "on" : "in"} ${esc(what)}:</div><ul class="cmp-ups">${sorted.map(([k, xs]) => line(k, xs)).join("")}</ul>`;
  } else {
    const dated = state.builds.filter((x) => x.dated);
    const before = dated.filter((x) => x.released < r.from).sort((a, b) => b.released.localeCompare(a.released))[0];
    const after = dated.filter((x) => x.released > r.to).sort((a, b) => a.released.localeCompare(b.released))[0];
    const today = new Date().toISOString().slice(0, 10);
    let pt = patchTuesday(+r.to.slice(0, 4), +r.to.slice(5, 7) - 1);
    if (pt <= r.to) pt = patchTuesday(+r.to.slice(0, 4) + (r.to.slice(5, 7) === "12" ? 1 : 0), r.to.slice(5, 7) === "12" ? 0 : +r.to.slice(5, 7));
    const near = (x, word) => x ? `<li>${word}: <b>${esc(x.kb)}</b> · ${updateType(x)} · ${esc(niceDate(x.released))} · <a href="/kb/${esc(x.kb)}/">Details ›</a></li>` : "";
    body = `<div><b>No updates released ${r.day ? "on" : "in"} ${esc(what)}</b> for the versions Patchmap covers.</div><ul class="cmp-ups">` +
      near(before, "Last before") + (after ? near(after, "Next after") : pt >= today ? `<li>Next expected: Patch Tuesday, <b>${esc(niceDate(pt))}</b> (Microsoft's regular monthly release)</li>` : "") + `</ul>`;
  }
  return `<div class="issue build"><span class="pill src">Released ${r.day ? "on a date" : "in a month"}</span><span class="it">Windows updates ${r.day ? "on" : "in"} ${esc(what)}</span>${body}` +
    `<div class="is">Dates are Microsoft's release dates. Out-of-band fixes can come out any day and can't be predicted.</div></div>`;
}
function daysAgo(d) { return Math.max(0, Math.round((Date.now() - Date.parse(d + "T00:00:00Z")) / 86400000)); }
// "Your build" line shown above search results when a build is picked in the Build box
function buildContext(dev) {
  const x = state.builds.find((y) => y.version === state.ver && y.build === dev.text);
  return `<div class="buildctx"><span>Your build: <b>${esc(dev.text.replace(/^10\.0\./, ""))}</b>` +
    (x ? ` (${esc(x.kb)}, ${esc(monthName(x.month))})` : "") +
    `. Known problems below say whether this build is affected.</span><button type="button" class="linkbtn" id="dropbuild">Remove build ✕</button></div>`;
}
document.addEventListener("click", (ev) => {
  if (!ev.target.closest("#dropbuild")) return;
  state.build = ""; render();
});
// For a picked build: does it have the update that started this problem, or the one that fixed it?
function buildStatus(caused, fixedIn) {
  if (!state.build) return "";
  const dev = bparts(state.build)[3];
  const rev = (kb) => { const x = state.builds.find((y) => y.kb === kb && y.version === state.ver); return x ? bparts(x.build)[3] : null; };
  const has = (kbs) => kbs.map(rev).some((r) => r !== null && r <= dev);
  const known = (kbs) => kbs.map(rev).some((r) => r !== null);
  if (fixedIn.length && has(fixedIn)) return '<span class="pill bs ok">✓ Your build has the fix</span>';
  if (caused.length && has(caused)) return '<span class="pill bs bad">⚠ Your build has the update that started this</span>';
  if (caused.length && known(caused)) return '<span class="pill bs">Your build is older than the update that started this</span>';
  return "";
}
function buildCard(b, hit) {
  if (!hit) {
    const other = { 19045: "Windows 10 22H2", 19044: "Windows 10 21H2 (LTSC 2021)", 22631: "Windows 11 23H2", 22621: "Windows 11 22H2",
      17763: "Windows Server 2019 / Windows 10 1809 (LTSC 2019)", 14393: "Windows Server 2016 / Windows 10 1607 (LTSB 2016)", 22000: "Windows 11 21H2" }[b.major];
    return `<div class="issue"><span class="pill src">Build lookup</span><span class="it">${other ? `Build ${esc(b.text)} is ${esc(other)}, which Patchmap doesn't cover yet` : `We don't recognise build ${esc(b.text)}`}</span>` +
      `<div class="is">Patchmap covers ${Object.values(state.labels).map(esc).join(", ")}.</div></div>`;
  }
  const label = state.labels[hit.version];
  const months = state.data.months.map((m) => m.month);
  const oldest = months[months.length - 1];
  const ref = hit.exact[0] || hit.nearest;
  let head, note = "";
  if (hit.exact.length) {
    const kbs = hit.exact.map((x) => `${x.kb}${x.type && x.type !== "Security Update" && !x.extra ? ` (${x.type})` : ""}`).join(" and ");
    const maxOfMonth = hit.list.filter((x) => x.month === ref.month).slice(-1)[0];
    const when = ref.month === oldest && maxOfMonth.build !== ref.build ? `${monthName(ref.month)} or earlier` : `${monthName(ref.month)}, released ${niceDate(ref.released)} (${daysAgo(ref.released)} days ago)`;
    head = `Build ${esc(b.text)} is ${esc(label)}, update ${esc(kbs)}${kbBadge(ref.kb)}`;
    note = `<div>${esc(when)}.</div>` + hotpatchNote(ref, hit);
  } else if (hit.nearest && !hit.later.length) {
    head = `Build ${esc(b.text)} is ${esc(label)}, newer than every update Patchmap knows`;
    note = `<div>Our newest is ${esc(hit.nearest.kb)} (build ${esc(hit.nearest.build)}). It may be a preview or emergency update, or our data (updated ${esc(state.generated)}) hasn't caught up yet.</div>`;
  } else if (hit.nearest) {
    head = `Build ${esc(b.text)} is ${esc(label)}, but not one of the security updates Patchmap lists`;
    note = `<div>Closest earlier: ${esc(hit.nearest.kb)} (build ${esc(hit.nearest.build)}, ${esc(monthName(hit.nearest.month))}). It's probably a preview or emergency update released after that.</div>`;
  } else {
    head = `Build ${esc(b.text)} is ${esc(label)}, older than the 12 months Patchmap covers`;
    note = `<div>It's at least a year out of date.</div>`;
  }
  // What came after this build
  const newer = hit.later.filter((x) => !ref || x.month !== ref.month || bparts(x.build)[3] > bparts(ref.build)[3]);
  const refIdx = ref ? months.indexOf(ref.month) : months.length;
  const laterMonths = state.data.months.slice(0, Math.max(0, refIdx));
  const fixesSince = laterMonths.reduce((n, m) => n + m.fix_count, 0);
  const problemsSince = laterMonths.flatMap((m) => issuesFor(m.month));
  const openUpTo = state.issues.filter((i) => i.versions.includes(hit.version) && i.status !== "fixed" &&
    i.months.some((m) => months.indexOf(m) >= refIdx));
  let after;
  if (!newer.length && !hit.exact.length) {
    after = "";
  } else if (!newer.length) {
    after = `<div class="ok-line">This is the newest update Patchmap knows for ${esc(label)}.</div>`;
  } else {
    const latest = newer[newer.length - 1];
    after = `<div><b>${newer.length} newer update${newer.length > 1 ? "s" : ""}</b> since, the latest being ${esc(latest.kb)} (build ${esc(latest.build)}, ${esc(monthName(latest.month))}). <a href="#v=${esc(hit.version)}&q=${encodeURIComponent(b.text + " to " + latest.build)}">Compare with the latest</a>.` +
      (fixesSince ? ` Updating would add <b>${fixesSince} security fixes</b> from ${laterMonths.length} later month${laterMonths.length > 1 ? "s" : ""}.` : "") + `</div>` +
      (problemsSince.length ? `<div class="is">Known problems that started in those later updates: ${problemsSince.length} (${problemsSince.filter((i) => i.status !== "fixed").length} not fixed yet). See the months below.</div>` : "");
  }
  const open = openUpTo.length ? `<div class="is">Known problems not fixed yet, from this update or earlier: ${openUpTo.map((i) => esc(i.title)).join("; ")}.</div>` : "";
  return `<div class="issue build"><span class="pill src">Build lookup</span><span class="it">${head}</span>${note}${hit.exact.length ? exploitLine(kbFixStats(ref.kb, ref.month), ref.kb) : ""}${after}${open}${hit.exact.length ? tshootBlock(ref) : ""}</div>`;
}

function renderChips() {
  const present = new Set((state.data ? state.data.months : []).flatMap((m) => Object.keys(m.areas)));
  const order = Object.keys(state.tags).concat("other").filter((t) => present.has(t) || t === state.area);
  // Show the first 6 areas (Printing first) and fold the rest behind "More areas", so the row isn't a wall of buttons
  const SHOW = 6;
  const shown = state.chipsAll ? order : order.filter((t, i) => i < SHOW || t === state.area);
  $("chips").innerHTML = '<span class="muted" style="align-self:center">Area:</span>' +
    [["", "All"]].concat(shown.map((t) => [t, label(t)]))
      // esc(t): the area can come from the page address (#a=...), so it must never go into the page raw
      .map(([t, l]) => `<button class="chip${state.area === t ? " on" : ""}" data-a="${esc(t)}">${esc(l)}</button>`).join("") +
    (order.length > SHOW ? `<button class="chip more" data-chipmore="1">${state.chipsAll ? "Fewer areas" : `More areas (${order.length - shown.length}) ▾`}</button>` : "");
  $("chips").querySelectorAll("button").forEach((b) => (b.onclick = () => {
    if (b.dataset.chipmore) { state.chipsAll = !state.chipsAll; renderChips(); return; }
    state.area = b.dataset.a; render();
  }));
}

function issuesFor(month) {
  return state.issues.filter((i) => i.versions.includes(state.ver) && (!month || i.months.includes(month)) && (!state.area || i.areas.includes(state.area)));
}
const STATUS_LABEL = { open: "Not fixed yet", mitigated: "Workaround available", "fix-rolling-out": "Fix rolling out", "fix-available": "Fix available", fixed: "Fixed" };
function issueHTML(i) {
  const pv = (i.by_version && i.by_version[state.ver]) || {};
  const sources = pv.url ? [{ name: "Microsoft release health", url: pv.url }] : i.sources;
  const src = sources.map((s) => `<a href="${esc(s.url)}" rel="noopener">${esc(s.name)}</a>`).join(", ");
  const st = STATUS_LABEL[i.status] || i.status;
  const caused = pv.caused_by || i.caused_by || [], fixedIn = pv.fixed_by || i.fixed_by || [];
  const kbs = [caused.length ? `Started with ${caused.join(", ")}` : "",
               fixedIn.length ? `fixed in ${fixedIn.join(", ")}` : ""].filter(Boolean).join(" · ");
  const body = [i.summary, i.status_note].filter(Boolean).join(" ");
  // One plain line on what to do. Patchmap's own problems carry a hand-written line; for Microsoft's we only point
  // to Microsoft's page, so Patchmap never makes up advice.
  const todo = i.what_to_do ? esc(i.what_to_do)
    : i.status === "fixed" ? "Install the update that fixed it (see details)."
    : sources[0] ? `See <a href="${esc(sources[0].url)}" rel="noopener">Microsoft's page</a> for the latest workaround or fix.` : "";
  // Link to "Thinking of removing it?" on the update's page, only for updates Patchmap has a page for (this version)
  const rmKb = i.status !== "fixed" && caused.find((k) => (state.builds || []).some((b) => b.kb === k && b.version === state.ver));
  const cost = rmKb ? `<a class="cost" href="/kb/${esc(rmKb)}/#remove">What does removing ${esc(rmKb)} cost? ›</a>` : "";
  return `<div class="issue ${esc(i.status)}" data-issue="${esc(i.id)}"><span class="pill ${esc(i.status)}">${esc(st)}</span>` + buildStatus(caused, fixedIn) +
    evidencePill(i) +
    `<span class="it">${esc(i.title)}</span>${todo ? `<div class="todo"><b>What to do:</b> ${todo}</div>` : ""}${cost ? `<div>${cost}</div>` : ""}` +
    `<details class="more"><summary><span class="l">More details and sources</span></summary>${body ? `<div>${esc(body)}</div>` : ""}` +
    `<div class="is"><b>${esc(EVIDENCE[evidenceOf(i)][0])}:</b> ${esc(EVIDENCE[evidenceOf(i)][1])}</div>` +
    `<div class="is">${kbs ? esc(kbs) + " · " : ""}Sources: ${src} · checked ${esc(i.checked)}</div></details></div>`;
}
// How sure each problem is: Microsoft confirmed it, others reported it, or Patchmap worked it out itself.
// Problems from Microsoft's pages are "microsoft"; Patchmap's own write-ups say which in data/known_issues.json.
const EVIDENCE = {
  microsoft: ["Confirmed by Microsoft", "Microsoft lists this problem on its own pages (release health, update page or support article)."],
  reported: ["Reported, not confirmed by Microsoft", "Reported by news sites or vendors. Microsoft hasn't listed it (yet)."],
  inferred: ["Patchmap's inference", "Patchmap worked this out from Microsoft's data (for example, which files an update changed). Microsoft hasn't confirmed it."],
};
const evidenceOf = (i) => (EVIDENCE[i.evidence] ? i.evidence : i.origin === "microsoft" ? "microsoft" : "reported");
function evidencePill(i) {
  const k = evidenceOf(i);
  return `<span class="pill ev ev-${k}" title="${esc(EVIDENCE[k][1])}">${esc(EVIDENCE[k][0])}</span>`;
}
function issuesBlock(list) {
  const active = list.filter((i) => i.status !== "fixed");
  const fixed = list.filter((i) => i.status === "fixed");
  return active.map(issueHTML).join("") + (fixed.length
    ? `<details class="fixed-list"><summary>${fixed.length} known problem${fixed.length > 1 ? "s" : ""} from this update, now fixed</summary>${fixed.map(issueHTML).join("")}</details>` : "");
}
function renderIssues() {
  const latest = state.data.months[0] && state.data.months[0].month;
  const list = issuesFor(latest).filter((i) => i.status === "open");
  const n = list.length;
  $("issues").innerHTML = n ? `<a class="alert-line" href="#" data-goto="${esc(list[0].id)}"><span>⚠ ${n} problem${n > 1 ? "s" : ""} in the latest update (${monthName(latest)}) ${n > 1 ? "are" : "is"} not fixed yet: ` +
    `${list.map((i) => esc(i.title)).join("; ")}.</span><b>See what to do ↓</b></a>` : "";
}

function exploitPills(f) {
  // red: attackers are using it; amber: details were public before the fix; grey: Microsoft rates it more likely to be exploited
  let out = "";
  if (f.exploited) out += `<span class="pill xp" title="${f.kev ? "On CISA's Known Exploited Vulnerabilities list since " + esc(f.kev) : "Microsoft says this was exploited"}">Exploited${f.ransomware ? " · ransomware" : ""}</span>`;
  else if (f.likely) out += `<span class="pill src" title="Microsoft rates this weakness as more likely to be exploited">More likely to be exploited</span>`;
  if (f.disclosed) out += `<span class="pill dis" title="Details were public before the fix">Publicly disclosed</span>`;
  return out;
}
function fixHTML(f) {
  const kbs = (f.kbs || []).map((k) => `<span class="kb">${esc(k)}</span>`).join(" ");
  return `<div class="fix"><a class="cve" href="https://msrc.microsoft.com/update-guide/vulnerability/${esc(f.cve)}" rel="noopener">${esc(f.cve)}</a>` +
    `<span>${esc(f.title)}</span>${f.severity ? `<span class="sev ${esc(f.severity)}">${esc(f.severity)}</span>` : ""}${exploitPills(f)}<span class="muted">${kbs}</span></div>`;
}

function renderMonths(only) {
  const box = $("months");
  const months = state.data.months;
  if (!months.length) { box.innerHTML = '<p class="muted">No data for this version yet.</p>'; return; }
  const firstShown = months.findIndex((m) => !only || only.has(m.month));
  box.innerHTML = months.map((m, idx) => {
    if (only && !only.has(m.month)) return "";
    const n = state.area ? (m.areas[state.area] ? m.areas[state.area].count : 0) : m.fix_count;
    const ki = issuesFor(m.month).filter((i) => i.status === "open").length;
    const ex = exCount(m);
    const facts = [`${m.updates.length} update${m.updates.length === 1 ? "" : "s"}`,
      `${n.toLocaleString()} fixes${state.area ? " in " + esc(label(state.area)) : ""}`,
      ex ? `<span class="xp-txt">${ex} exploited</span>` : "",
      ki ? `<span class="xp-txt">${ki} not fixed yet</span>` : ""].filter(Boolean).join(" · ");
    return `<details class="month" data-i="${idx}"${idx === firstShown ? " open" : ""}><summary><span class="l">${monthName(m.month)}</span>` +
      `<span class="r">${facts}</span></summary></details>`;
  }).join("");
  box.querySelectorAll("details.month").forEach((d) => {
    const fill = () => { if (!d.dataset.done) { d.insertAdjacentHTML("beforeend", monthBody(months[+d.dataset.i])); d.dataset.done = 1; wireAreas(d); } };
    if (d.open) fill();
    d.addEventListener("toggle", fill);
  });
}

// ---- Files changed per update (R6) ----
const fileCache = {};
const loadFiles = (path) => (fileCache[path] = fileCache[path] || getJSON(path));
function filesInfo(m) { return ((state.files || {})[state.ver] || {})[m.month]; }
const FILE_TAG_LABEL = { rpc: "Remote Procedure Call (RPC)", other: "Other files" };
const fileTagLabel = (t) => FILE_TAG_LABEL[t] || label(t);
function filesBlock(m) {
  const fi = filesInfo(m);
  if (!fi) return "";
  const hps = ((state.hotpatch || {})[state.ver] || {})[m.month] || [];
  const hpBlocks = hps.map((h) => `<details class="files hp" data-hppath="${esc(h.path)}"><summary><span class="l">Hotpatch ${esc(h.kb)} patches files in memory</span>` +
    `<span class="r">${h.count} files</span></summary><div class="files-body"><p class="muted">Loading…</p></div></details>`).join("");
  return hpBlocks + `<details class="files" data-path="${esc(fi.path)}"><summary><span class="l">Files changed by ${esc(fi.kb)}</span>` +
    `<span class="r">${fi.changed.toLocaleString()} files</span></summary><div class="files-body"><p class="muted">Loading…</p></div></details>`;
}
function fileRow(f) {
  return `<div class="fix"><span class="cve">${esc(f.n)}</span><span class="muted">${f.o ? `${esc(f.o)} → ` : "new · "}${esc(f.v)}</span></div>`;
}
async function fillFiles(el) {
  const r = await loadFiles(el.dataset.path);
  const groups = {};
  for (const f of r.changed.concat(r.added)) for (const t of (f.t.length ? f.t : ["other"])) (groups[t] = groups[t] || []).push(f);
  const order = Object.keys(groups).sort((a, b) => (a === "other") - (b === "other") || groups[b].length - groups[a].length);
  el.querySelector(".files-body").innerHTML =
    `<p class="is">Compared with ${esc(r.compared_with)}: ${r.counts.changed.toLocaleString()} files with a new version, ${r.counts.added.toLocaleString()} new files` +
    `${r.counts.language_files ? ` (plus ${r.counts.language_files.toLocaleString()} language files, not listed)` : ""}. x64 files from Microsoft's file list for ${esc(r.kb)}; the groups below are Patchmap's, by file name.</p>` +
    order.map((t) => `<details><summary><span class="l">${esc(fileTagLabel(t))}</span><span class="r">${groups[t].length} files</span></summary>` +
      (t === "other" && groups[t].length > 400 ? groups[t].slice(0, 400).map(fileRow).join("") + `<p class="is">…and ${groups[t].length - 400} more. Search a file name to see its history.</p>` : groups[t].map(fileRow).join("")) + `</details>`).join("");
}
async function fillHotpatch(el) {
  const r = await loadFiles(el.dataset.hppath);
  const groups = {};
  for (const f of r.patches) for (const t of (f.t.length ? f.t : ["other"])) (groups[t] = groups[t] || []).push(f);
  const order = Object.keys(groups).sort((a, b) => (a === "other") - (b === "other") || groups[b].length - groups[a].length);
  el.querySelector(".files-body").innerHTML =
    `<p class="is">Only on devices enrolled in hotpatching: these Windows files were patched in memory, without a restart. The files on disk keep the last full or baseline update's version.</p>` +
    order.map((t) => `<details><summary><span class="l">${esc(fileTagLabel(t))}</span><span class="r">${groups[t].length} files</span></summary>` +
      groups[t].map((f) => `<div class="fix"><span class="cve">${esc(f.n)}</span><span class="muted">via ${esc(f.hp)} ${esc(f.v)}</span></div>`).join("") + `</details>`).join("");
}
document.addEventListener("toggle", (ev) => {
  const el = ev.target;
  if (el.matches && el.matches("details.files.hp") && el.open && !el.dataset.done) { el.dataset.done = 1; fillHotpatch(el).catch(() => { el.querySelector(".files-body").innerHTML = '<p class="muted">Could not load the hotpatch list.</p>'; }); return; }
  if (el.matches && el.matches("details.files") && el.open && !el.dataset.done) { el.dataset.done = 1; fillFiles(el).catch(() => { el.querySelector(".files-body").innerHTML = '<p class="muted">Couldn\'t load the file list.</p>'; }); }
}, true);
async function fileHistory(name) {
  const per = (state.files || {})[state.ver] || {};
  const rows = [];
  const hpPer = (state.hotpatch || {})[state.ver] || {};
  for (const [month, fi] of Object.entries(per)) {
    const r = await loadFiles(fi.path);
    const f = r.changed.concat(r.added).find((x) => x.n === name);
    const hps = [];
    for (const h of hpPer[month] || []) {
      const hr = await loadFiles(h.path);
      const p = hr.patches.find((x) => x.n === name);
      if (p) hps.push({ kb: h.kb, p });
    }
    rows.push({ month, kb: fi.kb, f, hps });
  }
  rows.sort((a, b) => state.data.months.findIndex((m) => m.month === a.month) - state.data.months.findIndex((m) => m.month === b.month));
  if (!rows.length) return `<div class="issue"><span class="pill src">File history</span><span class="it">No file lists for ${esc(state.data.label)} yet</span></div>`;
  const tags = (fileNamesForVersion().find(([n]) => n === name) || [null, []])[1];
  const last = rows.find((x) => x.f);
  const fileJumps = jumpsRow([
    ["Area", tags.map((t) => state.tags[t] ? jl({ a: t }, label(t)) : "").filter(Boolean)],
    ["Updates", (last ? [jl({ q: last.kb }, "Last changed by " + last.kb)] : []).concat(rows.flatMap((x) => x.hps).slice(0, 1).map((h) => jl({ q: h.kb }, "Hotpatch " + h.kb)))],
    ["Errors", patternsForFile(name).map((p) => jl({ q: p.match[0] }, p.title.length > 45 ? p.title.slice(0, 45) + "…" : p.title))],
  ]);
  return `<div class="issue build"><span class="pill src">File history</span><span class="it">${esc(name)} on ${esc(state.data.label)}</span>` + fileJumps +
    rows.map((x) => `<div class="fh-month"><b>${esc(monthName(x.month))}</b>` +
      `<div>• Full update ${esc(x.kb)}${kbBadge(x.kb)}: ${x.f ? `<b>changed</b> ${x.f.o ? esc(x.f.o) + " → " : "new · "}${esc(x.f.v)}` : "not changed"}</div>` +
      x.hps.map((h) => `<div>• ${esc(h.kb)}${kbBadge(h.kb)}: <b>patched in memory</b> (${esc(h.p.hp)} ${esc(h.p.v)}). ` +
        `The file on disk stays ${x.f && x.f.o ? `at ${esc(x.f.o)}` : "at the last full or baseline update's version"} on hotpatched devices, until the next full or baseline update.</div>`).join("") +
      `</div>`).join("") +
    `<div class="is">Covers the months Patchmap has file lists for. Versions are from Microsoft's file lists (x64). Hotpatch lines only matter for devices enrolled in hotpatching.</div></div>`;
}

function exCount(m) {
  // fixes being exploited: the whole month, or only the chosen area
  if (!state.area) return m.exploited_count || 0;
  const a = m.areas[state.area];
  return a ? new Set(Object.values(a.components).flat().filter((f) => f.exploited).map((f) => f.cve)).size : 0;
}
function updateType(u) {
  const k = kbKind(u.kb), win = /^10\.0\./.test(u.build || "");
  if (!/^KB\d+$/.test(u.kb)) return '<span class="tag">Monthly channel update</span>';   // Microsoft 365 Apps: no KB number
  if (k === "hotpatch") return '<span class="tag hot">Hotpatch</span> no restart';
  if (k === "baseline" && /^(win11|server-2025)/.test(state.ver)) return '<span class="tag full">Baseline</span> needs restart';
  if (k === "standard" || k === "baseline") return '<span class="tag full">Full update</span> needs restart';
  if (k === "out-of-band") return '<span class="tag">Out-of-band</span> urgent fix outside Patch Tuesday';
  if (k === "preview") return '<span class="tag">Preview</span> optional';
  return win ? '<span class="tag">Type not listed yet</span>' : '<span class="tag">Update</span>';
}
// ---- Fixes being exploited: one line each, "What this means" opens on click ----
// One plain line per kind of weakness (Microsoft's "impact"). Kept the same as IMPACT_PLAIN in scripts/build_pages.py.
const IMPACT_PLAIN = {
  "Remote Code Execution": "an attacker could run their own code on the machine. This is the most serious kind of weakness.",
  "Elevation of Privilege": "someone who already has a foothold on the machine (a normal user account, or malware) can make themselves admin. Attackers often use this as the second step of an attack.",
  "Security Feature Bypass": "an attacker can get past a Windows protection that would normally stop or warn you.",
  "Spoofing": "an attacker can make something fake look trustworthy, for example an email or a link, to trick people into acting on it.",
  "Information Disclosure": "an attacker can read information they shouldn't, which can help a bigger attack.",
  "Denial of Service": "an attacker can crash or freeze a service, so it stops working for everyone.",
  "Tampering": "an attacker can change data or settings they shouldn't be able to.",
};
const dayDiff = (a, b) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 86400000) : null);
function shortName(f) {
  const t = f.title.replace(/\s+Vulnerability$/, ""), imp = f.impact || "";
  return imp && t.endsWith(imp) && t.length > imp.length ? t.slice(0, -imp.length).trim() : f.title;
}
function exploitedBlock(m) {
  const seen = new Map();
  for (const [t, a] of Object.entries(m.areas)) {
    if (state.area && t !== state.area) continue;
    for (const fx of Object.values(a.components)) for (const f of fx) if (f.exploited && !seen.has(f.cve)) seen.set(f.cve, f);
  }
  if (!seen.size) return "";
  const card = (f) => {
    const k = (state.kev || {})[f.cve], imp = f.impact || "";
    const facts = [`Fixed in: <b>${esc((f.kbs || []).join(", ") || monthName(m.month))}</b>`];
    if (k && k.added) {
      const gap = dayDiff(m.released, k.added);
      const later = gap >= 45 ? `, ${Math.floor(gap / 30)} month${Math.floor(gap / 30) === 1 ? "" : "s"} after the fix came out` : "";
      facts.push(`Attacks seen: <b>CISA added it ${esc(niceDate(k.added))}</b>${later}`);
      const n = dayDiff(k.added, k.due);
      if (n !== null) facts.push(`<span class="${n <= 7 ? "urgent" : ""}">CISA gave US agencies ${n} days to patch (by ${esc(niceDate(k.due))})</span>`);
      facts.push(`Ransomware: <b>${k.ransomware ? "seen in ransomware" : "not known"}</b>`);
    } else facts.push("Attacks seen: <b>Microsoft</b>");
    return `<details class="xf"><summary><span class="pill xp">Exploited${k && k.ransomware ? " · ransomware" : ""}</span>` +
      `<span class="nm">${esc(shortName(f))}</span><code>${esc(f.cve)}</code><span class="open">What this means ›</span></summary><div class="xbody">` +
      (imp ? `<span class="pill src">${esc(imp)}</span>` : "") +
      (IMPACT_PLAIN[imp] ? `<p class="means"><b>What this means:</b> ${esc(IMPACT_PLAIN[imp])}</p>` : "") +
      `<div class="facts">${facts.map((x) => `<span>${x}</span>`).join("")}</div>` +
      (k && k.desc ? `<p class="is">CISA's description: "${esc(k.desc)}"</p>` : "") +
      `<p class="is"><a href="https://msrc.microsoft.com/update-guide/vulnerability/${esc(f.cve)}" rel="noopener">Microsoft's page for ${esc(f.cve)}</a></p></div></details>`;
  };
  return `<h3 class="mh">Fixes being exploited</h3><p class="is">Attackers are using these weaknesses. Click one to see what it lets them do. ` +
    `From Microsoft and CISA; neither says who the attackers are, so Patchmap doesn't either.</p>` + [...seen.values()].map(card).join("");
}
function monthBody(m) {
  const list = issuesFor(m.month);
  const notFixed = list.filter((i) => i.status === "open").length;
  const withFix = list.filter((i) => ["mitigated", "fix-rolling-out", "fix-available"].includes(i.status)).length;
  const ex = exCount(m);
  const tile = (n, l, cls) => `<div class="tile ${cls}"><div class="n">${n}</div><div class="tl">${l}</div></div>`;
  const tiles = `<div class="tiles">` +
    tile(m.updates.length, `update${m.updates.length === 1 ? "" : "s"} this month`, "") +
    tile(notFixed, `problem${notFixed === 1 ? "" : "s"} not fixed yet`, notFixed ? "red" : "green") +
    tile(withFix, `problem${withFix === 1 ? "" : "s"} with a fix or workaround`, withFix ? "amber" : "") +
    tile(ex, `fix${ex === 1 ? "" : "es"} being exploited${state.area ? " in " + esc(label(state.area)) : ""}`, ex ? "red" : "green") + `</div>`;
  const isWin = m.updates.some((u) => /^10\.0\./.test(u.build || ""));
  // this month's updates plus the ones without security fixes (previews, some out-of-band fixes), oldest first
  const extra = state.builds.filter((x) => x.extra && x.version === state.ver && x.month === m.month && !m.updates.some((u) => u.kb === x.kb));
  const allUps = m.updates.map((u) => Object.assign({}, u, { released: relDate(u.kb, u.build) }))
    .concat(extra.map((x) => ({ kb: x.kb, build: x.build, released: x.released, extra: true })))
    .sort((a, b) => (a.released || "9").localeCompare(b.released || "9") || (a.build || "").localeCompare(b.build || ""));
  const rows = allUps.map((u) => `<tr><td class="kbc">${esc(u.kb)}</td><td>${esc(u.released ? niceDate(u.released) : "not listed")}</td><td>${updateType(u)}${u.extra ? ' <span class="is">no security fixes</span>' : ""}</td>` +
    (isWin ? `<td class="kbc">${esc((u.build || "").replace(/^10\.0\./, ""))}</td>` : "") +
    `<td>${/^KB\d+$/.test(u.kb) ? `<a href="/kb/${esc(u.kb)}/">Details</a>` : ""}</td></tr>`).join("");
  const ups = allUps.length ? `<h3 class="mh">Which update do you have?</h3><div class="tablewrap"><table class="ups"><tr><th>Update</th><th>Released</th><th>Type</th>` +
    (isWin ? `<th>Build (see <code>winver</code>)</th>` : "") + `<th></th></tr>${rows}</table></div>` : "";
  const probs = `<h3 class="mh">Known problems</h3>` + (list.length ? issuesBlock(list) : `<p class="muted">None listed for this update${state.area ? " in " + esc(label(state.area)) : ""}.</p>`);
  const xfix = exploitedBlock(m);
  const files = filesBlock(m);
  // Areas as bars, biggest first; only the top 6 until you ask for more
  const areas = Object.entries(m.areas).filter(([t]) => !state.area || t === state.area)
    .sort((a, b) => b[1].count - a[1].count);
  const max = Math.max(1, ...areas.map(([, a]) => a.count));
  const bar = ([t, a]) => `<details class="area" data-t="${esc(t)}"><summary><span class="l">${esc(label(t))}</span>` +
    `<span class="bar"><i style="width:${Math.max(2, Math.round(a.count / max * 100))}%"></i></span><span class="r">${a.count}</span></summary></details>`;
  const SHOW = 6;
  const total = state.area ? (m.areas[state.area] || { count: 0 }).count : m.fix_count;
  const areaHTML = `<h3 class="mh">What it changed: ${total.toLocaleString()} fixes${state.area ? " in " + esc(label(state.area)) : " by area"}</h3>` +
    `<div class="bars">${areas.slice(0, SHOW).map(bar).join("")}` +
    (areas.length > SHOW ? `<div class="more-areas" hidden>${areas.slice(SHOW).map(bar).join("")}</div>` +
      `<button type="button" class="linkbtn" data-moreareas="${areas.length}">Show all ${areas.length} areas ›</button>` : "") + `</div>` +
    `<p class="muted">Click an area to see its fixes. The fixes and their count are Microsoft's; the areas are ` +
    `<a href="/about.html#data">Patchmap's grouping</a> of Microsoft's part names, so one fix can sit in more than one area.</p>`;
  return `<div class="mbody"><p class="meta">Patch Tuesday: ${esc(niceDate(m.released))}. Each update's own release date is in the table.</p>${tiles}${ups}${probs}${xfix}${files ? `<h3 class="mh">Files changed</h3>${files}` : ""}${areaHTML}</div>`;
}
document.addEventListener("click", (ev) => {
  const b = ev.target.closest("[data-moreareas]");
  if (!b) return;
  const box = b.parentElement.querySelector(".more-areas");
  box.hidden = !box.hidden;
  b.textContent = box.hidden ? `Show all ${b.dataset.moreareas} areas ›` : "Show fewer areas";
});

function wireAreas(monthEl) {
  const m = state.data.months[+monthEl.dataset.i];
  monthEl.querySelectorAll("details.area").forEach((d) => d.addEventListener("toggle", () => {
    if (d.dataset.done) return;
    const comps = Object.entries(m.areas[d.dataset.t].components).sort((a, b) => b[1].length - a[1].length);
    d.insertAdjacentHTML("beforeend", comps.map(([c, fixes]) =>
      `<details><summary><span class="l">${esc(c)}</span><span class="r">${fixes.length} fix${fixes.length === 1 ? "" : "es"}</span></summary>${fixes.map(fixHTML).join("")}</details>`).join(""));
    d.dataset.done = 1;
  }));
}

// Short names admins (and the news) use for parts of Windows that Microsoft writes out in full, so searching
// "iis" also finds "Internet Information Services" (missed an exploited IIS fix, 11 Dec 2026).
const SHORT_NAMES = [
  [/internet information services/, "iis"], [/remote desktop/, "rdp rds"], [/server message block|\bsmb/, "smb file sharing"],
  [/lightweight directory access protocol/, "ldap"], [/local security authority/, "lsa lsass"],
  [/server update service/, "wsus"], [/remote procedure call/, "rpc"], [/network file system/, "nfs"],
  [/domain name system|\bdns server/, "dns"], [/hyper-v/, "hyperv hyper v"], [/routing and remote access/, "rras"],
  [/message queuing/, "msmq"], [/active directory/, "ad"], [/print spooler/, "spooler printnightmare"],
];
const withShortNames = (s) => { const t = s.toLowerCase(); return t + SHORT_NAMES.filter(([rx]) => rx.test(t)).map(([, n]) => " " + n).join(""); };
function renderSearch() {
  const q = state.q.toLowerCase();
  const out = [];
  let total = 0;
  const issueHits = state.issues.filter((i) => i.versions.includes(state.ver) &&
    withShortNames(i.title + " " + i.summary + " " + i.areas.join(" ") + " " + (i.keywords || []).join(" ")).includes(q));
  for (const m of state.data.months) {
    const hits = [];
    const kbHit = m.updates.some((u) => u.kb.toLowerCase().includes(q));
    for (const [t, a] of Object.entries(m.areas)) {
      if (state.area && t !== state.area) continue;
      const areaHit = label(t).toLowerCase().includes(q) || t.includes(q);
      for (const [c, fixes] of Object.entries(a.components)) {
        for (const f of fixes) {
          if (kbHit || areaHit || withShortNames(c + " " + f.title + " " + f.cve + " " + (f.kbs || []).join(" ") + (f.exploited ? " exploited zero-day zero day" : "") + (f.disclosed ? " publicly disclosed" : "") + (f.ransomware ? " ransomware" : "")).includes(q)) {
            if (!hits.some((h) => h.cve === f.cve)) hits.push(f);
          }
        }
      }
    }
    if (hits.length) { total += hits.length; out.push([m, hits]); }
  }
  // The count line is about security fixes (CVEs). When nothing matched there but a problem, guide or update card
  // did, leave it out: "0 fixes match" under a result reads as "nothing found".
  const top = kbCard(state.q) + patternHits(state.q).join("") + issueHits.map(issueHTML).join("");
  const where = `on ${esc(state.data.label)}${state.area ? " in " + esc(label(state.area)) : ""}`;
  const head = total ? `<p class="muted">${total} security fix${total === 1 ? "" : "es"} match “${esc(state.q)}” ${where}.</p>`
    : top ? "" : `<p class="muted">Nothing matches “${esc(state.q)}” ${where}. Try another word, an error code or an update number.</p>`;
  $("results").innerHTML = top + head + out.map(([m, hits]) =>
    `<details class="month"${out[0][0] === m ? " open" : ""}><summary><span class="l">${monthName(m.month)} · ${m.updates.map((u) => `<span class="kb">${esc(u.kb)}</span>${kbBadge(u.kb)}`).join(" ")}</span><span class="r">${hits.length} matches</span></summary>${hits.slice(0, 300).map(fixHTML).join("")}</details>`
  ).join("");
}

document.addEventListener("click", (ev) => {
  const g = ev.target.closest("[data-goto]");
  if (g) {
    ev.preventDefault();
    const d = document.querySelector('details.month[data-i="0"]');
    if (d) {
      d.open = true;
      let tries = 0;
      const go = () => {
        // the month's contents are added just after it opens: wait for the problem card, then scroll to it
        const card = d.querySelector(`[data-issue="${CSS.escape(g.dataset.goto)}"]`);
        if (!card && tries++ < 20) return setTimeout(go, 50);
        const target = card || d;
        target.scrollIntoView({ block: "center" });
        target.classList.add("flash"); setTimeout(() => target.classList.remove("flash"), 1600);
      };
      setTimeout(go, 50);
    }
    return;
  }
});


// ---- Four ways in: suggestions as you type + "Start from" (update, area, error, file/component) ----
const sg = { mode: "", items: [], active: -1, names: null };
const MODE_HINT = {
  update: "KB5132043 or a build like 26200.9911",
  area: "printing, sign-in, file sharing",
  error: "0xC1, 0x0000011b, event 808",
  file: "localspl.dll or Print Spooler",
};
async function loadNames() {
  if (sg.names === null) sg.names = await getJSON("data/files/names.json").catch(() => ({ families: {}, versions: {} }));
  return sg.names;
}
function fileNamesForVersion() {
  const n = sg.names || { families: {}, versions: {} };
  return n.families[n.versions[state.ver]] || [];
}
function errorItems() {
  const out = [];
  for (const p of (state.tshoot || {}).patterns || []) out.push({ kind: "error", text: p.title, value: p.match[0], note: "guide" });
  const codes = new Map();
  for (const i of state.issues) {
    if (!i.versions.includes(state.ver)) continue;
    for (const c of (i.title + " " + (i.summary || "") + " " + (i.keywords || []).join(" ")).match(/0x[0-9a-f]{6,8}|STATUS_[A-Z_]{4,}/gi) || []) if (!codes.has(c.toLowerCase())) codes.set(c.toLowerCase(), i.title);
  }
  for (const [c, t] of codes) out.push({ kind: "error", text: c, value: c, note: t.length > 40 ? t.slice(0, 40) + "…" : t });
  return out;
}
function suggest(q, mode) {
  q = (q || "").trim().toLowerCase();
  const groups = [];
  const want = (m) => !mode || mode === m;
  const has = (s) => !q || s.toLowerCase().includes(q);
  if (want("update")) {
    const seen = new Set(), items = [];
    for (const m of state.data.months) for (const u of m.updates) {
      if (seen.has(u.kb)) continue; seen.add(u.kb);
      const b = state.builds.find((x) => x.kb === u.kb && x.version === state.ver);
      if (has(u.kb) || (b && has(b.build))) items.push({ kind: "update", text: u.kb + (kindLabel(u.kb) ? " · " + kindLabel(u.kb) : ""), value: u.kb, note: monthName(m.month) + (b ? " · " + b.build.replace("10.0.", "") : "") });
    }
    if (items.length) groups.push(["Updates", items.slice(0, q ? 5 : 4)]);
  }
  if (want("area")) {
    const present = new Set(state.data.months.flatMap((m) => Object.keys(m.areas)));
    const items = Object.keys(state.tags).filter((t) => present.has(t) && (has(label(t)) || has(t))).map((t) => ({ kind: "area", text: label(t), value: t, note: "area" }));
    if (items.length) groups.push(["Areas", items.slice(0, mode ? 20 : 4)]);
  }
  if (want("error")) {
    const items = errorItems().filter((x) => has(x.text) || has(x.value) || (x.note && q && x.note.toLowerCase().includes(q)));
    if (items.length) groups.push(["Errors and symptoms", items.slice(0, mode ? 12 : 4)]);
  }
  if (want("file")) {
    const comps = new Set();
    for (const m of state.data.months) for (const a of Object.values(m.areas)) for (const c of Object.keys(a.components)) comps.add(c);
    const ci = [...comps].filter((c) => q && c.toLowerCase().includes(q)).slice(0, 4).map((c) => ({ kind: "component", text: c, value: c, note: "part of Windows" }));
    const key = ["spoolsv.exe", "localspl.dll", "win32spl.dll", "kerberos.dll", "lsasrv.dll", "srv2.sys", "mrxsmb.sys", "rpcrt4.dll", "gdi32full.dll"];
    // only Windows program files (not app resources like locales\af.pak); best-known and tagged files first
    const names = fileNamesForVersion().filter(([n]) => !/[\\/]/.test(n) && /\.(dll|exe|sys|drv|cpl|ocx|efi|winmd)$/.test(n));
    const rank = ([n, t]) => (key.includes(n) ? 0 : 2) + (t && t.length ? 0 : 1) + (n.startsWith(q) ? 0 : 3);
    let fi;
    if (!q) fi = names.filter(([n]) => key.includes(n));
    else fi = names.filter(([n]) => n.includes(q)).sort((a, b) => rank(a) - rank(b) || a[0].localeCompare(b[0]));
    fi = fi.slice(0, 6).map(([n, t]) => ({ kind: "file", text: n, value: n, note: t && t.length ? fileTagLabel(t[0]) : "file" }));
    if (ci.length || fi.length) groups.push(["Files and components", ci.concat(fi)]);
  }
  return groups;
}
function showSugg() {
  const box = $("sugg"), input = $("q");
  if (!state.data) return;
  const groups = suggest(input.value, sg.mode);
  sg.items = groups.flatMap(([, items]) => items);
  sg.active = -1;
  if (!sg.items.length) { box.hidden = true; input.setAttribute("aria-expanded", "false"); return; }
  let i = 0;
  box.innerHTML = groups.map(([h, items]) => `<div class="sg-h">${esc(h)}</div>` +
    items.map((x) => `<div class="sg-i" role="option" data-i="${i++}"><span>${esc(x.text)}</span><small>${esc(x.note || "")}</small></div>`).join("")).join("");
  box.hidden = false;
  input.setAttribute("aria-expanded", "true");
}
function hideSugg() { $("sugg").hidden = true; $("q").setAttribute("aria-expanded", "false"); }
const Q_HINT = "print, KB5131090, localspl.dll, 0x80041008, 20348.5870";
// Leave a "Start from" mode without picking anything (Esc, clicking away, or clicking the button again):
// un-highlight the button, bring back the normal hint, and put back what was in the search box.
function cancelMode() {
  if (!sg.mode) return;
  sg.mode = "";
  document.querySelectorAll("#startfrom .chip[data-mode]").forEach((b) => b.classList.remove("on"));
  const input = $("q");
  input.placeholder = Q_HINT;
  if (!input.value && sg.prev) { input.value = sg.prev; state.q = sg.prev; render(); }
  sg.prev = "";
  hideSugg();
}
// Only one way in at a time: close the compare bar (used when a "Start from" button is picked)
function closeCompareWasOpen() { const open = $("cmpbar") && !$("cmpbar").hidden; closeCompare(); return open; }
function closeCompare() {
  const bar = $("cmpbar"), cmp = $("cmpbtn");
  if (!bar || bar.hidden) return;
  bar.hidden = true;
  cmp.classList.remove("on");
  cmp.setAttribute("aria-expanded", "false");
  cmp.textContent = "Compare two builds";
}
// "Clear all": back to the default view for this Windows version (the version itself is kept)
function clearAll() {
  sg.mode = ""; sg.prev = "";
  document.querySelectorAll("#startfrom .chip[data-mode]").forEach((b) => b.classList.remove("on"));
  closeCompare();
  const input = $("q");
  input.value = ""; input.placeholder = Q_HINT;
  hideSugg();
  state.q = ""; state.area = ""; state.build = "";
  if ($("bld")) $("bld").value = "";
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function pickSugg(x) {
  hideSugg();
  sg.mode = ""; sg.prev = "";
  $("q").placeholder = Q_HINT;
  document.querySelectorAll("#startfrom .chip[data-mode]").forEach((b) => b.classList.remove("on"));
  if (x.kind === "area") { state.area = x.value; state.q = ""; $("q").value = ""; }
  else { state.q = x.value; $("q").value = x.value; }
  render();
}
function setupSuggest() {
  const input = $("q"), box = $("sugg");
  input.addEventListener("focus", () => { loadNames().then(() => { if (document.activeElement === input) showSugg(); }); });
  input.addEventListener("input", () => { loadNames().then(showSugg); });
  // clicking away closes the list, and cancels a "Start from" mode if nothing was typed
  // (unless the click went to another "Start from" button, which focuses the box again)
  input.addEventListener("blur", () => setTimeout(() => { hideSugg(); if (document.activeElement !== input) cancelMode(); }, 150));
  document.addEventListener("click", (ev) => {
    if (sg.mode && !ev.target.closest("#q, #sugg, #startfrom")) cancelMode();   // typed text stays; an empty box gets its old search back
  });
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && sg.mode) { ev.preventDefault(); cancelMode(); return; }
    if (box.hidden) return;
    const els = box.querySelectorAll(".sg-i");
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      sg.active = (sg.active + (ev.key === "ArrowDown" ? 1 : -1) + els.length) % els.length;
      els.forEach((e, k) => e.classList.toggle("active", k === sg.active));
      els[sg.active].scrollIntoView({ block: "nearest" });
    } else if (ev.key === "Enter" && sg.active >= 0) {
      ev.preventDefault(); pickSugg(sg.items[sg.active]);
    } else if (ev.key === "Escape") { hideSugg(); }
  });
  box.addEventListener("mousedown", (ev) => {
    const el = ev.target.closest(".sg-i");
    if (el) { ev.preventDefault(); pickSugg(sg.items[+el.dataset.i]); }
  });
  // "Compare two builds": fills in a real example for the version on screen (a recent build to the newest one), so
  // people see what the comparison shows and how to type their own.
  // Clicking it opens a bar with two drop-downs of real builds; picking runs the comparison (no typing needed).
  const cmp = $("cmpbtn"), bar = $("cmpbar"), ca = $("cmpa"), cb = $("cmpb");
  if ($("clearall")) $("clearall").onclick = clearAll;
  const runCmp = () => { input.value = `${ca.value} to ${cb.value}`; input.dispatchEvent(new Event("input")); };
  if (cmp && bar) {
    cmp.onclick = () => {
      if (!bar.hidden) {   // closing the bar: leave the comparison, back to the default view
        closeCompare();
        if (parseBuildPair(state.q)) { input.value = ""; state.q = ""; render(); }
        return;
      }
      if (sg.mode) { sg.mode = ""; sg.prev = ""; input.placeholder = Q_HINT; hideSugg();
        document.querySelectorAll("#startfrom .chip[data-mode]").forEach((x) => x.classList.remove("on")); }
      bar.hidden = !bar.hidden;
      cmp.classList.toggle("on", !bar.hidden);
      cmp.setAttribute("aria-expanded", String(!bar.hidden));
      cmp.textContent = bar.hidden ? "Compare two builds" : "Compare two builds ▴";
      if (!bar.hidden) { fillCompare(true); ca.focus(); }
    };
    ca.onchange = cb.onchange = runCmp;
    $("cmpswap").onclick = () => { [ca.value, cb.value] = [cb.value, ca.value]; runCmp(); };
  }
  document.querySelectorAll("#startfrom .chip[data-mode]").forEach((b) => (b.onclick = () => {
    const on = sg.mode !== b.dataset.mode;
    if (!on) { cancelMode(); input.focus(); return; }
    if (!sg.mode) sg.prev = input.value;   // remember the search, to put it back if they change their mind
    if (closeCompareWasOpen()) sg.prev = "";   // a comparison isn't put back: they chose another way in
    sg.mode = b.dataset.mode;
    document.querySelectorAll("#startfrom .chip[data-mode]").forEach((x) => x.classList.toggle("on", x === b));
    input.placeholder = MODE_HINT[sg.mode];
    input.value = "";
    if (state.q) { state.q = ""; render(); }   // don't leave the old results on screen
    input.focus();
    loadNames().then(showSugg);
  }));
}

// ---- Jump links between the four ways in ----
const jl = (params, text) => `<a class="jl" href="#${new URLSearchParams(Object.assign({ v: state.ver }, params)).toString()}">${esc(text)}</a>`;
function jumpsRow(parts) {
  const bits = parts.filter(([, links]) => links.length).map(([h, links]) => `<span class="jh">${esc(h)}:</span> ${links.join(" ")}`);
  return bits.length ? `<div class="jumps">${bits.join(" ")}</div>` : "";
}
function patternsForFile(name) {
  const base = name.replace(/\.[^.]+$/, "").toLowerCase();
  return ((state.tshoot || {}).patterns || []).filter((p) => (p.files || []).includes(name) || p.match.some((m) => m === base));
}
init().catch((e) => { $("months").innerHTML = `<p class="muted">Couldn't load the data (${esc(e.message)}). Try refreshing.</p>`; });
