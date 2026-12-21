import { env } from '@/env';

export const SESSION_COOKIE = 'commerce_session';
/** Token CSRF legible por el cliente (se valida contra el guardado en la sesión). */
export const CSRF_COOKIE = 'commerce_csrf';
export const LOGIN_STATE_COOKIE = 'commerce_login_state';
export const SIGNED_OUT_COOKIE = 'commerce_signed_out';
export const CSRF_HEADER = 'x-csrf-token';

export function secureCookies(): boolean {
  return env().WEB_BASE_URL.startsWith('https://');
}

export function cookieOptions(maxAgeSeconds: number, httpOnly = true) {
  return {
    httpOnly,
    secure: secureCookies(),
    sameSite: 'lax' as const,
    path: '/',
    maxAge: maxAgeSeconds,
  };
}
