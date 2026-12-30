/**
 * Content Security Policy de las páginas (docs/09 §7). Se arma por pedido en el middleware con un
 * nonce nuevo: Next lo aplica a sus propios scripts, y `strict-dynamic` deja cargar los chunks que
 * esos scripts piden. No hay otros scripts en la web (ni de terceros ni inline sin nonce).
 *
 * Se ejecuta en el middleware (runtime edge): sin `server-only` ni dependencias de Node.
 */

export interface CspOptions {
  nonce: string;
  dev: boolean;
  /** Origen de las URL firmadas de archivos: el navegador sube directo con PUT (D91). */
  filesOrigin?: string;
  /** Origen del emisor OIDC: el cierre de sesión (POST) redirige a su `end_session`. */
  issuerOrigin?: string;
  /** La web se sirve por HTTPS: se pide al navegador que no cargue nada por HTTP. */
  https: boolean;
}

/** Política para respuestas sin HTML (API del BFF, autenticación, salud). */
export const NON_HTML_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'";

export function originOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

export function buildCsp({ nonce, dev, filesOrigin, issuerOrigin, https }: CspOptions): string {
  const list = (...values: (string | false | undefined)[]) => values.filter(Boolean).join(' ');
  const directives: Record<string, string> = {
    'default-src': "'self'",
    // En desarrollo React usa eval para reconstruir la pila de llamadas (nunca en producción).
    'script-src': list("'self'", `'nonce-${nonce}'`, "'strict-dynamic'", dev && "'unsafe-eval'"),
    // Atributos `style` de React y los estilos que inserta Next: no ejecutan código.
    'style-src': "'self' 'unsafe-inline'",
    // Avatares de la plataforma (origen no fijado en el contrato C03) y vistas previas locales.
    'img-src': list("'self'", 'data:', 'blob:', 'https:', dev && 'http:'),
    'font-src': "'self' data:",
    // En desarrollo, el recargado en caliente usa WebSocket.
    'connect-src': list("'self'", filesOrigin, dev && 'ws:'),
    'worker-src': "'self' blob:",
    'manifest-src': "'self'",
    'frame-src': "'self'",
    'form-action': list("'self'", issuerOrigin),
    'base-uri': "'self'",
    'object-src': "'none'",
    'frame-ancestors': "'none'",
  };
  const policy = Object.entries(directives).map(([k, v]) => `${k} ${v}`);
  if (https) policy.push('upgrade-insecure-requests');
  return policy.join('; ');
}

/** Nonce aleatorio de 128 bits en base64 (Web Crypto, disponible en el runtime edge). */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
