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

module.exports = { gitInfo, gitRenames };
