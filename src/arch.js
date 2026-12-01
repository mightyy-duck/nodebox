'use strict';
// Architecture view and diagnosis, built from the code alone (no AI): components, how they depend on each other,
// the main request path, and what is wrong with the structure (cycles, tight coupling, hotspots, layer breaks).

const fs = require('fs');
const path = require('path');
const { resolveBase, gitChanges } = require('./git');

const LANE_NAMES = { ui: 'Browser / UI', srv: 'Server', db: 'Data stores', az: 'External / cloud' };
const LOWER = /^(src\/)?(lib|utils?|services?|server|db|models?|core|domain|repositories)\//;
const UPPER = /^(src\/)?(components?|app|pages|hooks|views?|ui)\//;

/** Group files into about 8-14 components by folder: split the biggest folders, fold the tiny ones. */
function groupFiles(files) {
  const key = (f, depth) => { const p = f.split('/'); return p.length === 1 ? '(root)' : p.slice(0, Math.min(depth, p.length - 1)).join('/'); };
  let groups = new Map();
  const add = (m, k, f) => { if (!m.has(k)) m.set(k, []); m.get(k).push(f); };
  for (const f of files) add(groups, key(f, 1), f);
  // folders of a single file belong to their parent (or the root)
  const fold = () => { for (const [k, v] of [...groups]) if (v.length < Math.max(3, files.length * 0.015) && groups.size > 8 && k !== '(root)') { const parent = k.includes('/') ? k.split('/').slice(0, -1).join('/') : '(root)'; groups.delete(k); for (const f of v) add(groups, parent, f); } };
  fold();
  const frozen = new Set();
  for (let round = 0; round < 10; round++) {
    const cand = [...groups].filter(([k]) => k !== '(root)' && !frozen.has(k)).sort((a, b) => b[1].length - a[1].length)[0];
    if (!cand || groups.size >= 20) break;
    if (groups.size >= 9 && cand[1].length < files.length * 0.2) break;
    const depth = cand[0].split('/').length + 1;
    if (!cand[1].some((f) => f.split('/').length > depth)) { frozen.add(cand[0]); continue; }
    groups.delete(cand[0]);
    for (const f of cand[1]) add(groups, key(f, depth), f);
    fold();
  }
  // never more than 18 boxes on one page: fold the smallest into their parent
  while (groups.size > 18) { const small = [...groups].filter(([k]) => k !== '(root)').sort((a, b) => a[1].length - b[1].length)[0]; if (!small) break; const parent = small[0].includes('/') ? small[0].split('/').slice(0, -1).join('/') : '(root)'; groups.delete(small[0]); for (const f of small[1]) add(groups, parent, f); }
  return groups;
}

/** Strongly connected groups (Tarjan, iterative): a group of 2+ files that import each other in a ring. */
function cycles(nodes, adj) {
  let idx = 0; const index = new Map(), low = new Map(), on = new Set(), stack = [], out = [];
  for (const root of nodes) {
    if (index.has(root)) continue;
    const work = [[root, 0]];
    while (work.length) {
      const [v, i] = work[work.length - 1];
      if (i === 0) { index.set(v, idx); low.set(v, idx); idx++; stack.push(v); on.add(v); }
      const nb = [...(adj.get(v) || [])];
      if (i < nb.length) {
        work[work.length - 1][1]++;
        const w = nb[i];
        if (!index.has(w)) work.push([w, 0]);
        else if (on.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
      } else {
        work.pop();
        if (work.length) { const u = work[work.length - 1][0]; low.set(u, Math.min(low.get(u), low.get(v))); }
        if (low.get(v) === index.get(v)) { const comp = []; let w; do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v); if (comp.length > 1) out.push(comp); }
      }
    }
  }
  return out;
}

