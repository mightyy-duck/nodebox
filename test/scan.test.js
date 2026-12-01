'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { Scanner } = require('../src/scanner');
const { Flows } = require('../src/flows');

const root = path.join(__dirname, 'fixture');
const sc = new Scanner(root); sc.scan();
const flows = new Flows(sc);

test('finds the route and the client call site', () => {
  const r = sc.model.routes.find((x) => x.url === '/api/items');
  assert.ok(r, 'route found'); assert.strictEqual(r.method, 'GET'); assert.strictEqual(r.file, 'app/api/items/route.ts');
  assert.strictEqual(sc.laneOf('components/List.tsx'), 'ui');
});

test('route flow runs component -> client call -> route -> service -> db function -> package pg', () => {
  const f = flows.get('r:GET /api/items|app/api/items/route.ts|GET');
  const names = f.steps.map((s) => s.t);
  assert.deepStrictEqual(names, ['List()', 'loadItems()', 'GET()', 'getItems()', 'listItems()', 'pool', 'pg']);
  assert.deepStrictEqual(f.steps.map((s) => s.lane), ['ui', 'ui', 'srv', 'srv', 'srv', 'srv', 'db']);
  assert.match(f.steps[4].files[0][0], /^lib\/db\.ts:\d+/);
});

test('function flow follows callers and callees', () => {
  const f = flows.get('f:lib/items.ts::getItems');
  const names = f.steps.map((s) => s.t);
  assert.ok(names.includes('GET()') && names.includes('listItems()') && names.at(-1) === 'pg');
});

test('refuses a folder that is not a node project', () => {
  const { isNodeProject } = require('../src/server');
  assert.strictEqual(isNodeProject(path.join(__dirname)), false);
});

test('project checker accepts a node project and explains why it refuses others', () => {
  const { checkProject } = require('../src/projects');
  const ok = checkProject(root);
  assert.strictEqual(ok.ok, true); assert.strictEqual(ok.info.name, 'fixture-shop');
  const no = checkProject(path.join(__dirname));          // a folder without package.json
  assert.strictEqual(no.ok, false); assert.match(no.checks.find((c) => !c.ok).detail, /package\.json/);
  assert.strictEqual(checkProject(require('os').homedir()).ok, false);   // too broad
  assert.strictEqual(checkProject('/definitely/not/here').ok, false);
});

test('older CommonJS projects (Node 14 style) are read: require, module.exports, exports.x, Express routes', () => {
  const root2 = path.join(__dirname, 'fixture-cjs');
  const sc2 = new Scanner(root2); const m = sc2.scan();
  assert.strictEqual(m.engines, '>=14');
  const r = m.routes.find((x) => x.url === '/users/:id');
  assert.ok(r, 'express route found'); assert.strictEqual(r.method, 'GET'); assert.strictEqual(r.fn, 'showUser');
  const f = new Flows(sc2).get('r:GET /users/:id|src/server.js|showUser');
  assert.deepStrictEqual(f.steps.map((s) => s.t), ['server.js', 'showUser()', 'getUser()', 'findUser()', 'pool', 'pg']);
});

test('chain: whole-app tree with grouped pages, and a page chain with layouts and a foldable subtree', () => {
  const sc3 = new Scanner(root); sc3.scan();
  const fl = new Flows(sc3);
  const app = fl.chain('e:app');
  const kids = app.nodes[app.rootId].children.map((c) => app.nodes[c].label);
  assert.ok(kids.some((k) => k.startsWith('API routes')), 'API routes group');
  const r = fl.chain('r:GET /api/items|app/api/items/route.ts|GET');
  const labels = []; (function walk(id) { const n = r.nodes[id]; labels.push(n.label); n.children.forEach(walk); })(r.rootId);
  assert.deepStrictEqual(labels, ['GET()', 'getItems()', 'listItems()', 'pool', 'pg']);
  const lazy = fl.chain('', { ref: 'lib/items.ts::getItems' });
  assert.ok(lazy.lazy && lazy.nodes[lazy.rootId].children.length >= 1, 'lazy expansion returns the subtree');
});

