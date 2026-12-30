import { NextResponse, type NextRequest } from 'next/server';
import { buildCsp, createNonce, originOf } from '@/lib/csp';

const SESSION_COOKIE = 'commerce_session';

/** Páginas públicas: no exigen sesión (igual reciben la política de seguridad). */
const PUBLIC_PAGES = new Set(['/']);

const dev = process.env.NODE_ENV !== 'production';
const filesOrigin = originOf(process.env.S3_PUBLIC_ENDPOINT || process.env.S3_ENDPOINT);
const issuerOrigin = originOf(process.env.OIDC_ISSUER);
const https = process.env.WEB_BASE_URL?.startsWith('https://') ?? false;

/**
 * Para cada página:
 * - arma la Content Security Policy con un nonce nuevo (lib/csp.ts). Next lo lee del encabezado
 *   del pedido y lo aplica a sus scripts;
 * - las privadas requieren cookie de sesión; si falta, se inicia el login conservando el destino.
 *   La validez real de la sesión se comprueba en el servidor (Redis) al cargar la página.
 */
export function middleware(request: NextRequest) {
  const path = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  if (!PUBLIC_PAGES.has(request.nextUrl.pathname) && !request.cookies.has(SESSION_COOKIE)) {
    const login = new URL('/auth/login', request.url);
    login.searchParams.set('returnTo', path);
    return NextResponse.redirect(login);
  }

  const csp = buildCsp({ nonce: createNonce(), dev, filesOrigin, issuerOrigin, https });
  const headers = new Headers(request.headers);
  headers.set('content-security-policy', csp);
  // El layout lo usa para volver a esta página si la sesión resulta estar vencida.
  headers.set('x-commerce-path', path);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', csp);
  return response;
}

export const config = {
  // Todas las páginas. Quedan afuera el BFF, la API, la salud y los estáticos: no devuelven HTML
  // y tienen su propia política (next.config.ts).
  matcher: ['/((?!auth/|api/|_next/static|_next/image|healthz|favicon.ico|icon.svg).*)'],
};