function buildArch(sc, flows, opts = {}) {
  const m = sc.model, g = m.graph;
  const files = [...sc.files.values()].filter((f) => !f.error && !sc.isTestFile(f.rel));
  const fileSet = new Set(files.map((f) => f.rel));
  const groups = groupFiles(files.map((f) => f.rel));
  const compOf = new Map(); const comps = new Map();
  for (const [k, list] of groups) {
    const c = { id: k, label: k, files: list.sort(), functions: 0, loc: 0, lane: 'srv', fanIn: 0, fanOut: 0, issues: 0, kinds: {}, routes: 0, pages: 0, changed: 0, hot: 0 };
    const laneCount = {};
    for (const f of list) {
      compOf.set(f, c); const fi = sc.files.get(f);
      c.functions += Object.keys(fi.decls || {}).filter((n) => n !== '<module>').length; c.loc += fi.lines || 0;
      const l = sc.laneOf(f); laneCount[l] = (laneCount[l] || 0) + 1;
    }
    c.lane = Object.entries(laneCount).sort((a, b) => b[1] - a[1])[0][0];
    comps.set(k, c);
  }
  for (const r of m.routes) { const c = compOf.get(r.file); if (c) { if (r.kind === 'page') c.pages++; else if (r.kind === 'api') c.routes++; } }

  // file graph from the call graph (type-only imports are not in it)
  const fileEdges = new Map(); // "a>b" -> {from,to,type,conf}
  const externals = new Map();
  for (const [from, list] of g.out) {
    const ff = from.split('::')[0]; if (!fileSet.has(ff)) continue;
    for (const e of list) {
      const n = g.nodes.get(e.to);
      if (n && n.pkg) { const ex = externals.get(n.pkg) || { id: 'pkg:' + n.pkg, label: n.pkg, lane: n.lane, users: new Map() }; ex.users.set(compOf.get(ff).id, (ex.users.get(compOf.get(ff).id) || 0) + 1); externals.set(n.pkg, ex); continue; }
      const tf = e.to.split('::')[0]; if (tf === ff || !fileSet.has(tf)) continue;
      const k = ff + '>' + tf, cur = fileEdges.get(k);
      if (!cur) fileEdges.set(k, { from: ff, to: tf, types: new Set([e.type]), guess: e.conf === 'guess' });
      else { cur.types.add(e.type); if (e.conf !== 'guess') cur.guess = false; }
    }
  }
  // component graph
  const cEdges = new Map();
  for (const e of fileEdges.values()) {
    const a = compOf.get(e.from), b = compOf.get(e.to); if (a === b) continue;
    const k = a.id + '>' + b.id; const cur = cEdges.get(k) || { from: a.id, to: b.id, weight: 0, types: new Set(), guess: true };
    cur.weight++; e.types.forEach((t) => cur.types.add(t)); if (!e.guess) cur.guess = false; cEdges.set(k, cur);
  }
  for (const e of cEdges.values()) { comps.get(e.from).fanOut++; comps.get(e.to).fanIn++; }
  for (const c of comps.values()) c.instability = c.fanIn + c.fanOut ? +(c.fanOut / (c.fanIn + c.fanOut)).toFixed(2) : 0;

  // ---------- findings ----------
  const findings = [];
  const addF = (f) => { f.id = 'f' + (findings.length + 1); findings.push(f); return f; };
  const importLine = (fromFile, toFile) => { const fi = sc.files.get(fromFile); const imp = fi && fi.imports.find((i) => sc.resolve(fromFile, i.spec) === toFile); return imp ? imp.line : 1; };

  // 1. dependency cycles between files (imports only), and between components
  const impAdj = new Map();
  for (const e of fileEdges.values()) if (e.types.has('import') && !e.guess) { if (!impAdj.has(e.from)) impAdj.set(e.from, new Set()); impAdj.get(e.from).add(e.to); }
  for (const comp of cycles([...impAdj.keys()], impAdj).sort((a, b) => b.length - a.length).slice(0, 25)) {
    const set = new Set(comp), cs = [...new Set(comp.map((f) => compOf.get(f).id))];
    const ring = []; for (const e of fileEdges.values()) if (set.has(e.from) && set.has(e.to) && e.types.has('import')) ring.push(e);
    addF({ kind: 'cycle', severity: comp.length >= 6 ? 'high' : comp.length >= 3 ? 'medium' : 'low', title: `${comp.length} files import each other in a ring`, detail: comp.slice(0, 8).join(' ⇄ ') + (comp.length > 8 ? ' …' : ''), files: comp.slice(0, 12).map((f) => ({ file: f, line: 1 })), components: cs, links: ring.slice(0, 40).map((e) => [e.from, e.to]),
      fix: `Break the import cycle between ${comp.slice(0, 4).join(', ')}${comp.length > 4 ? ' and ' + (comp.length - 4) + ' more' : ''}: move the shared part into a new file that both import, or pass it in as an argument. Keep behaviour the same and run the tests.` });
  }
  const cAdj = new Map();
  for (const e of cEdges.values()) if (!e.guess) { if (!cAdj.has(e.from)) cAdj.set(e.from, new Set()); cAdj.get(e.from).add(e.to); }
  for (const comp of cycles([...cAdj.keys()], cAdj).slice(0, 10)) {
    addF({ kind: 'cycle', scope: 'component', severity: comp.length > 3 ? 'high' : 'medium', title: `${comp.length} components depend on each other in a ring`, detail: comp.join(' ⇄ '), files: [], components: comp, links: [...cEdges.values()].filter((e) => comp.includes(e.from) && comp.includes(e.to)).map((e) => [e.from, e.to]),
      fix: `The folders ${comp.join(', ')} depend on each other in a ring. Decide which one is lower level and remove the dependency that points the wrong way (move the shared code down, or invert it with an argument).` });
  }
  // 2. tight coupling: two components that depend on each other a lot, and hubs that everything touches
  for (const e of cEdges.values()) {
    const back = cEdges.get(e.to + '>' + e.from);
    if (back && e.from < e.to && e.weight >= 6 && back.weight >= 6) addF({ kind: 'coupling', severity: e.weight + back.weight >= 30 ? 'high' : 'medium', title: `${e.from} and ${e.to} are tightly coupled`, detail: `${e.weight} file links one way, ${back.weight} the other way`, files: [], components: [e.from, e.to], links: [[e.from, e.to]], fix: `${e.from} and ${e.to} import each other in many places (${e.weight} and ${back.weight} links). Merge them, or extract the shared part so only one side depends on the other.` });
  }
  const outs = [...comps.values()].map((c) => c.fanOut);
  const mean = outs.reduce((a, b) => a + b, 0) / (outs.length || 1), sd = Math.sqrt(outs.reduce((a, b) => a + (b - mean) ** 2, 0) / (outs.length || 1));
  for (const c of comps.values()) if (c.fanOut >= 5 && c.fanOut > mean + sd * 1.5 && c.files.length >= 3) addF({ kind: 'coupling', severity: 'low', title: `${c.label} depends on ${c.fanOut} other components`, detail: `instability ${c.instability}: it changes whenever any of them changes`, files: [], components: [c.id], links: [], fix: `${c.label} reaches into ${c.fanOut} other folders. Check whether it does more than one job and split it.` });
  // 3. complexity hotspots (decisions and length)
  const hot = [];
  for (const f of files) for (const [n, d] of Object.entries(f.decls || {})) {
    if (n === '<module>' || !d.cc) continue;
    const lines = (d.end || d.line) - d.line + 1;
    if (d.cc >= 15 || lines >= 120) hot.push({ file: f.rel, name: n, line: d.line, cc: d.cc, lines, score: d.cc + lines / 10 });
  }
  hot.sort((a, b) => b.score - a.score);
  for (const h of hot.slice(0, 15)) addF({ kind: 'hotspot', severity: h.cc >= 50 || h.lines >= 400 ? 'high' : h.cc >= 25 ? 'medium' : 'low', title: `${h.name}() is hard to follow`, detail: `${h.cc} decision points over ${h.lines} lines`, files: [{ file: h.file, line: h.line }], components: [compOf.get(h.file).id], links: [], fix: `Split ${h.name}() in ${h.file}:${h.line} (${h.cc} decision points, ${h.lines} lines) into smaller functions that each do one thing. Do not change behaviour; run the tests after each step.` });
  // 4. layer breaks
  const layer = new Map();
  const addLayer = (rule, title, from, to, line, fix) => { const k = rule + '|' + from; if (!layer.has(k)) layer.set(k, { rule, title, from, items: [], fix }); layer.get(k).items.push({ to, line }); };
  for (const e of fileEdges.values()) {
    const a = sc.files.get(e.from), b = sc.files.get(e.to); if (!a || !b || !e.types.has('import')) continue;
    if (a.client && (b.serverOnly || /(^|\/)route\.[cm]?[jt]sx?$/.test(b.rel))) addLayer('ui-server', 'Browser code imports server code', e.from, e.to, importLine(e.from, e.to), 'Move what the browser needs out of the server file into a shared file, or call it through an API route.');
    else if (LOWER.test(e.from) && UPPER.test(e.to) && !LOWER.test(e.to)) addLayer('low-high', 'Low-level code imports UI or app code', e.from, e.to, importLine(e.from, e.to), 'Low-level code (lib, utils, services) should not know about components or pages. Move the shared part down, or pass it in as an argument.');
    else if (/(^|\/)route\.[cm]?[jt]sx?$/.test(e.from) && b.client) addLayer('route-ui', 'An API route imports a client component', e.from, e.to, importLine(e.from, e.to), 'An API route should not import UI code. Move the shared logic to lib/.');
  }
  for (const [from, list] of g.out) {
    const ff = from.split('::')[0], a = sc.files.get(ff); if (!a || !a.client || !fileSet.has(ff)) continue;
    for (const e of list) { const n = g.nodes.get(e.to); if (n && n.pkg && n.lane === 'db') { const imp = a.imports.find((i) => i.spec === n.pkg || i.spec.startsWith(n.pkg + '/')); addLayer('ui-db', 'Browser code uses a data store package', ff, 'package ' + n.pkg, imp ? imp.line : 1, 'The browser should not talk to the database client directly. Call an API route or a server action instead.'); } }
  }
  for (const v of [...layer.values()].slice(0, 40)) addF({ kind: 'layer', severity: v.rule === 'ui-db' || v.rule === 'ui-server' ? 'high' : 'medium', title: v.title, detail: `${v.from} → ${v.items.slice(0, 3).map((i) => i.to).join(', ')}${v.items.length > 3 ? ' …' : ''}`, files: [{ file: v.from, line: v.items[0].line }], components: [...new Set([compOf.get(v.from).id, ...v.items.map((i) => compOf.get(i.to) && compOf.get(i.to).id).filter(Boolean)])], links: v.items.filter((i) => fileSet.has(i.to)).map((i) => [v.from, i.to]), fix: `${v.title}: ${v.from}:${v.items[0].line} imports ${v.items.map((i) => i.to).slice(0, 3).join(', ')}. ${v.fix}` });
  const sev = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => sev[a.severity] - sev[b.severity]);
  findings.forEach((f, i) => { f.id = 'f' + (i + 1); for (const cid of new Set(f.components)) if (comps.has(cid)) comps.get(cid).issues++; });
  const hotFiles = new Set(hot.slice(0, 15).map((h) => h.file)); for (const c of comps.values()) c.hot = c.files.filter((f) => hotFiles.has(f)).length;

  // ---------- the main request path ----------
  let main = null;
  try { main = mainPath(sc, flows, compOf); } catch (_) { main = null; }

  return {
    project: { name: m.name, stats: m.stats },
    lanes: LANE_NAMES,
    components: [...comps.values()].map((c) => ({ id: c.id, label: c.label, lane: c.lane, files: c.files.length, functions: c.functions, loc: c.loc, fanIn: c.fanIn, fanOut: c.fanOut, instability: c.instability, issues: c.issues, hot: c.hot, routes: c.routes, pages: c.pages, fileList: c.files.slice(0, 60) })),
    edges: [...cEdges.values()].map((e) => ({ from: e.from, to: e.to, weight: e.weight, types: [...e.types], guess: e.guess })),
    externals: [...externals.values()].map((x) => ({ id: x.id, label: x.label, lane: x.lane, users: [...x.users].map(([c, n]) => ({ comp: c, n })) })),
    main, findings,
    summary: { high: findings.filter((f) => f.severity === 'high').length, medium: findings.filter((f) => f.severity === 'medium').length, low: findings.filter((f) => f.severity === 'low').length, cycles: findings.filter((f) => f.kind === 'cycle').length, hotspots: findings.filter((f) => f.kind === 'hotspot').length, layer: findings.filter((f) => f.kind === 'layer').length, coupling: findings.filter((f) => f.kind === 'coupling').length },
    // file-level links for the star map
    fileLinks: [...fileEdges.values()].filter((e) => compOf.get(e.from) !== compOf.get(e.to)).slice(0, 1500).map((e) => [e.from, e.to, e.guess ? 1 : 0]),
  };
}

