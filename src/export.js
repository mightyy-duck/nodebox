'use strict';
// Export of flows and function structure as text you can paste into a note or a ticket:
// ASCII tree, Mermaid (sequence, flowchart, class) and markdown with file:line.

const clean = (s) => String(s == null ? '' : s).replace(/["`<>{}\[\]|;#]/g, ' ').replace(/[(),]/g, ' ').replace(/\s+/g, ' ').trim();
const loc = (s) => (s.file ? s.file + (s.line ? ':' + s.line : '') : (s.files && s.files[0] ? String(s.files[0][0]).split('  ')[0] : ''));
const mark = (s) => (s.conf === 'guess' ? ' (guess)' : '') + (s.changed ? ' [' + s.changed + ']' : '');
const title = (s) => String(s.t).replace(/\s+·\s+.*$/, '');
const opText = (o) => (o.rw === 'R' ? 'READ ' : o.rw === 'W' ? 'WRITE ' : 'CALL ') + o.op + (o.arg ? ' ' + o.arg : o.dyn ? ' (named by ' + o.dyn + ')' : '');

function toAscii(flow) {
  const out = [flow.title + '   ' + flow.sub];
  flow.steps.forEach((s, i) => {
    const pad = '   '.repeat(Math.min(i, 8));
    out.push(pad + (i ? '└─ ' : '') + s.t + (s.layer ? '' : '') + '   ' + loc(s) + mark(s));
    for (const o of s.ops || []) out.push(pad + (i ? '   ' : '') + '   · ' + opText(o) + '  (' + o.pkg + ')');
  });
  if (flow.summary) out.push('', flow.summary.text);
  if (flow.ends && flow.ends.length) out.push('ends: ' + [...new Set(flow.ends.map((e) => e.pkg + (e.conf === 'guess' ? ' (guess)' : '')))].join(', '));
  for (const a of flow.alternatives || []) out.push('alternatives for ' + a.method + '(): ' + a.impls.map((t) => t.split('::')[1]).join(' | ') + (a.decides ? '   chosen by ' + a.decides.cond : ''));
  if (flow.outcomes && flow.outcomes.length) out.push('answers: ' + flow.outcomes.map((o) => o.code).join(', '));
  return out.join('\n');
}

function toMermaidSequence(flow) {
  const out = ['sequenceDiagram'];
  flow.steps.forEach((s, i) => out.push(`  participant P${i + 1} as ${clean(title(s)) || 'step'}`));
  for (let i = 1; i < flow.steps.length; i++) {
    const s = flow.steps[i], arrow = s.conf === 'guess' ? '-->>' : '->>';
    out.push(`  P${i}${arrow}P${i + 1}: ${s.layer ? clean(s.layer) : s.pkg ? 'uses' : 'calls'}`);
  }
  flow.steps.forEach((s, i) => {
    const note = [loc(s), ...(s.ops || []).map(opText), s.changed ? s.changed : ''].filter(Boolean).map(clean).join(' / ');
    if (note) out.push(`  Note over P${i + 1}: ${note}`);
  });
  return out.join('\n');
}

function toMermaidFlowchart(flow) {
  const out = ['flowchart TD'];
  flow.steps.forEach((s, i) => out.push(`  N${i + 1}["${clean(title(s))}${loc(s) ? '<br/>' + clean(loc(s)) : ''}${(s.ops || []).slice(0, 3).map((o) => '<br/>' + clean(opText(o))).join('')}"]`));
  for (let i = 1; i < flow.steps.length; i++) out.push(flow.steps[i].conf === 'guess' ? `  N${i} -.->|guess| N${i + 1}` : `  N${i} --> N${i + 1}`);
  return out.join('\n');
}

function toMarkdown(flow) {
  const out = ['# ' + flow.title, '', flow.sub, ''];
  flow.steps.forEach((s, i) => {
    out.push(`${i + 1}. **${title(s)}**${s.layer ? ' _(' + s.layer + ')_' : ''} — \`${loc(s) || s.name}\`${s.conf === 'guess' ? ' _(guess)_' : ''}${s.changed ? ' ⚠ ' + s.changed : ''}`);
    for (const o of s.ops || []) out.push(`   - ${opText(o)} \`${o.pkg}\` line ${o.line}`);
    if (s.tests && s.tests.length) out.push(`   - tests: ${s.tests.map((t) => '`' + t + '`').join(', ')}`);
  });
  if (flow.summary) out.push('', '**Data:** ' + flow.summary.text);
  if (flow.outcomes && flow.outcomes.length) out.push('', '**Answers:** ' + flow.outcomes.map((o) => o.code).join(', '));
  if (flow.settings && flow.settings.length) out.push('', '**Settings read on the way:** ' + flow.settings.map((x) => '`' + x.name + '`').join(', '));
  for (const a of flow.alternatives || []) out.push('', `**${a.method}()** has ${a.impls.length} implementations: ${a.impls.map((t) => '`' + t.replace('::', ' → ') + '`').join(', ')}${a.decides ? ' · chosen by `' + a.decides.cond + '` (' + a.decides.file + ':' + a.decides.line + ')' : ''}`);
  if (flow.git) out.push('', `git: branch ${flow.git.branch}${flow.git.uncommitted ? ', ' + flow.git.uncommitted + ' step(s) uncommitted' : ''}${flow.git.unpushed ? ', ' + flow.git.unpushed + ' not on ' + flow.git.upstream : ''}`);
  return out.join('\n');
}

const FORMATS = { ascii: toAscii, sequence: toMermaidSequence, flowchart: toMermaidFlowchart, markdown: toMarkdown, md: toMarkdown, mermaid: toMermaidSequence };
function render(flow, fmt) { const f = FORMATS[fmt || 'ascii']; if (!f) throw new Error('unknown format ' + fmt + ' (ascii, sequence, flowchart, markdown)'); return f(flow); }

// ---------- structure of one function (a factory: its inner helpers and returned methods) ----------

/** Find declarations by name: "createSqlDirectory", "canActFor", "createSqlDirectory.run" or "file.ts::name". */
function findDecls(sc, text) {
  const t = String(text).trim(), hits = [];
  const [onlyFile, onlyName] = t.includes('::') ? t.split('::') : [null, t];
  for (const fi of sc.files.values()) {
    if (fi.error || sc.isTestFile(fi.rel) || (onlyFile && fi.rel !== onlyFile)) continue;
    for (const [name, d] of Object.entries(fi.decls)) if (name === onlyName || name.endsWith('.' + onlyName)) hits.push({ file: fi.rel, name, decl: d });
  }
  hits.sort((a, b) => (a.name === onlyName ? 0 : 1) - (b.name === onlyName ? 0 : 1));
  return hits;
}

function structureOf(sc, text) {
  const hit = findDecls(sc, text).find((h) => !h.decl.parent) || findDecls(sc, text)[0];
  if (!hit) return null;
  const fi = sc.files.get(hit.file);
  const parent = hit.decl.parent || hit.name;
  const items = Object.entries(fi.decls).filter(([n, d]) => d.parent === parent).map(([n, d]) => {
    const meta = fi.fnMeta[n] || { ops: [], calls: [] };
    const first = (d.doc || '').split(/(?<=\.)\s/)[0].slice(0, 100);
    return { name: n.slice(parent.length + 1), kind: d.member === 'member' ? 'method' : 'helper', line: d.line, doc: first, ops: meta.ops, calls: meta.calls, uses: [...(fi.fnUses[n] || [])].filter((u) => u.startsWith(parent + '.')).map((u) => u.slice(parent.length + 1)) };
  }).sort((a, b) => a.line - b.line);
  const root = fi.decls[parent];
  return { name: parent, file: hit.file, line: root ? root.line : hit.decl.line, factory: items.length > 0, doc: root ? (root.doc || '').slice(0, 160) : '', items, calls: (fi.fnMeta[parent] || {}).calls || [] };
}

function structureAscii(st) {
  const out = [`${st.name}()  ${st.file}:${st.line}${st.factory ? '   (factory: returns an object of ' + st.items.filter((i) => i.kind === 'method').length + ' methods)' : ''}`];
  if (st.doc) out.push('  ' + st.doc);
  st.items.forEach((it, i) => {
    const last = i === st.items.length - 1;
    out.push(`${last ? '└─' : '├─'} ${it.name}()  :${it.line}  ${it.kind === 'method' ? 'public' : 'private'}${it.doc ? '  — ' + it.doc : ''}`);
    const pad = last ? '   ' : '│  ';
    for (const o of it.ops) out.push(`${pad}   · ${opText(o)} (${o.pkg})`);
    if (it.uses.length) out.push(`${pad}   uses ${it.uses.map((u) => u + '()').join(', ')}`);
  });
  return out.join('\n');
}

function structureClassDiagram(st) {
  const out = ['classDiagram', `  class ${clean(st.name).replace(/\s/g, '_')} {`, '    <<factory>>'];
  for (const it of st.items) out.push(`    ${it.kind === 'method' ? '+' : '-'}${clean(it.name).replace(/\s/g, '_')}()${it.ops.length ? ' ' + clean(it.ops.map((o) => (o.rw === 'R' ? 'READ' : o.rw === 'W' ? 'WRITE' : 'CALL')).join(' ')) : ''}`);
  out.push('  }');
  for (const p of new Set(st.items.flatMap((i) => i.ops.map((o) => o.pkg)))) out.push(`  ${clean(st.name).replace(/\s/g, '_')} ..> ${p.replace(/[^\w]/g, '_')} : uses`);
  return out.join('\n');
}

module.exports = { render, toAscii, toMermaidSequence, toMermaidFlowchart, toMarkdown, structureOf, structureAscii, structureClassDiagram, findDecls, FORMATS };
