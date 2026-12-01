import { handle } from '@/lib/things/http';

export async function POST(req: Request) {
  return handle(req, ({ service }) => service.start(req));
}