// ---------- fixture-factory: factories, injected objects, wrappers, layers (roadmap from the ACFExtension delegation work) ----------
const froot = path.join(__dirname, 'fixture-factory');
const fsc = new Scanner(froot); fsc.scan();
const fflows = new Flows(fsc);
const startId = 'r:POST /api/things/start|app/api/things/start/route.ts|POST';
const stopId = 'r:POST /api/things/stop|app/api/things/stop/route.ts|POST';
const titles = (f) => f.steps.map((s) => s.t.replace(/\s+·.*$/, ''));

test('factory methods and inner helpers are nodes with file:line (createX().method)', () => {
  const svc = fsc.files.get('lib/things/service.ts');
  for (const n of ['createService.start', 'createService.stop', 'createService.status', 'createService.audit']) assert.ok(svc.decls[n] && svc.decls[n].line, n);
  assert.strictEqual(svc.decls['createService.start'].member, 'member');
  assert.strictEqual(svc.decls['createService.audit'].member, 'helper');
  const sql = fsc.files.get('lib/things/sql-directory.ts');
  assert.ok(sql.decls['createSqlDirectory.canActFor'] && sql.decls['createSqlDirectory.run']);
  const names = fflows.list().find((c) => c.name === 'Function').items.map((i) => i.title);
  assert.ok(names.includes('createSqlDirectory.canActFor()') && names.includes('createCosmosStore.setActive()'), 'methods are findable');
  assert.ok(!names.includes('createSqlDirectory.run()'), 'private helpers are not listed as functions');
});

test('start ends: SQL call + Cosmos upsert + Cosmos create; stop: Cosmos delete + create and NO SQL (never a confident wrong end)', () => {
  const st = fflows.get(startId), sp = fflows.get(stopId);
  const ops = (f) => f.ops.map((o) => o.pkg + ' ' + o.op).sort();
  assert.deepStrictEqual(ops(st), ['@azure/cosmos create', '@azure/cosmos upsert', 'mssql exec']);
  assert.deepStrictEqual(ops(sp), ['@azure/cosmos create', '@azure/cosmos delete']);
  assert.ok(!sp.ends.some((e) => e.pkg === 'mssql'), 'stop never reaches mssql');
  assert.ok(st.ends.some((e) => e.pkg === 'mssql') && st.ends.some((e) => e.pkg === '@azure/cosmos'));
  assert.match(st.summary.text, /writes: Cosmos upsert x1, Cosmos create x1/);
  assert.match(sp.summary.text, /writes: Cosmos delete x1, Cosmos create x1/);
  assert.ok(!/SQL/.test(sp.summary.text));
});

test('every hop carries a confidence: exact for imports and literal calls, guess for name matches', () => {
  const f = fflows.get(startId);
  assert.ok(f.steps.every((s) => s.conf === 'exact' || s.conf === 'guess'));
  const svc = f.steps.find((s) => s.t.startsWith('createService.start'));
  assert.strictEqual(svc.conf, 'guess', 'service.start() is matched by name');
  assert.strictEqual(f.steps.find((s) => s.t.startsWith('POST')).conf, 'exact');
  assert.strictEqual(f.conf, 'guess');
});

test('the UI entry is the real caller: start from tab.tsx, stop from menu.tsx, both through the hook', () => {
  const st = fflows.get(startId), sp = fflows.get(stopId);
  assert.strictEqual(st.steps[0].file, 'components/tab.tsx'); assert.strictEqual(sp.steps[0].file, 'components/menu.tsx');
  assert.strictEqual(st.steps[1].file, 'hooks/use-things.ts'); assert.strictEqual(sp.steps[1].file, 'hooks/use-things.ts');
});

test('a method with several implementations lists them with the setting that chooses', () => {
  const f = fflows.get(startId);
  const alt = f.alternatives.find((a) => a.method === 'canActFor');
  assert.ok(alt && alt.impls.length === 2);
  assert.ok(alt.impls.some((t) => t.includes('fake-directory')) && alt.impls.some((t) => t.includes('sql-directory')));
  assert.strictEqual(alt.decides.env, 'DIR');
  assert.ok(f.settings.some((s) => s.name === 'DELEGATION_CONTAINER'));
});

