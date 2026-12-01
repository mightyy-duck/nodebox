'use strict';
// "Where is this name produced, passed on and read?": a token claim, an env variable, a header, a config key.
// Static: reads the code (AST), never runs it.

const fs = require('fs');
const path = require('path');

/** Every place `name` is set, read or mentioned. Roles: set (writes, object keys, headers set), read, declare, mention. */
function traceName(sc, name) {
  const ts = sc.ts, hits = [];
  for (const fi of sc.files.values()) {
    if (fi.error) continue;
    let text; try { text = fs.readFileSync(path.join(sc.root, fi.rel), 'utf8'); } catch (_) { continue; }
    if (!text.includes(name)) continue;
    const ext = path.extname(fi.rel);
    const sf = ts.createSourceFile(fi.rel, text, ts.ScriptTarget.Latest, true, ext === '.tsx' ? ts.ScriptKind.TSX : ext === '.jsx' ? ts.ScriptKind.JSX : ext === '.ts' ? ts.ScriptKind.TS : ts.ScriptKind.JS);
    const lines = text.split('\n');
    const decls = Object.entries(fi.decls).filter(([, d]) => d.line).sort((a, b) => a[1].line - b[1].line);
    const enclosing = (ln) => { let r = '<module>'; for (const [n, d] of decls) if (d.line <= ln) r = n; return r; };
    const add = (n, role, how) => {
      const ln = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
      if (hits.some((h) => h.file === fi.rel && h.line === ln && h.role === role)) return;
      hits.push({ file: fi.rel, line: ln, role, how, fn: enclosing(ln), code: (lines[ln - 1] || '').trim().slice(0, 120), test: sc.isTestFile(fi.rel) });
    };
    const isEnv = (n) => n.getText(sf) === 'process.env';
    const visit = (n) => {
      const p = n.parent;
      if (ts.isPropertyAccessExpression(n) && n.name.text === name) {
        if (isEnv(n.expression)) add(n, 'read', 'env ' + name);
        else if (p && ts.isBinaryExpression(p) && p.left === n && p.operatorToken.kind === ts.SyntaxKind.EqualsToken) add(n, 'set', 'property assigned');
        else add(n, 'read', 'property .' + name);
      } else if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression) && n.argumentExpression.text === name) {
        add(n, isEnv(n.expression) ? 'read' : p && ts.isBinaryExpression(p) && p.left === n ? 'set' : 'read', isEnv(n.expression) ? 'env ' + name : 'property ["' + name + '"]');
      } else if (ts.isPropertyAssignment(n) && (ts.isIdentifier(n.name) || ts.isStringLiteralLike(n.name)) && n.name.text === name) add(n, 'set', 'object key');
      else if (ts.isShorthandPropertyAssignment(n) && n.name.text === name) add(n, 'set', 'object key (shorthand)');
      else if (ts.isBindingElement(n) && ts.isIdentifier(n.name) && (((n.propertyName && n.propertyName.text) || n.name.text) === name)) add(n, 'read', 'destructured');
      else if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === name) add(n, 'declare', 'variable');
      else if (ts.isParameter(n) && ts.isIdentifier(n.name) && n.name.text === name) add(n, 'declare', 'parameter');
      else if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) && n.name && n.name.text === name) add(n, 'declare', 'function');
      else if (ts.isStringLiteralLike(n) && n.text === name && !(p && (ts.isPropertyAssignment(p) && p.name === n)) && !(p && ts.isElementAccessExpression(p))) {
        // headers.get('x') reads, headers.set('x') sets, anything else is a mention
        const call = p && ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) ? p.expression.name.text : null;
        if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) { /* module names are not values */ }
        else if (call && /^(get|has|getAll|getHeader|header)$/.test(call)) add(n, 'read', call + '("' + name + '")');
        else if (call && /^(set|append|setHeader|delete)$/.test(call)) add(n, 'set', call + '("' + name + '")');
        else add(n, 'mention', 'string "' + name + '"');
      } else if (ts.isIdentifier(n) && n.text === name && p && !ts.isPropertyAccessExpression(p) && !ts.isPropertyAssignment(p) && !ts.isBindingElement(p) && !ts.isVariableDeclaration(p) && !ts.isParameter(p) && !ts.isFunctionDeclaration(p) && !ts.isClassDeclaration(p) && !ts.isImportSpecifier(p) && !ts.isShorthandPropertyAssignment(p) && !ts.isPropertySignature(p) && !ts.isMethodDeclaration(p)) add(n, 'read', 'identifier');
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  const order = { set: 0, declare: 1, read: 2, mention: 3 };
  hits.sort((a, b) => (a.test - b.test) || (order[a.role] - order[b.role]) || a.file.localeCompare(b.file) || a.line - b.line);
  return hits;
}

/** Keys of a config type (interface / type alias) and where each leaf is read. `TypeName` is found in any file. */
function configKeys(sc, typeName) {
  const ts = sc.ts, defs = new Map();
  for (const fi of sc.files.values()) {
    if (fi.error) continue;
    let text; try { text = fs.readFileSync(path.join(sc.root, fi.rel), 'utf8'); } catch (_) { continue; }
    if (!/\b(interface|type)\s/.test(text)) continue;
    const sf = ts.createSourceFile(fi.rel, text, ts.ScriptTarget.Latest, true, /\.tsx$/.test(fi.rel) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    for (const st of sf.statements) {
      if ((ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) && st.name) defs.set(st.name.text, { sf, node: st, file: fi.rel });
    }
  }
  const root = defs.get(typeName);
  if (!root) return null;
  const keys = [];
  const members = (node) => ts.isInterfaceDeclaration(node) ? node.members : (ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type)) ? node.type.members : [];
  const walk = (sf, mems, prefix, depth, seen) => {
    for (const m of mems) {
      if (!(ts.isPropertySignature(m) || ts.isMethodSignature(m)) || !m.name) continue;
      const k = m.name.getText(sf).replace(/['"]/g, ''), full = prefix ? prefix + '.' + k : k;
      const t = ts.isMethodSignature(m) ? null : m.type;
      let inner = null, innerSf = sf;
      if (t && ts.isTypeLiteralNode(t)) inner = t.members;
      else if (t && ts.isTypeReferenceNode(t) && defs.has(t.typeName.getText(sf)) && !seen.has(t.typeName.getText(sf))) { const d = defs.get(t.typeName.getText(sf)); inner = members(d.node); innerSf = d.sf; seen = new Set([...seen, t.typeName.getText(sf)]); }
      keys.push({ path: full, key: k, type: t ? t.getText(sf).replace(/\s+/g, ' ').slice(0, 60) : (ts.isMethodSignature(m) ? '()' : ''), line: sf.getLineAndCharacterOfPosition(m.getStart(sf)).line + 1, file: defs.get(typeName).file, leaf: !inner });
      if (inner && depth < 6) walk(innerSf, inner, full, depth + 1, seen);
    }
  };
  walk(root.sf, members(root.node), '', 0, new Set([typeName]));
  // where is each key read? (property access / destructuring with that name, outside the type declaration)
  const cache = new Map();
  for (const k of keys) {
    if (!cache.has(k.key)) cache.set(k.key, traceName(sc, k.key).filter((h) => h.role !== 'declare' && !h.test && !(h.file === root.file && h.line === k.line)));
    k.uses = cache.get(k.key).slice(0, 12);
  }
  return { type: typeName, file: root.file, keys };
}

module.exports = { traceName, configKeys };
