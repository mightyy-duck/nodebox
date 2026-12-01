#!/usr/bin/env node
'use strict';
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { createServer, isNodeProject } = require('../src/server');
const { Scanner } = require('../src/scanner');
const { Flows } = require('../src/flows');

const args = process.argv.slice(2);
const cmd = ['serve', 'scan', 'check', 'flow', 'structure', 'trace', 'keys', 'git', 'draft', 'arch', 'diagnose', 'pr', 'help'].includes(args[0]) ? args.shift() : 'serve';
const opt = (n) => { const i = args.indexOf('--' + n); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = (n) => { const i = args.indexOf('--' + n); if (i < 0) return false; args.splice(i, 1); return true; };
const baseRef = opt('base'), flowsFile = opt('flows'), port = +(opt('port') || 0), format = opt('format'), asJson = flag('json'), open = flag('open'), fix = flag('fix'), yes = flag('yes');
const target = args.find((a) => !a.startsWith('--')) ;
const needsText = ['flow', 'structure', 'trace', 'keys', 'draft', 'pr_never'].includes(cmd);
const dir = path.resolve(needsText ? (args[1] ? args[0] : '.') : (target || '.'));

function usage() {
  console.log(`NodeBox: explain a Node project as animated flows (local, read-only, live).

  nodebox serve [dir] [--port N] [--flows file] [--open]   start the local app for a project folder
  nodebox scan  [dir] [--json]                              print what was found (routes, files, functions)
  nodebox check [dir] [--flows file]                        check a curated flows.json against the code (exit 1 on drift)
  nodebox flow  [dir] <text> [--format ascii|sequence|flowchart|markdown]
                                                            print one flow (first item or function whose title contains <text>)
                                                            sequence / flowchart = Mermaid, markdown = notes with file:line
  nodebox structure [dir] <function> [--format ascii|class] inner functions and returned methods of a function, with lines
  nodebox trace [dir] <name>                                where a claim, env variable, header or key is set and read
  nodebox keys  [dir] <TypeName>                            keys of a config type and where each one is read
  nodebox git   [dir]                                       branch, uncommitted files and which flows they touch (read-only git)
  nodebox arch  [dir] [--format ascii|mermaid|json]         the architecture on one page: components, trust boundaries, main path
  nodebox diagnose [dir] [--format json]                    dependency cycles, tight coupling, complexity hotspots, layer breaks (with a fix task each)
  nodebox pr    [dir] [--base <ref>] [--format markdown|mermaid|json]
                                                            what a branch changed: components, functions, routes that run through it
  nodebox draft [dir] <text>                                print a curated flows.json skeleton made from an auto flow
  nodebox check [dir] --fix --yes                           also rewrite the curated file where git knows the new file name

Only Node projects (a package.json) are supported.`);
}

function needNode() { if (!isNodeProject(dir)) { console.error('NodeBox supports Node projects only: no package.json in ' + dir); process.exit(2); } }

(async () => {
  if (cmd === 'help') return usage();
  needNode();
  if (cmd === 'serve') {
    const s = await createServer({ root: dir, port, flows: flowsFile });
    console.log('NodeBox serving ' + dir + '\n  ' + s.url + '  (this computer only; Ctrl+C to stop)');
    if (open) spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [s.url], { stdio: 'ignore', detached: true }).unref();
    return;
  }
  const sc = new Scanner(dir); const model = sc.scan();
  const fl = new Flows(sc, { flows: flowsFile }); const cur = fl.loadCurated();
  if (cmd === 'scan') {
    if (asJson) return console.log(JSON.stringify({ name: model.name, framework: model.framework, stats: model.stats, routes: model.routes.map(({ pattern, ...r }) => r) }, null, 2));
    console.log(model.name, JSON.stringify(model.stats), JSON.stringify(model.framework));
    for (const r of model.routes) console.log(r.method.padEnd(10), r.url.padEnd(40), r.file + '::' + r.fn);
    return;
  }
  if (cmd === 'check') {
    if (!cur) { console.log('No curated flows file found (looked for .nodebox/flows.json, ~/.nodebox/flows/<name>.json, --flows).'); return; }
    let bad = 0, total = 0;
    for (const c of fl.curated.categories) for (const it of c.items) {
      const f = fl.getCurated(it.id);
      f.steps.forEach((s, i) => { total++; for (const r of s.refs || []) if (!r.ok) { bad++; console.log(`STALE  ${c.name} > ${it.title} > step ${i + 1} (${s.t}): ${r.file} ${r.missing.join(', ')}` + (r.suggest ? `\n         -> maybe ${r.suggest.file}  (${r.suggest.why})` : '')); } });
    }
    console.log(`${total} steps checked against ${model.stats.files} files: ${bad} stale reference(s)  [${cur}]`);
    if (fix) {
      const r = fl.fixCurated();
      if (!r || !r.done.length) console.log('--fix: nothing git can rename for you.');
      else if (!yes) { console.log('--fix would rewrite ' + cur + ':'); r.done.forEach(([a, b]) => console.log('   ' + a + '  ->  ' + b)); console.log('Run again with --fix --yes to write it.'); }
      else { fs.writeFileSync(cur, r.raw); console.log('--fix: rewrote ' + cur + ' (' + r.done.length + ' file name(s)).'); }
    }
    process.exit(bad ? 1 : 0);
  }
  const pickFlow = (text) => {
    const t = text.toLowerCase(); let hit = null;
    for (const c of fl.list()) { hit = c.items.find((i) => i.title.toLowerCase().includes(t)); if (hit) break; }
    if (!hit) { console.error('no flow matches "' + text + '"'); process.exit(1); }
    return fl.get(hit.id);
  };
  const exp = require('../src/export');
  if (cmd === 'flow') {
    const f = pickFlow(args[1] || args[0] || '');
    if (format) return console.log(exp.render(f, format));
    console.log(f.title + '\n' + f.sub + '\n');
    f.steps.forEach((s, i) => console.log(`${i + 1}. [${s.lane}] ${s.t}${s.conf === 'guess' ? '   ~guess' : ''}${s.layer ? '   (' + s.layer + ')' : ''}${s.changed ? '   [' + s.changed + ']' : ''}\n     ${(s.files || []).map((x) => x.join('  →  ')).join('\n     ')}${(s.ops || []).map((o) => '\n     · ' + (o.rw === 'R' ? 'READ' : o.rw === 'W' ? 'WRITE' : 'CALL') + ' ' + o.op + (o.arg ? ' ' + o.arg : o.dyn ? ' (named by ' + o.dyn + ')' : '') + '  [' + o.pkg + ']').join('')}`));
    if (f.summary) console.log('\n' + f.summary.text);
    for (const a of f.alternatives || []) console.log(`${a.method}() has ${a.impls.length} implementations: ${a.impls.map((t) => t.split('::')[1]).join(' | ')}${a.decides ? '   chosen by ' + a.decides.cond + ' (' + a.decides.file + ':' + a.decides.line + ')' : ''}`);
    if (f.outcomes && f.outcomes.length) console.log('answers: ' + f.outcomes.map((o) => o.code).join(', '));
    if (f.settings && f.settings.length) console.log('settings read on the way: ' + f.settings.map((x) => x.name).join(', '));
    if (f.git && (f.git.uncommitted || f.git.unpushed)) console.log(`git: ${f.git.uncommitted} step(s) uncommitted, ${f.git.unpushed} not on ${f.git.upstream}`);
    return;
  }
  if (cmd === 'arch' || cmd === 'diagnose' || cmd === 'pr') {
    const A = require('../src/arch'); const arch = A.buildArch(sc, fl);
    if (cmd === 'arch') return console.log(format === 'json' ? JSON.stringify(arch, null, 2) : format === 'mermaid' ? A.archMermaid(arch) : A.archAscii(arch));
    if (cmd === 'diagnose') {
      if (format === 'json') return console.log(JSON.stringify({ summary: arch.summary, findings: arch.findings }, null, 2));
      console.log(A.diagnoseText(arch));
      return process.exit(arch.summary.high ? 1 : 0);
    }
    const pr = A.buildPr(sc, fl, arch, { base: baseRef || undefined });
    if (!pr.base && !pr.files.length) return console.log('No base branch found to compare with (try --base origin/main).');
    return console.log(format === 'json' ? JSON.stringify(pr, null, 2) : format === 'mermaid' ? A.prMermaid(pr, arch) : A.prMarkdown(pr, arch));
  }
  if (cmd === 'draft') return console.log(JSON.stringify(fl.draft(pickFlow(args[1] || args[0] || '')), null, 2));
  if (cmd === 'structure') {
    const st = exp.structureOf(sc, args[1] || args[0] || '');
    if (!st) { console.error('no function matches "' + (args[1] || args[0]) + '"'); process.exit(1); }
    return console.log(format === 'class' || format === 'mermaid' ? exp.structureClassDiagram(st) : exp.structureAscii(st));
  }
  if (cmd === 'trace') {
    const name = args[1] || args[0] || '';
    const hits = require('../src/trace').traceName(sc, name);
    if (!hits.length) return console.log('"' + name + '" is not found in the code.');
    let role = '';
    for (const h of hits) { if (h.role !== role) { role = h.role; console.log('\n' + { set: 'SET / produced', declare: 'declared', read: 'READ / consumed', mention: 'mentioned' }[role]); } console.log(`  ${h.file}:${h.line}  ${h.fn}()  ${h.how}${h.test ? '  (test)' : ''}\n      ${h.code}`); }
    return;
  }
  if (cmd === 'keys') {
    const r = require('../src/trace').configKeys(sc, args[1] || args[0] || '');
    if (!r) { console.error('no interface or type named "' + (args[1] || args[0]) + '"'); process.exit(1); }
    console.log(r.type + '  (' + r.file + ')');
    for (const k of r.keys) console.log(`  ${k.path}  ${k.leaf ? ': ' + k.type : ''}  declared :${k.line}\n${k.uses.map((u) => `      ${u.role === 'set' ? 'sets ' : 'reads'} ${u.file}:${u.line}  ${u.fn}()`).join('\n')}`);
    return;
  }
  if (cmd === 'git') {
    const g = fl.gitState();
    if (!g.ok) return console.log('Not a git repository (or git is not installed).');
    console.log(`branch ${g.branch}${g.upstream ? ' → ' + g.upstream + ` (ahead ${g.ahead}, behind ${g.behind})` : ' (no upstream)'}\nuncommitted files: ${g.dirty.length}`);
    const dirty = new Set(g.dirty), un = new Set(g.unpushed);
    for (const f of [...dirty]) console.log('  uncommitted  ' + f);
    for (const f of [...un]) if (!dirty.has(f)) console.log('  not on ' + g.upstream + '  ' + f);
    // which routes pass through a changed file
    const hit = [];
    for (const c of fl.list()) if (c.name === 'Route') for (const it of c.items) {
      const f = fl.get(it.id); const ch = f.steps.filter((s) => s.changed);
      if (ch.length) hit.push(`  ${it.title}  ←  ${[...new Set(ch.map((s) => s.file))].join(', ')}`);
    }
    console.log(hit.length ? '\nroutes whose flow touches a changed file:\n' + hit.join('\n') : '\nno route flow touches a changed file.');
    return;
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