test('middleware is a layer before the route, answers are listed', () => {
  const f = fflows.get(startId);
  const i = f.steps.findIndex((s) => s.layer === 'middleware');
  assert.ok(i > 0 && f.steps[i + 1].t.startsWith('POST'), 'middleware sits right before the route');
  assert.deepStrictEqual(f.outcomes.map((o) => o.code), [401, 403, 409, 503]);
});

test('a function flow for a method shows callers upstream and callees downstream', () => {
  const f = fflows.get('f:lib/things/cosmos-store.ts::createCosmosStore.setActive');
  const names = titles(f);
  assert.ok(names.includes('createService.start()') && names.at(-1) === '@azure/cosmos');
});

test('exports are valid text: ASCII, Mermaid sequence/flowchart, markdown with file:line', () => {
  const exp = require('../src/export');
  const f = fflows.get(startId);
  const seq = exp.render(f, 'sequence');
  assert.match(seq, /^sequenceDiagram/); assert.ok(!/[;#]/.test(seq.replace(/^.*Note over.*$/gm, '')), 'no stray separators');
  for (const l of seq.split('\n').filter((x) => /participant/.test(x))) assert.ok(!/[(),]/.test(l.replace(/^\s*participant P\d+ as /, '')), l);
  assert.match(exp.render(f, 'flowchart'), /^flowchart TD\n  N1\["/);
  assert.match(exp.render(f, 'markdown'), /`lib\/things\/service\.ts:\d+`/);
  assert.match(exp.render(f, 'ascii'), /WRITE upsert/);
  assert.throws(() => exp.render(f, 'nope'));
});

test('structure of a factory: inner helpers and returned methods with lines', () => {
  const exp = require('../src/export');
  const st = exp.structureOf(fsc, 'createSqlDirectory');
  assert.deepStrictEqual(st.items.map((i) => i.name + ':' + i.kind), ['run:helper', 'readList:helper', 'listActFor:method', 'canActFor:method']);
  assert.ok(st.items.every((i) => i.line > 0));
  assert.match(exp.structureClassDiagram(st), /classDiagram[\s\S]*-run\(\)[\s\S]*\+canActFor\(\)/);
});

test('trace follows a name: set, read, env, header', () => {
  const { traceName } = require('../src/trace');
  const h = traceName(fsc, 'x-internal-user');
  assert.ok(h.some((x) => x.role === 'set' && x.file === 'middleware.ts'));
  assert.ok(h.some((x) => x.role === 'read' && x.file === 'lib/things/http.ts'));
  assert.ok(traceName(fsc, 'DELEGATION_CONTAINER').some((x) => x.role === 'read' && x.how.startsWith('env')));
});

test('config keys: a type is flattened to key paths with where each is read', () => {
  const { configKeys } = require('../src/trace');
  const k = configKeys(fsc, 'Store');
  assert.deepStrictEqual(k.keys.map((x) => x.path), ['setActive', 'clearActive', 'appendAudit']);
});

test('stale curated step: a.b() is checked as a method, a git rename is suggested for a missing file', () => {
  const step = { files: [['lib/things/service.ts', 'createService(), service.start()']] };
  assert.ok(fflows.refsOf(step)[0].ok);
  assert.strictEqual(fflows.refsOf({ files: [['lib/things/service.ts', 'service.gone()']] })[0].ok, false);
  assert.strictEqual(fflows.refsOf({ files: [['lib/things/missing.ts', 'x()']] })[0].ok, false);
});

// ---------- architecture, diagnosis, PR walkthrough ----------
const fsx = require('fs'), osx = require('os'), cp = require('child_process');
function tmpProject() {
  const d = fsx.mkdtempSync(path.join(osx.tmpdir(), 'nodebox-arch-'));
  const w = (f, t) => { fsx.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fsx.writeFileSync(path.join(d, f), t); };
  w('package.json', JSON.stringify({ name: 'arch-demo', dependencies: { next: '15.0.0', pg: '8.0.0' } }));
  w('lib/a.ts', "import { b } from './b';\nexport function a() { return b(); }\n");
  w('lib/b.ts', "import { a } from './a';\nexport function b() { return a(); }\n");
  w('lib/db.ts', "import { Pool } from 'pg';\nconst pool = new Pool();\nexport function rows() { return pool.query('select 1'); }\n");
  w('components/Widget.tsx', "'use client';\nimport { Pool } from 'pg';\nimport { rows } from '../lib/db';\nexport function Widget() { const p = new Pool(); return <div>{String(!!p)}{String(!!rows)}</div>; }\n");
  w('lib/big.ts', 'export function big(x: number) {\n' + Array.from({ length: 20 }, (_, i) => `  if (x === ${i}) return ${i};`).join('\n') + '\n  return -1;\n}\n');
  w('app/api/rows/route.ts', "import { rows } from '@/lib/db';\nexport async function GET() { return Response.json(await rows()); }\n");
  w('tsconfig.json', JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['./*'] } } }));
  const g = (...a) => cp.execFileSync('git', ['-C', d, ...a], { stdio: 'ignore' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('add', '.'); g('commit', '-q', '-m', 'init');
  g('checkout', '-q', '-b', 'feature');
  w('lib/db.ts', "import { Pool } from 'pg';\nconst pool = new Pool();\nexport function rows() { return pool.query('select 2'); }\n");
  g('add', '.'); g('commit', '-q', '-m', 'change query');
  return d;
}

test('diagnosis finds the ring of imports, the browser code using a database package, and the hotspot', () => {
  const A = require('../src/arch');
  const d = tmpProject(); const s = new Scanner(d); s.scan();
  const arch = A.buildArch(s, new Flows(s));
  const by = (k) => arch.findings.filter((f) => f.kind === k);
  const cyc = by('cycle').find((f) => f.files.some((x) => x.file === 'lib/a.ts'));
  assert.ok(cyc && cyc.files.some((x) => x.file === 'lib/b.ts'), 'a <-> b ring');
  assert.ok(by('layer').some((f) => f.title === 'Browser code uses a data store package' && f.files[0].file === 'components/Widget.tsx'));
  assert.ok(by('hotspot').some((f) => f.title === 'big() is hard to follow' && f.files[0].file === 'lib/big.ts'), '21 decision points is over the bar of 15');
  assert.ok(arch.findings.every((f) => f.fix && f.severity), 'every finding has a severity and a fix task for an agent');
  assert.ok(arch.components.length >= 3 && arch.components.every((c) => c.id));
  assert.ok(arch.externals.some((x) => x.label === 'pg' && x.lane === 'db'));
  assert.ok(arch.main && arch.main.route === 'GET /api/rows', 'main path is the route that reaches the data');
  assert.match(A.archMermaid(arch), /^flowchart LR/);
  assert.match(A.diagnoseText(arch), /cycle/);
});

test('PR walkthrough: changed files, functions and the routes that run through them', () => {
  const A = require('../src/arch');
  const d = tmpProject(); const s = new Scanner(d); s.scan(); const fl = new Flows(s);
  const arch = A.buildArch(s, fl);
  const pr = A.buildPr(s, fl, arch, { base: 'main' });
  assert.strictEqual(pr.base, 'main');
  assert.deepStrictEqual(pr.files.map((f) => f.file), ['lib/db.ts']);
  assert.deepStrictEqual(pr.files[0].functions.map((f) => f.name), ['rows']);
  assert.ok(pr.routes.some((r) => r.route === 'GET /api/rows'), 'the route runs through the changed function');
  assert.ok(Object.keys(pr.components).length === 1);
  assert.match(A.prMarkdown(pr, arch), /GET \/api\/rows/);
  assert.match(A.prMermaid(pr, arch), /classDef chg/);
  const frames = A.storyOf(arch, pr);
  assert.ok(frames.some((f) => f.title === 'What changed') && frames[0].title === 'arch-demo');
});

test('component grouping stays readable on a big folder tree', () => {
  const A = require('../src/arch');
  const files = []; for (const top of ['app', 'components', 'lib', 'utils']) for (let i = 0; i < 60; i++) files.push(`${top}/sub${i % 12}/f${i}.ts`);
  const g = A.groupFiles(files);
  assert.ok(g.size >= 4 && g.size <= 18, 'groups: ' + g.size);
});
