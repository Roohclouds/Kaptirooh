// Forwards /api/* from the static Vercel deployment to the externally hosted
// Express backend (server.ts). WebSockets cannot pass through a serverless
// function, so the remote browser connects to VITE_BACKEND_URL directly.

const STRIPPED_REQUEST_HEADERS = [
  'host',
  'connection',
  'content-length',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'forwarded',
];

const STRIPPED_RESPONSE_HEADERS = ['content-encoding', 'content-length', 'transfer-encoding', 'connection'];

function jsonError(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

function resolveTarget(request: Request, backendUrl: string): URL {
  const incoming = new URL(request.url);
  const rewrittenPath = incoming.searchParams.get('__path');
  incoming.searchParams.delete('__path');

  const path = rewrittenPath !== null ? `/api/${rewrittenPath}` : incoming.pathname;
  const target = new URL(path, backendUrl);
  target.search = incoming.searchParams.toString();
  return target;
}

async function handler(request: Request): Promise<Response> {
  const backendUrl = process.env.BACKEND_URL;
  if (!backendUrl) {
    return jsonError(
      503,
      'Backend not configured. Set the BACKEND_URL environment variable to your hosted ROOH server URL.',
    );
  }

  let target: URL;
  try {
    target = resolveTarget(request, backendUrl);
  } catch {
    return jsonError(500, 'BACKEND_URL is not a valid URL.');
  }

  const headers = new Headers(request.headers);
  for (const name of STRIPPED_REQUEST_HEADERS) headers.delete(name);
  for (const name of [...headers.keys()]) {
    if (name.startsWith('x-vercel-')) headers.delete(name);
  }

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
      ...(hasBody ? { duplex: 'half' } : {}),
    } as RequestInit);
  } catch {
    return jsonError(502, 'ROOH backend is unreachable. Check that the server is running.');
  }

  const responseHeaders = new Headers(upstream.headers);
  for (const name of STRIPPED_RESPONSE_HEADERS) responseHeaders.delete(name);

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
export const HEAD = handler;
export const OPTIONS = handler;