/** The route whose flow crosses the most components and writes data: the main story of the app. */
function mainPath(sc, flows, compOf) {
  let best = null;
  const routes = sc.model.routes.filter((r) => r.kind === 'api').slice(0, 120);
  for (const r of routes) {
    const f = flows.get('r:' + r.method + ' ' + r.url + '|' + r.file + '|' + r.fn);
    if (!f || !f.steps) continue;
    const ids = []; for (const s of f.steps) { const c = s.file && compOf.get(s.file); const id = c ? c.id : s.pkg ? 'pkg:' + s.pkg : null; if (id && ids[ids.length - 1] !== id) ids.push(id); }
    const writes = (f.ops || []).filter((o) => o.rw === 'W').length;
    const score = ids.length * 2 + writes * 3 + (f.steps[0] && f.steps[0].lane === 'ui' ? 4 : 0);
    if (!best || score > best.score) best = { score, route: r.method + ' ' + r.url, id: 'r:' + r.method + ' ' + r.url + '|' + r.file + '|' + r.fn, path: ids, steps: f.steps.map((s) => ({ t: s.t, file: s.file || null, line: s.line || null, conf: s.conf, lane: s.lane })), summary: f.summary ? f.summary.text : '' };
  }
  return best;
}

/** PR / branch walkthrough: what changed against the base, which components, functions and routes it touches. */
function buildPr(sc, flows, arch, opts = {}) {
  const base = resolveBase(sc.root, opts.base);
  const changes = gitChanges(sc.root, base).filter((c) => /\.[cm]?[jt]sx?$/.test(c.file) || true);
  const g = sc.model.graph;
  const compOf = new Map(); for (const c of arch.components) for (const f of c.fileList) compOf.set(f, c.id);
  const fileInfo = (f) => sc.files.get(f);
  const out = { base, head: null, files: [], components: {}, routes: [], functions: [], stats: { files: 0, add: 0, del: 0 } };
  const changedFns = [];
  for (const c of changes) {
    const fi = fileInfo(c.file);
    const entry = { file: c.file, status: c.status, add: c.add, del: c.del, comp: compOf.get(c.file) || null, functions: [], code: !!fi };
    if (fi && !fi.error) {
      const decls = Object.entries(fi.decls || {}).filter(([n, d]) => n !== '<module>' && d.line).map(([n, d]) => ({ n, a: d.line, b: d.end || d.line }));
      const hit = new Map();
      for (const [ra, rb] of c.ranges.length ? c.ranges : (c.status === 'A' ? [[1, fi.lines || 1]] : [])) for (const d of decls) if (d.a <= rb && d.b >= ra) { const prev = hit.get(d.n); if (!prev) hit.set(d.n, d); }
      // keep the innermost declarations only
      const all = [...hit.values()];
      for (const d of all) if (!all.some((o) => o !== d && o.a >= d.a && o.b <= d.b && (o.a > d.a || o.b < d.b))) { entry.functions.push({ name: d.n, line: d.a }); changedFns.push(c.file + '::' + d.n); }
      if (!entry.functions.length && c.status !== 'D') changedFns.push(c.file + '::<module>');
    }
    out.files.push(entry); out.stats.files++; out.stats.add += c.add; out.stats.del += c.del;
    if (entry.comp) { const k = (out.components[entry.comp] = out.components[entry.comp] || { files: 0, functions: 0, add: 0, del: 0 }); k.files++; k.functions += entry.functions.length; k.add += c.add; k.del += c.del; }
  }
  // routes and pages whose flow runs through a changed function: walk the callers upward
  const routeNodes = new Map(sc.model.routes.filter((r) => r.kind !== 'middleware').map((r) => { const real = sc.resolveExport(r.file, r.fn); return [(real ? real.file + '::' + real.fn : r.file + '::' + r.fn), r]; }));
  const seen = new Map(); const q = [];
  for (const id of changedFns) { seen.set(id, { via: id, hops: 0 }); q.push(id); }
  while (q.length && seen.size < 8000) {
    const cur = q.shift(), meta = seen.get(cur);
    if (meta.hops >= 12) continue;
    for (const r of g.rev.get(cur) || []) { if (seen.has(r.from) || sc.isTestFile(r.from.split('::')[0])) continue; seen.set(r.from, { via: meta.via, hops: meta.hops + 1 }); q.push(r.from); }
  }
  for (const [id, r] of routeNodes) if (seen.has(id)) out.routes.push({ route: r.kind === 'page' ? 'Page ' + r.url : r.method + ' ' + r.url, id: r.kind === 'page' ? 'p:' + r.url + '|' + r.file : 'r:' + r.method + ' ' + r.url + '|' + r.file + '|' + r.fn, via: seen.get(id).via.replace('::', ' → '), hops: seen.get(id).hops });
  out.routes.sort((a, b) => a.hops - b.hops);
  out.functions = [...new Set(changedFns)].slice(0, 80);
  return out;
}

