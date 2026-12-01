'use strict';
// Read-only git facts for a project folder: which files differ from HEAD / the upstream branch.
// Only runs `git rev-parse`, `git status`, `git diff --name-only`, `git rev-list --count`, `git log` (rename detection). Never anything that changes the repository.

const { execFileSync } = require('child_process');
const path = require('path');

function git(root, args) {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 8000, maxBuffer: 16 * 1024 * 1024 });
}

/** { ok, branch, upstream, ahead, behind, dirty: [rel], unpushed: [rel] } with paths relative to `root` (posix). */
function gitInfo(root) {
  try {
    const top = git(root, ['rev-parse', '--show-toplevel']).trim();
    const prefix = path.relative(top, root).split(path.sep).join('/');
    const rel = (f) => { f = f.trim(); if (!f) return null; if (prefix && !f.startsWith(prefix + '/')) return null; return prefix ? f.slice(prefix.length + 1) : f; };
    const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
    const dirty = new Set();
    for (const l of git(root, ['status', '--porcelain', '--untracked-files=all']).split('\n')) {
      if (l.length < 4) continue;
      const f = l.slice(3).split(' -> ').pop().replace(/^"|"$/g, '');
      const r = rel(f); if (r) dirty.add(r);
    }
    let upstream = null, ahead = 0, behind = 0; const unpushed = new Set();
    try {
      upstream = git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).trim();
      const [b, a] = git(root, ['rev-list', '--left-right', '--count', upstream + '...HEAD']).trim().split(/\s+/).map(Number);
      ahead = a || 0; behind = b || 0;
      for (const f of git(root, ['diff', '--name-only', upstream + '...HEAD']).split('\n')) { const r = rel(f); if (r) unpushed.add(r); }
    } catch (_) { /* no upstream */ }
    return { ok: true, branch, upstream, ahead, behind, dirty: [...dirty], unpushed: [...unpushed] };
  } catch (_) { return { ok: false, branch: null, upstream: null, ahead: 0, behind: 0, dirty: [], unpushed: [] }; }
}

/** Renames git knows about: { oldPath: newPath } (relative to root), newest first. */
function gitRenames(root) {
  const map = {};
  try {
    const top = git(root, ['rev-parse', '--show-toplevel']).trim();
    const prefix = path.relative(top, root).split(path.sep).join('/');
    const strip = (f) => (prefix ? (f.startsWith(prefix + '/') ? f.slice(prefix.length + 1) : null) : f);
    for (const l of git(root, ['log', '-M', '--diff-filter=R', '--name-status', '--format=', '-n', '400']).split('\n')) {
      const m = l.match(/^R\d*\t(.+)\t(.+)$/); if (!m) continue;
      const o = strip(m[1]), n = strip(m[2]);
      if (o && n && !map[o]) map[o] = n;
    }
    // follow chains a -> b -> c
    for (const k of Object.keys(map)) { let n = map[k], i = 0; while (map[n] && i++ < 5) n = map[n]; map[k] = n; }
  } catch (_) { /* no git */ }
  return map;
}

/** The branch to compare with: the given ref, else the upstream, else origin/main, main, master. */
function resolveBase(root, want) {
  const ok = (r) => { try { git(root, ['rev-parse', '--verify', '--quiet', r + '^{commit}']); return true; } catch (_) { return false; } };
  if (want) return ok(want) ? want : null;
  let up = null; try { up = git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).trim(); } catch (_) { /* none */ }
  const cur = (() => { try { return git(root, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(); } catch (_) { return ''; } })();
  const list = [up && up.replace(/^origin\//, '') !== cur ? up : null, 'origin/main', 'origin/master', 'main', 'master'].filter(Boolean);
  for (const r of list) if (ok(r) && r !== cur) return r;
  return null;
}

/** What changed compared with `base` (committed on this branch + working tree), per file with the new line ranges. Paths relative to root. */
function gitChanges(root, base) {
  const files = new Map();
  const get = (f) => { if (!files.has(f)) files.set(f, { file: f, status: 'M', add: 0, del: 0, ranges: [], from: null }); return files.get(f); };
  const run = (args) => { try { return git(root, args); } catch (_) { return ''; } };
  const spans = base ? [[base + '...HEAD'], ['HEAD']] : [['HEAD']];
  for (const sp of spans) {
    for (const l of run(['diff', '--relative', '-M', '--name-status', ...sp]).split('\n')) {
      const m = l.match(/^([AMDR])\d*\t(.+?)(?:\t(.+))?$/); if (!m) continue;
      const f = get(m[3] || m[2]); if (m[1] === 'R') f.from = m[2]; if (m[1] === 'A' || m[1] === 'D' || m[1] === 'R') f.status = m[1];
    }
    for (const l of run(['diff', '--relative', '-M', '--numstat', ...sp]).split('\n')) {
      const m = l.match(/^(\d+|-)\t(\d+|-)\t(.+)$/); if (!m) continue;
      const name = m[3].includes('=>') ? m[3].replace(/^.*=> /, '').replace(/[{}]/g, '') : m[3];
      const f = files.get(name) || get(name); f.add += +m[1] || 0; f.del += +m[2] || 0;
    }
    let cur = null;
    for (const l of run(['diff', '--relative', '-M', '-U0', ...sp]).split('\n')) {
      const h = l.match(/^\+\+\+ b\/(.+)$/); if (h) { cur = files.get(h[1]) || get(h[1]); continue; }
      const r = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
      if (r && cur) { const a = +r[1], n = r[2] === undefined ? 1 : +r[2]; cur.ranges.push([a, a + Math.max(n, 1) - 1]); }
    }
  }
  for (const l of run(['status', '--porcelain', '--untracked-files=all', '--', '.']).split('\n')) {
    if (l.startsWith('??')) { const f = get(l.slice(3).replace(/^"|"$/g, '')); f.status = 'A'; f.untracked = true; }
  }
  const top = (() => { try { return git(root, ['rev-parse', '--show-toplevel']).trim(); } catch (_) { return null; } })();
  const prefix = top ? path.relative(top, root).split(path.sep).join('/') : '';
  if (prefix) for (const f of [...files.values()]) if (f.file.startsWith(prefix + '/')) { files.delete(f.file); f.file = f.file.slice(prefix.length + 1); files.set(f.file, f); }
  return [...files.values()];
}

module.exports = { gitInfo, gitRenames, resolveBase, gitChanges };
