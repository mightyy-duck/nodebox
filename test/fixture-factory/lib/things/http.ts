import { getService } from './index';

const STATUS: Record<string, number> = { unauthorized: 401, forbidden: 403, conflict: 409, unavailable: 503 };

/** Reads the user header and calls the callback with the service. */
export async function handle(req: Request, run: (deps: { service: ReturnType<typeof getService> }) => Promise<unknown>) {
  const user = req.headers.get('x-internal-user');
  if (!user) return Response.json({ error: 'unauthorized' }, { status: STATUS.unauthorized });
  try {
    return Response.json(await run({ service: getService() }));
  } catch (e) {
    return Response.json({ error: 'conflict' }, { status: STATUS.conflict });
  }
}
