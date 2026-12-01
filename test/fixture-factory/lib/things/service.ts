import type { Directory, Store } from './types';

/** Builds the service from a directory (SQL) and a store (Cosmos). */
export function createService(deps: { store: Store; directory: Directory }) {
  const audit = async (what: string) => { await deps.store.appendAudit(what); };

  return {
    /** Start acting: checks the directory, then stores the active state. */
    async start(req: Request) {
      const ok = await deps.directory.canActFor(req.headers.get('x-internal-user'));
      if (!ok) { await audit('denied'); throw new Error('forbidden'); }
      await deps.store.setActive(req.headers.get('x-internal-user'));
      await audit('start');
      return { ok: true };
    },
    /** Stop acting: only the store, never the directory. */
    async stop(req: Request) {
      await deps.store.clearActive(req.headers.get('x-internal-user'));
      await audit('stop');
      return { ok: true };
    },
    async status() { return { active: false }; },
  };
}