function prMarkdown(pr, arch) {
  const out = [`# What changed${pr.base ? ' since ' + pr.base : ''}`, '', `${pr.stats.files} file(s), +${pr.stats.add} −${pr.stats.del}`, ''];
  const comps = Object.entries(pr.components).sort((a, b) => b[1].add + b[1].del - (a[1].add + a[1].del));
  if (comps.length) { out.push('## Components touched', ''); for (const [c, k] of comps) out.push(`- **${c}**: ${k.files} file(s), +${k.add} −${k.del}`); out.push(''); }
  if (pr.routes.length) { out.push('## Routes and pages that run through changed code', ''); for (const r of pr.routes.slice(0, 25)) out.push(`- ${r.route}  _(via ${r.via})_`); out.push(''); }
  out.push('## Files', '');
  for (const f of pr.files.slice(0, 60)) out.push(`- \`${f.file}\` ${f.status === 'A' ? '(new)' : f.status === 'D' ? '(deleted)' : ''} +${f.add} −${f.del}${f.functions.length ? ' — ' + f.functions.slice(0, 6).map((x) => '`' + x.name + '()`:' + x.line).join(', ') : ''}`);
  out.push('', '```mermaid', prMermaid(pr, arch), '```');
  return out.join('\n');
}

function prMermaid(pr, arch) {
  const id = (s) => 'C' + [...arch.components].findIndex((c) => c.id === s);
  const lab = (s) => String(s).replace(/["<>{}\[\]|;#()]/g, ' ');
  const out = ['flowchart LR'];
  const touched = new Set(Object.keys(pr.components));
  for (const c of arch.components) if (touched.has(c.id)) out.push(`  ${id(c.id)}["${lab(c.label)}<br/>${pr.components[c.id].files} file(s) changed"]:::chg`);
  for (const e of arch.edges) if (touched.has(e.from) && touched.has(e.to)) out.push(`  ${id(e.from)} --> ${id(e.to)}`);
  pr.routes.slice(0, 8).forEach((r, i) => out.push(`  R${i}(["${lab(r.route)}"]):::route`));
  out.push('  classDef chg fill:#ffd9a0,stroke:#e0583f,color:#222;', '  classDef route fill:#e8e3ff,stroke:#7a6cff,color:#222;');
  return out.join('\n');
}

/** The story: frames with a caption each, for the player and the video. */
function storyOf(arch, pr) {
  const frames = [];
  const lab = (id) => (arch.components.find((c) => c.id === id) || { label: String(id).replace(/^pkg:/, '') }).label;
  frames.push({ title: arch.project.name, caption: `${arch.project.stats.files} files in ${arch.components.length} components. ${arch.summary.high} serious and ${arch.summary.medium + arch.summary.low} smaller structure issues found.`, focus: [] });
  if (pr && pr.files.length) {
    frames.push({ title: 'What changed', caption: `${pr.stats.files} file(s), +${pr.stats.add} −${pr.stats.del}${pr.base ? ' since ' + pr.base : ''}. ${pr.routes.length} route(s) run through changed code.`, focus: Object.keys(pr.components), kind: 'pr' });
    for (const [c, k] of Object.entries(pr.components).sort((a, b) => b[1].add + b[1].del - (a[1].add + a[1].del)).slice(0, 6)) frames.push({ title: lab(c), caption: `${k.files} file(s) changed (+${k.add} −${k.del}), ${k.functions} function(s) touched.`, focus: [c], kind: 'pr' });
  }
  if (arch.main) {
    frames.push({ title: 'The main request: ' + arch.main.route, caption: arch.main.summary || 'Follow one request from the browser down to the data.', focus: arch.main.path, kind: 'path' });
    arch.main.path.forEach((id, i) => { const c = arch.components.find((x) => x.id === id); frames.push({ title: `${i + 1}. ${lab(id)}`, caption: c ? `${c.files} files, ${c.functions} functions${c.routes ? ', ' + c.routes + ' API route(s)' : ''}${c.issues ? '. ' + c.issues + ' structure issue(s) here.' : '.'}` : 'External service or data store.', focus: [id], kind: 'path' }); });
  }
  for (const f of arch.findings.slice(0, 4)) frames.push({ title: f.title, caption: f.detail, focus: f.components, kind: 'finding', severity: f.severity });
  return frames;
}

function archAscii(arch) {
  const out = [`${arch.project.name}: ${arch.components.length} components`];
  for (const lane of ['ui', 'srv', 'db', 'az']) {
    const cs = arch.components.filter((c) => c.lane === lane), ex = arch.externals.filter((x) => x.lane === lane);
    if (!cs.length && !ex.length) continue;
    out.push('', LANE_NAMES[lane]);
    for (const c of cs) out.push(`  ${c.label.padEnd(34)} ${String(c.files).padStart(4)} files ${String(c.functions).padStart(5)} fn${c.issues ? '   ⚠ ' + c.issues + ' issue(s)' : ''}`);
    for (const x of ex) out.push(`  ${x.label.padEnd(34)} used by ${x.users.map((u) => u.comp).join(', ')}`);
  }
  if (arch.main) out.push('', 'Main path: ' + arch.main.route + '\n  ' + arch.main.path.join(' → '));
  return out.join('\n');
}

function archMermaid(arch) {
  const lab = (s) => String(s).replace(/["<>{}\[\]|;#()]/g, ' ');
  const idx = new Map(arch.components.map((c, i) => [c.id, 'C' + i]));
  const out = ['flowchart LR'];
  for (const lane of ['ui', 'srv', 'db', 'az']) {
    const cs = arch.components.filter((c) => c.lane === lane), ex = arch.externals.filter((x) => x.lane === lane);
    if (!cs.length && !ex.length) continue;
    out.push(`  subgraph L_${lane}["${LANE_NAMES[lane]}"]`);
    for (const c of cs) out.push(`    ${idx.get(c.id)}["${lab(c.label)}<br/>${c.files} files${c.issues ? ' · ' + c.issues + ' issues' : ''}"]`);
    ex.forEach((x, i) => { idx.set(x.id, 'X_' + lane + i); out.push(`    X_${lane}${i}[("${lab(x.label)}")]`); });
    out.push('  end');
  }
  for (const e of arch.edges) if (e.weight >= 2) out.push(`  ${idx.get(e.from)} ${e.guess ? '-.->' : '-->'} ${idx.get(e.to)}`);
  for (const x of arch.externals) for (const u of x.users) out.push(`  ${idx.get(u.comp)} --> ${idx.get(x.id)}`);
  return out.join('\n');
}

function diagnoseText(arch) {
  const s = arch.summary, out = [`${arch.project.name}: ${s.high} high, ${s.medium} medium, ${s.low} low  (${s.cycles} cycles · ${s.coupling} coupling · ${s.hotspots} hotspots · ${s.layer} layer breaks)`];
  for (const sev of ['high', 'medium', 'low']) {
    const list = arch.findings.filter((f) => f.severity === sev); if (!list.length) continue;
    out.push('', sev.toUpperCase());
    for (const f of list) { out.push(`  [${f.kind}] ${f.title}\n      ${f.detail}`); for (const x of f.files.slice(0, 3)) out.push(`      ${x.file}:${x.line}`); }
  }
  return out.join('\n');
}

module.exports = { buildArch, buildPr, prMarkdown, prMermaid, storyOf, archAscii, archMermaid, diagnoseText, groupFiles, cycles };
