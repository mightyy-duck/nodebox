/* NodeBox architecture view: the whole system on one page (components in trust-boundary bands, the main request path),
   the diagnosis (star map + findings), the PR / branch overlay and the story player with video export.
   Needs index.html globals: $, get, toast */
"use strict";
window.NodeArch = (function () {
  const NS = "http://www.w3.org/2000/svg";
  const LANES = ["ui", "srv", "db", "az"];
  const SEV = { high: "#ff5470", medium: "#ffb02e", low: "#6aa8ff" };
  const A = { data: null, pr: null, view: "map", sel: null, finding: null, story: null, box: null, info: null, timer: null, recording: false };
  const css = (n) => getComputedStyle(document.body).getPropertyValue(n).trim() || "#888";
  const el = (n, a = {}, p) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (p) p.appendChild(e); return e; };
  const h = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const laneColor = (l) => css("--l-" + l);
  const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
  const worst = (f) => (f.some((x) => x.severity === "high") ? "high" : f.some((x) => x.severity === "medium") ? "medium" : "low");
  const compFindings = (id) => A.data.findings.filter((f) => f.components.includes(id));

  async function render(box, info) {
    A.box = box; A.info = info;
    box.innerHTML = '<div class="archload">Reading the architecture…</div>';
    const d = await get("/api/arch");
    if (!d || d.error) { box.innerHTML = '<div class="archload">Not ready: ' + ((d && d.error) || "scan failed") + "</div>"; return; }
    A.data = d; A.sel = null; A.finding = null; A.story = null;
    if (A.pr) A.pr = await get("/api/pr?base=" + encodeURIComponent(A.pr.requested || "")) || null;
    draw();
  }

  /* ---------- page ---------- */
  function draw() {
    const d = A.data, box = A.box;
    box.innerHTML = "";
    const bar = h("div", "archbar");
    const tab = (id, label) => { const b = h("button", A.view === id ? "on" : "", label); b.onclick = () => { A.view = id; A.sel = null; draw(); }; bar.appendChild(b); };
    tab("map", "Architecture"); tab("star", "Star map");
    const s = d.summary;
    bar.appendChild(h("span", "archsum", `${d.components.length} components · ${s.high ? s.high + " serious" : "no serious"} · ${s.medium + s.low} smaller issues`));
    bar.appendChild(h("span", "archgap"));
    const base = h("input"); base.placeholder = "base branch (auto)"; base.value = (A.pr && A.pr.requested) || ""; base.size = 16; base.title = "Compare with this branch or commit, empty = origin/main";
    const pr = h("button", A.pr ? "on" : "", A.pr ? "Hide what changed" : "What changed"); pr.title = "Mark what this branch changed (git diff against the base)";
    pr.onclick = async () => { if (A.pr) { A.pr = null; draw(); return; } pr.textContent = "reading git…"; const r = await get("/api/pr?base=" + encodeURIComponent(base.value.trim())); if (!r || r.error || (!r.files.length && !r.base)) { toast(r && r.error ? r.error : "No base branch found: type one, for example origin/main"); pr.textContent = "What changed"; return; } r.requested = base.value.trim(); A.pr = r; if (!r.files.length) toast("Nothing changed against " + r.base); draw(); };
    bar.append(base, pr);
    const st = h("button", A.story ? "on" : "", "Play story"); st.onclick = () => (A.story ? stopStory() : startStory()); bar.appendChild(st);
    const mm = h("button", "", "Copy as Mermaid"); mm.onclick = async () => { const t = toMermaid(); await navigator.clipboard.writeText(t); toast("Mermaid copied"); }; bar.appendChild(mm);
    box.appendChild(bar);
    const body = h("div", "archbody");
    const stage = h("div", "archstage"); body.appendChild(stage);
    const side = h("div", "archside"); body.appendChild(side);
    box.appendChild(body);
    A.stage = stage; A.side = side;
    if (A.view === "map") drawMap(stage); else drawStar(stage);
    drawSide(side);
    if (A.story) drawStoryBar(stage);
    A.info.innerHTML = '<div class="archhint">' + (A.view === "map" ? "Each box is a folder. Lines are imports and API calls; thicker means more. The orange line is the main request path. Click a box to see its files and findings." : "Each arc is a folder, each thin line a file that imports a file in another folder. Red lines are rings of files that import each other. Click a finding on the right to see it.") + "</div>";
  }

  /* ---------- architecture map ---------- */
  function layout() {
    const d = A.data, cols = {};
    LANES.forEach((l) => (cols[l] = []));
    for (const c of d.components) cols[c.lane === "you" ? "ui" : c.lane].push({ kind: "comp", id: c.id, c });
    for (const x of d.externals) cols[x.lane === "db" ? "db" : "az"].push({ kind: "ext", id: x.id, x });
    // order: the main path first, then by size
    const order = new Map((d.main ? d.main.path : []).map((id, i) => [id, i]));
    for (const l of LANES) cols[l].sort((a, b) => (order.has(a.id) ? order.get(a.id) : 99) - (order.has(b.id) ? order.get(b.id) : 99) || (b.c ? b.c.files : 0) - (a.c ? a.c.files : 0));
    const CW = 214, CH = 66, GX = 120, GY = 20, TOP = 46, PAD = 24;
    const pos = {}; let maxRows = 0; const used = LANES.filter((l) => cols[l].length);
    used.forEach((l, ci) => cols[l].forEach((n, ri) => { pos[n.id] = { x: PAD + ci * (CW + GX), y: TOP + ri * (CH + GY), w: CW, h: n.kind === "ext" ? 44 : CH, lane: l, n }; maxRows = Math.max(maxRows, ri + 1); }));
    return { pos, used, CW, CH, GX, GY, TOP, PAD, W: PAD * 2 + used.length * CW + (used.length - 1) * GX, H: TOP + maxRows * (CH + GY) + PAD };
  }

  function drawMap(stage) {
    const d = A.data, L = layout();
    const svg = el("svg", { class: "arch", viewBox: `0 0 ${L.W} ${L.H}`, width: "100%", style: `max-height:${Math.max(420, L.H)}px` });
    A.svg = svg; A.L = L;
    const defs = el("defs", {}, svg);
    for (const [id, col] of [["a", css("--faint")], ["m", css("--c")], ["s", css("--strong")]]) { const m = el("marker", { id: "arr" + id, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" }, defs); el("path", { d: "M0,0 L10,5 L0,10 z", fill: col }, m); }
    L.used.forEach((l, ci) => { const x = L.PAD + ci * (L.CW + L.GX) - 12; el("rect", { x, y: 8, width: L.CW + 24, height: L.H - 16, rx: 16, fill: laneColor(l), "fill-opacity": 0.06, stroke: laneColor(l), "stroke-opacity": 0.35, "stroke-dasharray": "5 5" }, svg); const t = el("text", { x: x + 14, y: 29, "font-size": 14, "font-weight": 700, fill: laneColor(l) }, svg); t.textContent = d.lanes[l] || l; });
    const mainSet = new Map(); if (d.main) d.main.path.forEach((id, i) => mainSet.set(id, i + 1));
    const mainEdge = (a, b) => { if (!d.main) return false; const p = d.main.path; for (let i = 0; i < p.length - 1; i++) if (p[i] === a && p[i + 1] === b) return true; return false; };
    const dim = (id) => (A.story && A.story.focus && A.story.focus.length && !A.story.focus.includes(id)) || (A.pr && !A.story && !A.pr.components[id] && !String(id).startsWith("pkg:"));
    // edges
    const edges = [];
    for (const e of d.edges) if (L.pos[e.from] && L.pos[e.to]) edges.push({ from: e.from, to: e.to, w: e.weight, guess: e.guess });
    for (const x of d.externals) for (const u of x.users) if (L.pos[u.comp] && L.pos[x.id]) edges.push({ from: u.comp, to: x.id, w: u.n, guess: false });
    const eg = el("g", {}, svg);
    for (const e of edges) {
      const a = L.pos[e.from], b = L.pos[e.to]; if (!a || !b) continue;
      const main = mainEdge(e.from, e.to), sel = A.sel && (A.sel === e.from || A.sel === e.to);
      let dpath;
      if (a.x === b.x) { const bulge = 70 + ((Math.abs(a.y - b.y) / 20) | 0) % 6 * 8; const x1 = a.x + a.w, y1 = a.y + a.h / 2, y2 = b.y + b.h / 2; dpath = `M${x1},${y1} C${x1 + bulge},${y1} ${x1 + bulge},${y2} ${x1},${y2}`; }
      else { const fwd = b.x > a.x, x1 = fwd ? a.x + a.w : a.x, x2 = fwd ? b.x : b.x + b.w, y1 = a.y + a.h / 2, y2 = b.y + b.h / 2, dx = (x2 - x1) / 2; dpath = `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`; }
      const faded = dim(e.from) || dim(e.to) || (A.sel && !sel && !main);
      el("path", { d: dpath, fill: "none", stroke: main ? css("--c") : sel ? css("--strong") : css("--faint"), "stroke-width": main ? 3.2 : Math.min(4, 1 + Math.log2(e.w + 1) * 0.55), "stroke-opacity": faded ? 0.07 : main ? 0.95 : sel ? 0.9 : 0.4, "stroke-dasharray": e.guess ? "4 4" : "", "marker-end": `url(#arr${main ? "m" : sel ? "s" : "a"})` }, eg);
    }
    // nodes
    for (const id in L.pos) {
      const p = L.pos[id], n = p.n, g = el("g", { style: "cursor:pointer", opacity: dim(id) ? 0.22 : 1 }, svg);
      const sel = A.sel === id, changed = A.pr && n.kind === "comp" && A.pr.components[id];
      el("rect", { x: p.x, y: p.y, width: p.w, height: p.h, rx: 12, fill: css("--node-fill"), stroke: changed ? css("--c") : sel ? css("--strong") : laneColor(p.lane), "stroke-width": changed || sel ? 2.6 : 1.4 }, g);
      el("rect", { x: p.x, y: p.y, width: p.w, height: p.h, rx: 12, fill: laneColor(p.lane), "fill-opacity": 0.08 }, g);
      const t = el("text", { x: p.x + 14, y: p.y + (n.kind === "ext" ? 26 : 26), "font-size": 15, "font-weight": 700, fill: css("--title"), "font-family": "ui-monospace, Menlo, Consolas, monospace" }, g); t.textContent = short(n.kind === "ext" ? n.x.label : n.c.label.replace("(root)", "root files"), 22);
      if (n.kind === "comp") {
        const sub = el("text", { x: p.x + 14, y: p.y + 48, "font-size": 12.5, fill: css("--desc") }, g);
        sub.textContent = `${n.c.files} files · ${n.c.functions} fn` + (n.c.routes ? ` · ${n.c.routes} API` : "") + (n.c.pages ? ` · ${n.c.pages} pages` : "");
        const f = compFindings(id);
        if (f.length) { const col = SEV[worst(f)]; el("circle", { cx: p.x + p.w - 16, cy: p.y + 16, r: 11, fill: col }, g); const b = el("text", { x: p.x + p.w - 16, y: p.y + 20, "text-anchor": "middle", "font-size": 11.5, "font-weight": 800, fill: "#111" }, g); b.textContent = f.length; }
        if (changed) { const chg = el("text", { x: p.x + p.w - 14, y: p.y + p.h - 10, "text-anchor": "end", "font-size": 11, "font-weight": 700, fill: css("--c") }, g); chg.textContent = `Δ ${changed.files} file${changed.files > 1 ? "s" : ""}  +${changed.add} −${changed.del}`; }
      } else { const sub = el("text", { x: p.x + 14, y: p.y + 40, "font-size": 11, fill: css("--desc") }, g); sub.textContent = "used by " + n.x.users.length + " folder" + (n.x.users.length > 1 ? "s" : ""); }
      if (mainSet.has(id)) { el("circle", { cx: p.x - 4, cy: p.y + 4, r: 12, fill: css("--c") }, g); const k = el("text", { x: p.x - 4, y: p.y + 9, "text-anchor": "middle", "font-size": 13, "font-weight": 800, fill: css("--num") }, g); k.textContent = mainSet.get(id); }
      g.addEventListener("click", () => { A.sel = A.sel === id ? null : id; draw(); });
    }
    stage.appendChild(svg);
  }

  /* ---------- star map (diagnosis) ---------- */
  function drawStar(stage) {
    const d = A.data, W = 860, Hh = 860, cx = W / 2, cy = Hh / 2, R = 330;
    const svg = el("svg", { class: "arch", viewBox: `0 0 ${W} ${Hh}`, width: "100%", style: "max-height:84vh" });
    A.svg = svg;
    const comps = [...d.components].sort((a, b) => LANES.indexOf(a.lane) - LANES.indexOf(b.lane) || a.id.localeCompare(b.id));
    const total = comps.reduce((s, c) => s + Math.max(1, c.files), 0), gap = 0.045;
    const span = Math.PI * 2 - gap * comps.length; let ang = -Math.PI / 2;
    const fileAt = new Map(), compMid = new Map();
    el("circle", { cx, cy, r: R, fill: "none", stroke: css("--line"), "stroke-width": 1.5 }, svg);
    for (const c of comps) {
      const a0 = ang, a1 = ang + span * (Math.max(1, c.files) / total); ang = a1 + gap;
      const f = compFindings(c.id), col = laneColor(c.lane);
      const pt = (a, r) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
      const [x0, y0] = pt(a0, R), [x1, y1] = pt(a1, R);
      el("path", { d: `M${x0},${y0} A${R},${R} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1},${y1}`, fill: "none", stroke: A.sel === c.id ? css("--strong") : col, "stroke-width": A.sel === c.id ? 14 : 10, "stroke-linecap": "round", style: "cursor:pointer" }, svg).addEventListener("click", () => { A.sel = A.sel === c.id ? null : c.id; draw(); });
      const mid = (a0 + a1) / 2; compMid.set(c.id, mid);
      const [lx, ly] = pt(mid, R + 24), left = Math.cos(mid) < -0.1;
      const t = el("text", { x: lx, y: ly + 4, "text-anchor": Math.abs(Math.cos(mid)) < 0.1 ? "middle" : left ? "end" : "start", "font-size": 11.5, "font-weight": 600, fill: css("--sub"), "font-family": "ui-monospace, Menlo, monospace" }, svg); t.textContent = short(c.label.replace("(root)", "root"), 22) + (f.length ? "  ⚠" + f.length : "");
      if (f.length) el("circle", { cx: pt(mid, R + 12)[0], cy: pt(mid, R + 12)[1], r: 4, fill: SEV[worst(f)] }, svg);
      c.fileList.forEach((file, i) => { const a = a0 + (a1 - a0) * ((i + 0.5) / Math.max(1, c.fileList.length)); fileAt.set(file, pt(a, R)); });
    }
    const lit = new Set(); const fl = A.finding ? A.data.findings.find((f) => f.id === A.finding) : null;
    if (fl) for (const [a, b] of fl.links || []) lit.add(a + ">" + b);
    const g = el("g", {}, svg), red = el("g", {}, svg);
    const curve = (p, q) => `M${p[0]},${p[1]} Q${cx},${cy} ${q[0]},${q[1]}`;
    for (const [a, b, guess] of d.fileLinks) {
      const p = fileAt.get(a), q = fileAt.get(b); if (!p || !q) continue;
      const selected = A.sel && (comps.find((c) => c.fileList.includes(a) || c.fileList.includes(b) ) && (d.components.find((c) => c.id === A.sel).fileList.includes(a) || d.components.find((c) => c.id === A.sel).fileList.includes(b)));
      const on = lit.has(a + ">" + b);
      el("path", { d: curve(p, q), fill: "none", stroke: on ? SEV.high : selected ? css("--c") : css("--faint"), "stroke-width": on ? 2.2 : selected ? 1.2 : 0.6, "stroke-opacity": on ? 1 : selected ? 0.8 : fl || A.sel ? 0.08 : 0.28, "stroke-dasharray": guess ? "3 3" : "" }, on ? red : g);
    }
    // component-level rings (cycles between folders)
    if (fl && fl.scope === "component") for (const [a, b] of fl.links) { const ma = compMid.get(a), mb = compMid.get(b); if (ma === undefined || mb === undefined) continue; el("path", { d: curve([cx + Math.cos(ma) * R, cy + Math.sin(ma) * R], [cx + Math.cos(mb) * R, cy + Math.sin(mb) * R]), fill: "none", stroke: SEV.high, "stroke-width": 3, "stroke-opacity": 0.9 }, red); }
    const t = el("text", { x: cx, y: cy - 6, "text-anchor": "middle", "font-size": 40, "font-weight": 800, fill: css("--strong") }, svg); t.textContent = d.findings.length;
    const t2 = el("text", { x: cx, y: cy + 20, "text-anchor": "middle", "font-size": 13, fill: css("--dim") }, svg); t2.textContent = "findings";
    stage.appendChild(svg);
  }

  /* ---------- right panel: details and findings ---------- */
  function drawSide(side) {
    const d = A.data;
    side.innerHTML = "";
    if (A.sel) {
      const c = d.components.find((x) => x.id === A.sel), ex = d.externals.find((x) => x.id === A.sel);
      if (c) {
        side.appendChild(h("h3", "", c.label.replace("(root)", "root files")));
        side.appendChild(h("div", "dim", `${c.files} files · ${c.functions} functions · ${c.loc} lines · in ${c.fanIn} · out ${c.fanOut} · instability ${c.instability}`));
        const ch = A.pr && A.pr.files.filter((f) => f.comp === c.id);
        if (ch && ch.length) { side.appendChild(h("h4", "", "Changed in this branch")); ch.slice(0, 14).forEach((f) => side.appendChild(h("div", "row", `${f.status === "A" ? "＋" : f.status === "D" ? "－" : "✎"} ${f.file}  +${f.add} −${f.del}${f.functions.length ? "  · " + f.functions.slice(0, 3).map((x) => x.name + "()").join(", ") : ""}`))); }
        side.appendChild(h("h4", "", "Files"));
        c.fileList.slice(0, 12).forEach((f) => side.appendChild(h("div", "row", f)));
        if (c.files > 12) side.appendChild(h("div", "dim", "… and " + (c.files - 12) + " more"));
      } else if (ex) { side.appendChild(h("h3", "", ex.label)); side.appendChild(h("div", "dim", "External package. Used by: " + ex.users.map((u) => u.comp).join(", "))); }
      const b = h("button", "", "Clear selection"); b.onclick = () => { A.sel = null; draw(); }; side.appendChild(b);
    }
    if (A.pr && !A.sel) {
      side.appendChild(h("h3", "", "What changed" + (A.pr.base ? " since " + A.pr.base : "")));
      side.appendChild(h("div", "dim", `${A.pr.stats.files} file(s) · +${A.pr.stats.add} −${A.pr.stats.del} · ${Object.keys(A.pr.components).length} component(s)`));
      if (A.pr.routes.length) { side.appendChild(h("h4", "", "Routes and pages that run through it")); A.pr.routes.slice(0, 12).forEach((r) => { const row = h("div", "row link", r.route); row.title = "via " + r.via; row.onclick = () => { location.hash = encodeURIComponent(r.id); location.reload(); }; side.appendChild(row); }); }
      const cp = h("button", "", "Copy as markdown"); cp.onclick = async () => { await navigator.clipboard.writeText(prText()); toast("Copied"); }; side.appendChild(cp);
    }
    const f = d.findings, s = d.summary;
    side.appendChild(h("h3", "", "Diagnosis"));
    side.appendChild(h("div", "dim", `${s.cycles} cycles · ${s.coupling} coupling · ${s.hotspots} hotspots · ${s.layer} layer breaks`));
    const list = A.sel ? f.filter((x) => x.components.includes(A.sel)) : f;
    if (!list.length) side.appendChild(h("div", "dim", A.sel ? "No findings for this component." : "Nothing found. The structure looks clean."));
    for (const x of list.slice(0, 40)) {
      const card = h("div", "finding" + (A.finding === x.id ? " on" : "")); card.tabIndex = 0; card.onkeydown = (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); card.click(); } };
      const top = h("div", "ftop"); const pill = h("span", "pill", x.severity); pill.style.background = SEV[x.severity]; top.append(pill, h("span", "kind", x.kind));
      card.append(top, h("div", "ft", x.title), h("div", "dim", x.detail));
      for (const fl of x.files.slice(0, 3)) card.appendChild(h("div", "row", fl.file + ":" + fl.line));
      const cp = h("button", "", "Copy fix task"); cp.onclick = async (ev) => { ev.stopPropagation(); await navigator.clipboard.writeText(x.fix); toast("Fix task copied: paste it to your coding agent"); }; card.appendChild(cp);
      card.onclick = () => { A.finding = A.finding === x.id ? null : x.id; if (x.links && x.links.length) A.view = "star"; draw(); };
      side.appendChild(card);
    }
  }

  /* ---------- text exports ---------- */
  function toMermaid() {
    const d = A.data, lab = (s) => String(s).replace(/["<>{}\[\]|;#()]/g, " ");
    const idx = new Map(d.components.map((c, i) => [c.id, "C" + i])); const out = ["flowchart LR"];
    for (const l of LANES) { const cs = d.components.filter((c) => c.lane === l), ex = d.externals.filter((x) => x.lane === l); if (!cs.length && !ex.length) continue; out.push(`  subgraph L_${l}["${d.lanes[l]}"]`); cs.forEach((c) => out.push(`    ${idx.get(c.id)}["${lab(c.label)}<br/>${c.files} files${c.issues ? " · " + c.issues + " issues" : ""}"]`)); ex.forEach((x, i) => { idx.set(x.id, "X_" + l + i); out.push(`    X_${l}${i}[("${lab(x.label)}")]`); }); out.push("  end"); }
    for (const e of d.edges) if (e.weight >= 2) out.push(`  ${idx.get(e.from)} ${e.guess ? "-.->" : "-->"} ${idx.get(e.to)}`);
    for (const x of d.externals) for (const u of x.users) out.push(`  ${idx.get(u.comp)} --> ${idx.get(x.id)}`);
    return out.join("\n");
  }
  function prText() { const p = A.pr; const out = [`# What changed${p.base ? " since " + p.base : ""}`, "", `${p.stats.files} file(s), +${p.stats.add} −${p.stats.del}`, ""]; for (const [c, k] of Object.entries(p.components)) out.push(`- **${c}**: ${k.files} file(s), +${k.add} −${k.del}`); out.push("", "Routes through changed code:"); p.routes.slice(0, 20).forEach((r) => out.push("- " + r.route)); return out.join("\n"); }

  /* ---------- story ---------- */
  async function startStory() {
    const r = await get("/api/story?pr=" + (A.pr ? 1 : 0));
    if (!r || !r.frames || !r.frames.length) { toast("No story to tell yet"); return; }
    A.view = "map"; A.story = { frames: r.frames, i: 0, playing: true, focus: r.frames[0].focus };
    draw(); tickStory();
  }
  function tickStory() { clearTimeout(A.timer); if (!A.story || !A.story.playing) return; A.timer = setTimeout(() => { if (!A.story) return; if (A.story.i < A.story.frames.length - 1) goStory(A.story.i + 1); else { A.story.playing = false; draw(); } }, 4200); }
  function goStory(i) { A.story.i = Math.max(0, Math.min(A.story.frames.length - 1, i)); A.story.focus = A.story.frames[A.story.i].focus; draw(); tickStory(); }
  function stopStory() { clearTimeout(A.timer); A.story = null; draw(); }
  function drawStoryBar(stage) {
    const S = A.story, f = S.frames[S.i];
    const bar = h("div", "storybar" + (f.kind === "finding" ? " warn" : ""));
    bar.append(h("div", "st", f.title), h("div", "sc", f.caption));
    const ctl = h("div", "sctl");
    const b = (t, fn, cls) => { const x = h("button", cls || "", t); x.onclick = fn; ctl.appendChild(x); return x; };
    b("◀", () => goStory(S.i - 1)); b(S.playing ? "Pause" : "Play", () => { S.playing = !S.playing; if (S.playing && S.i >= S.frames.length - 1) S.i = 0; draw(); tickStory(); }); b("▶", () => goStory(S.i + 1));
    ctl.appendChild(h("span", "dim", `${S.i + 1} / ${S.frames.length}`));
    b(A.recording ? "Recording…" : "Export video", exportVideo, "primary"); b("Close", stopStory);
    bar.appendChild(ctl); stage.appendChild(bar);
  }

  /* video: draw each frame of the story on a 1920x1080 canvas and record it (WebM) */
  async function exportVideo() {
    if (A.recording || !A.story) return;
    if (!window.MediaRecorder) { toast("This browser cannot record video"); return; }
    A.recording = true; const S = A.story; S.playing = false; clearTimeout(A.timer);
    const cv = document.createElement("canvas"); cv.width = 1920; cv.height = 1080; const ctx = cv.getContext("2d");
    const stream = cv.captureStream(30); const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported("video/webm;codecs=vp9") ? "video/webm;codecs=vp9" : "video/webm", videoBitsPerSecond: 8e6 });
    const chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise((r) => (rec.onstop = r)); rec.start();
    try {
      for (let i = 0; i < S.frames.length; i++) {
        S.i = i; S.focus = S.frames[i].focus; draw();
        const img = await svgImage(A.svg);
        const bg = css("--bg"); const f = S.frames[i];
        const paint = () => {
          ctx.fillStyle = bg; ctx.fillRect(0, 0, 1920, 1080);
          const k = Math.min(1840 / img.width, 800 / img.height), w = img.width * k, hh = img.height * k;
          ctx.drawImage(img, (1920 - w) / 2, 40, w, hh);
          ctx.fillStyle = css("--panel"); ctx.fillRect(0, 880, 1920, 200); ctx.fillStyle = css("--c"); ctx.fillRect(0, 880, 1920, 5);
          ctx.fillStyle = css("--strong"); ctx.font = "700 46px -apple-system, Segoe UI, sans-serif"; ctx.fillText(f.title, 70, 950);
          ctx.fillStyle = css("--sub"); ctx.font = "400 30px -apple-system, Segoe UI, sans-serif"; wrapText(ctx, f.caption, 70, 1000, 1780, 40);
          ctx.fillStyle = css("--dim"); ctx.font = "400 22px -apple-system, sans-serif"; ctx.fillText(`${i + 1} / ${S.frames.length}   NodeBox`, 1700, 1050);
        };
        const end = performance.now() + 3600; while (performance.now() < end) { paint(); await new Promise((r) => setTimeout(r, 100)); }
      }
    } finally { rec.stop(); await done; A.recording = false; }
    const blob = new Blob(chunks, { type: "video/webm" }), a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = (A.data.project.name || "nodebox") + "-story.webm"; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("Video saved (" + Math.round(blob.size / 1024) + " KB, WebM)"); draw();
  }
  function wrapText(ctx, text, x, y, max, lh) { const words = String(text).split(" "); let line = ""; let yy = y; for (const w of words) { const t = line ? line + " " + w : w; if (ctx.measureText(t).width > max && line) { ctx.fillText(line, x, yy); line = w; yy += lh; } else line = t; } ctx.fillText(line, x, yy); }
  function svgImage(svg) {
    return new Promise((res, rej) => { const c = svg.cloneNode(true); c.setAttribute("xmlns", NS); const vb = svg.viewBox.baseVal; c.setAttribute("width", vb.width * 2); c.setAttribute("height", vb.height * 2); c.removeAttribute("style"); const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(c)); });
  }

  return { _state: A, _export: () => exportVideo(), render, active: () => !!A.box && document.body.classList.contains("archmode"), reset: () => { clearTimeout(A.timer); A.story = null; } };
})();
