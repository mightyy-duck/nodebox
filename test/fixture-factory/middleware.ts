import { jwtVerify } from 'jose';

export async function middleware(req: Request) {
  const token = req.headers.get('authorization');
  await jwtVerify(String(token), new TextEncoder().encode('k'));
  return new Response(null, { headers: { 'x-internal-user': 'u' } });
}

export const config = { matcher: ['/api/:path*'] };
