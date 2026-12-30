import { readFileSync } from 'node:fs';
import {
  createRemoteJWKSet,
  decodeJwt,
  decodeProtectedHeader,
  jwtVerify,
  type JWTPayload,
} from 'jose';
import {
  PLATFORM_SIGNATURE_TOLERANCE_SECONDS,
  PlatformEventEnvelopeSchema,
  PlatformEventType,
} from '@commerce/contracts';
import { loadDotenv } from '../core/config/load-dotenv';
import { mapClaims } from '../modules/platform/identity/claims';
import { verifySignature } from '../modules/platform/events/signature';

/**
 * Verificador de contratos de plataforma (docs/10-validacion-contratos.md). Contrasta lo que
 * Commerce supone con lo que responde una plataforma real (staging). No modifica nada.
 *
 *   node dist/ops/platform-check.js [--json]
 *
 * Variables (todas opcionales salvo OIDC_ISSUER y OIDC_AUDIENCE, que se leen del .env):
 *   CHECK_USER_TOKEN o CHECK_USER_TOKEN_FILE      access token de una persona (C01)
 *   CHECK_SERVICE_TOKEN o CHECK_SERVICE_CLIENT_ID + CHECK_SERVICE_CLIENT_SECRET
 *     [+ CHECK_SERVICE_SCOPE, CHECK_SERVICE_RESOURCE]  token de servicio (C09)
 *   CHECK_EVENT_FILE + CHECK_EVENT_SIGNATURE + PLATFORM_EVENTS_SECRET  evento capturado (C08)
 *   CHECK_EXPECT_ORG                              org_id esperado en los tokens
 *
 * Nunca imprime tokens, secretos ni datos personales: sólo nombres de claims y valores técnicos.
 * Sale con 1 si algún control falla, 0 si no.
 */

type Level = 'ok' | 'warn' | 'fail' | 'info';
interface Result {
  contract: string;
  check: string;
  level: Level;
  detail?: string;
}

const results: Result[] = [];
const add = (contract: string, check: string, level: Level, detail?: string) =>
  results.push({ contract, check, level, ...(detail ? { detail } : {}) });

const ALGORITHMS = ['RS256', 'PS256', 'ES256', 'EdDSA'];
/** Scopes que pide el BFF (apps/web/src/lib/oidc.ts). */
const WEB_SCOPES = ['openid', 'profile', 'email', 'offline_access', 'commerce.api'];

interface Discovery {
  issuer?: string;
  jwks_uri?: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  end_session_endpoint?: string;
  response_types_supported?: string[];
  grant_types_supported?: string[];
  code_challenge_methods_supported?: string[];
  scopes_supported?: string[];
  token_endpoint_auth_methods_supported?: string[];
  backchannel_logout_supported?: boolean;
  backchannel_logout_session_supported?: boolean;
}

const has = (list: string[] | undefined, value: string) => list?.includes(value) ?? false;

function secret(name: string, fileName?: string): string | undefined {
  const direct = process.env[name]?.trim();
  if (direct) return direct;
  const file = fileName ? process.env[fileName]?.trim() : undefined;
  return file ? readFileSync(file, 'utf8').trim() : undefined;
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function checkDiscovery(issuer: string): Promise<Discovery | null> {
  const C = 'C01';
  if (!issuer.startsWith('https://')) add(C, 'Emisor con HTTPS', 'warn', issuer);
  let doc: Discovery;
  try {
    doc = await fetchJson<Discovery>(
      `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`,
    );
    add(C, 'Documento de descubrimiento OIDC', 'ok');
  } catch (err) {
    add(C, 'Documento de descubrimiento OIDC', 'fail', String(err));
    return null;
  }

  add(
    C,
    'issuer coincide exactamente con OIDC_ISSUER',
    doc.issuer === issuer ? 'ok' : 'fail',
    doc.issuer === issuer ? undefined : `informa ${doc.issuer ?? '(nada)'}`,
  );
  add(
    C,
    'authorization_endpoint y token_endpoint',
    doc.authorization_endpoint && doc.token_endpoint ? 'ok' : 'fail',
  );
  add(C, 'response_type code', has(doc.response_types_supported, 'code') ? 'ok' : 'fail');
  add(
    C,
    'PKCE S256',
    has(doc.code_challenge_methods_supported, 'S256')
      ? 'ok'
      : doc.code_challenge_methods_supported
        ? 'fail'
        : 'warn',
    doc.code_challenge_methods_supported ? undefined : 'no lo declara: confirmar',
  );
  for (const grant of ['authorization_code', 'refresh_token', 'client_credentials'])
    add(
      grant === 'client_credentials' ? 'C09' : C,
      `grant_type ${grant}`,
      has(doc.grant_types_supported, grant) ? 'ok' : doc.grant_types_supported ? 'fail' : 'warn',
      doc.grant_types_supported ? undefined : 'no declara grant_types_supported: confirmar',
    );
  add(
    C,
    'Autenticación del cliente client_secret_basic (la usa el BFF)',
    !doc.token_endpoint_auth_methods_supported ||
      has(doc.token_endpoint_auth_methods_supported, 'client_secret_basic')
      ? 'ok'
      : 'fail',
    doc.token_endpoint_auth_methods_supported?.join(', '),
  );
  const missingScopes = WEB_SCOPES.filter(
    (s) => doc.scopes_supported && !has(doc.scopes_supported, s),
  );
  add(
    C,
    'Scopes que pide el BFF',
    !doc.scopes_supported ? 'warn' : missingScopes.length ? 'warn' : 'ok',
    !doc.scopes_supported
      ? 'no declara scopes_supported: confirmar'
      : missingScopes.length
        ? `no declarados: ${missingScopes.join(', ')}`
        : undefined,
  );
  add(C, 'end_session_endpoint (cierre de sesión)', doc.end_session_endpoint ? 'ok' : 'warn');
  add(
    'C06',
    'Back-channel logout con sid',
    doc.backchannel_logout_supported && doc.backchannel_logout_session_supported ? 'ok' : 'warn',
    `supported=${String(doc.backchannel_logout_supported)}, session=${String(doc.backchannel_logout_session_supported)}`,
  );

  if (!doc.jwks_uri) {
    add(C, 'jwks_uri', 'fail', 'ausente');
    return doc;
  }
  try {
    const jwks = await fetchJson<{
      keys?: { alg?: string; kty?: string; kid?: string; use?: string }[];
    }>(doc.jwks_uri);
    const keys = (jwks.keys ?? []).filter((k) => k.use !== 'enc');
    add(C, 'JWKS con claves de firma', keys.length ? 'ok' : 'fail', `${keys.length} clave(s)`);
    const withoutKid = keys.filter((k) => !k.kid).length;
    if (withoutKid && keys.length > 1)
      add(C, 'Claves con kid (rotación)', 'warn', `${withoutKid} sin kid`);
  } catch (err) {
    add(C, 'JWKS accesible', 'fail', String(err));
  }
  return doc;
}

async function verifyToken(
  contract: string,
  label: string,
  token: string,
  doc: Discovery,
  audience: string,
): Promise<JWTPayload | null> {
  let header: { alg?: string; typ?: string };
  try {
    header = decodeProtectedHeader(token);
  } catch {
    add(
      contract,
      `${label}: es un JWT`,
      'fail',
      'Commerce sólo acepta access tokens JWT (no opacos)',
    );
    return null;
  }
  add(
    contract,
    `${label}: algoritmo admitido`,
    header.alg && ALGORITHMS.includes(header.alg) ? 'ok' : 'fail',
    header.alg,
  );
  if (!doc.jwks_uri || !doc.issuer) return null;
  try {
    const { payload } = await jwtVerify(token, createRemoteJWKSet(new URL(doc.jwks_uri)), {
      issuer: doc.issuer,
      audience,
      algorithms: ALGORITHMS,
      clockTolerance: 30,
      requiredClaims: ['sub', 'exp', 'iat'],
    });
    add(contract, `${label}: firma, iss, aud=${audience}, sub, exp, iat`, 'ok');
    return payload;
  } catch (err) {
    const { code } = err as { code?: string };
    const decoded = safeDecode(token);
    const aud = decoded ? JSON.stringify(decoded.aud) : '?';
    add(
      contract,
      `${label}: verificación con los mismos criterios que la API`,
      'fail',
      `${code ?? String(err)} (aud informado: ${aud})`,
    );
    return null;
  }
}

function safeDecode(token: string): JWTPayload | null {
  try {
    return decodeJwt(token);
  } catch {
    return null;
  }
}

function claimsReport(contract: string, label: string, payload: JWTPayload): void {
  const ttl =
    typeof payload.exp === 'number' && typeof payload.iat === 'number'
      ? payload.exp - payload.iat
      : null;
  add(
    contract,
    `${label}: duración`,
    ttl !== null && ttl > 3600 ? 'warn' : 'info',
    ttl !== null ? `${ttl} s` : undefined,
  );
  const presence = Object.keys(payload).sort().join(', ');
  add(contract, `${label}: claims presentes`, 'info', presence);
}

function checkUserToken(payload: JWTPayload, expectOrg: string | undefined): void {
  const C = 'C01';
  claimsReport(C, 'Token de persona', payload);
  const identity = mapClaims(payload);
  add(
    C,
    'Token de persona: Commerce no lo toma como servicio',
    identity.client ? 'fail' : 'ok',
    identity.client
      ? 'client_id = sub y sin sid: se interpretaría como token de servicio'
      : undefined,
  );
  add(
    C,
    'Organización activa (org_id)',
    !identity.platformOrgId
      ? 'fail'
      : expectOrg && identity.platformOrgId !== expectOrg
        ? 'fail'
        : 'ok',
    identity.platformOrgId ?? 'ausente: la API responde organization_required',
  );
  // El cierre de sesión usa el sid del id_token y del logout_token (BFF), no el del access token.
  add(C, 'sid en el access token', 'info', identity.sessionId ? 'sí' : 'no');
  add(
    C,
    'Acceso a Commerce (product_access)',
    identity.productAccess === undefined ? 'warn' : identity.productAccess ? 'ok' : 'warn',
    identity.productAccess === undefined
      ? 'no lo informa: Commerce consulta el directorio (C03)'
      : identity.productAccess
        ? undefined
        : 'informa que esta persona no tiene Commerce',
  );
  add(
    C,
    'Roles globales (platform_roles)',
    'info',
    Array.isArray(payload.platform_roles)
      ? `${identity.platformRoles.length} rol(es): ${identity.platformRoles.join(', ')}`
      : 'no los informa (Commerce los lee del directorio, C03)',
  );
  add(C, 'amr (métodos de autenticación)', 'info', identity.amr.join(', ') || 'no lo informa');
  const profile = Object.entries(identity.profile)
    .filter(([, v]) => v)
    .map(([k]) => k);
  add(C, 'Perfil en el token', 'info', profile.join(', ') || 'ninguno');
}

function checkServiceToken(payload: JWTPayload, expectOrg: string | undefined): void {
  const C = 'C09';
  claimsReport(C, 'Token de servicio', payload);
  const identity = mapClaims(payload);
  add(
    C,
    'Commerce lo reconoce como servicio (client_id = sub, sin sid)',
    identity.client ? 'ok' : 'fail',
    identity.client
      ? `client_id ${identity.client.clientId}`
      : `client_id=${String(payload.client_id)}, sub=${String(payload.sub)}, sid=${payload.sid ? 'sí' : 'no'}`,
  );
  add(
    C,
    'Organización del servicio (org_id)',
    !identity.platformOrgId
      ? 'fail'
      : expectOrg && identity.platformOrgId !== expectOrg
        ? 'fail'
        : 'ok',
    identity.platformOrgId ?? 'ausente: la API responde organization_required',
  );
  add(
    C,
    'Alcances en el token (scope)',
    'info',
    identity.client?.scopes
      ? identity.client.scopes.join(' ') || '(vacío)'
      : 'no los informa: rigen sólo los del registro en Commerce',
  );
}

async function serviceToken(doc: Discovery): Promise<string | undefined> {
  const direct = secret('CHECK_SERVICE_TOKEN', 'CHECK_SERVICE_TOKEN_FILE');
  if (direct) return direct;
  const clientId = process.env.CHECK_SERVICE_CLIENT_ID?.trim();
  const clientSecret = process.env.CHECK_SERVICE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret || !doc.token_endpoint) return undefined;
  const body = new URLSearchParams({ grant_type: 'client_credentials' });
  if (process.env.CHECK_SERVICE_SCOPE) body.set('scope', process.env.CHECK_SERVICE_SCOPE);
  if (process.env.CHECK_SERVICE_RESOURCE) body.set('resource', process.env.CHECK_SERVICE_RESOURCE);
  try {
    const res = await fetch(doc.token_endpoint, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
    if (!res.ok || !json.access_token) {
      add(
        'C09',
        'Obtener token con client_credentials',
        'fail',
        `HTTP ${res.status} ${json.error ?? ''}`.trim(),
      );
      return undefined;
    }
    add('C09', 'Obtener token con client_credentials', 'ok');
    return json.access_token;
  } catch (err) {
    add('C09', 'Obtener token con client_credentials', 'fail', String(err));
    return undefined;
  }
}

function checkEvent(): void {
  const file = process.env.CHECK_EVENT_FILE?.trim();
  if (!file) return;
  const raw = readFileSync(file, 'utf8');
  const signature = process.env.CHECK_EVENT_SIGNATURE?.trim();
  const eventsSecret = process.env.PLATFORM_EVENTS_SECRET?.trim();
  if (!signature || !eventsSecret) {
    add('C08', 'Firma del evento', 'warn', 'faltan CHECK_EVENT_SIGNATURE o PLATFORM_EVENTS_SECRET');
  } else {
    // Un evento capturado puede ser viejo: la firma se comprueba sin ventana y la edad aparte.
    const valid = verifySignature(signature, raw, eventsSecret, Number.MAX_SAFE_INTEGER);
    add('C08', 'Firma HMAC-SHA256 sobre "t.cuerpo" (x-veltrix-signature)', valid ? 'ok' : 'fail');
    const t = Number(/(?:^|,)\s*t=(\d+)/.exec(signature)?.[1]);
    if (Number.isInteger(t))
      add(
        'C08',
        'Edad de la firma',
        'info',
        `${Math.floor(Date.now() / 1000) - t} s (la API acepta ±${PLATFORM_SIGNATURE_TOLERANCE_SECONDS} s)`,
      );
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    add('C08', 'Cuerpo JSON', 'fail');
    return;
  }
  const parsed = PlatformEventEnvelopeSchema.safeParse(body);
  if (!parsed.success) {
    add(
      'C08',
      'Sobre del evento (id, type, occurredAt, organizationId…)',
      'fail',
      parsed.error.issues.map((i) => `${i.path.join('.') || '(raíz)'}: ${i.message}`).join('; '),
    );
    return;
  }
  add('C08', 'Sobre del evento (id, type, occurredAt, organizationId…)', 'ok');
  const known = PlatformEventType.safeParse(parsed.data.type).success;
  add(
    'C08',
    'Tipo de evento conocido',
    known ? 'ok' : 'warn',
    known ? parsed.data.type : `${parsed.data.type}: Commerce lo ignora`,
  );
}

async function main(): Promise<void> {
  loadDotenv();
  const json = process.argv.includes('--json');
  const issuer = process.env.OIDC_ISSUER?.trim();
  const audience = process.env.OIDC_AUDIENCE?.trim();
  const expectOrg = process.env.CHECK_EXPECT_ORG?.trim() || undefined;
  if (!issuer || !audience) {
    process.stderr.write('Faltan OIDC_ISSUER u OIDC_AUDIENCE\n');
    process.exitCode = 2;
    return;
  }

  const doc = await checkDiscovery(issuer);
  if (doc) {
    const user = secret('CHECK_USER_TOKEN', 'CHECK_USER_TOKEN_FILE');
    if (user) {
      const payload = await verifyToken('C01', 'Token de persona', user, doc, audience);
      if (payload) checkUserToken(payload, expectOrg);
    } else
      add('C01', 'Token de persona', 'info', 'no se indicó CHECK_USER_TOKEN: no se revisan claims');

    const service = await serviceToken(doc);
    if (service) {
      const payload = await verifyToken('C09', 'Token de servicio', service, doc, audience);
      if (payload) checkServiceToken(payload, expectOrg);
    } else if (!results.some((r) => r.contract === 'C09' && r.level === 'fail'))
      add('C09', 'Token de servicio', 'info', 'no se indicó un token ni credenciales de servicio');
  }
  checkEvent();

  const failed = results.some((r) => r.level === 'fail');
  if (json) {
    process.stdout.write(`${JSON.stringify({ issuer, audience, failed, results }, null, 2)}\n`);
  } else {
    const mark: Record<Level, string> = { ok: 'OK  ', warn: 'AVISO', fail: 'FALLA', info: 'INFO' };
    for (const r of results)
      process.stdout.write(
        `${mark[r.level].padEnd(5)} ${r.contract}  ${r.check}${r.detail ? ` — ${r.detail}` : ''}\n`,
      );
    const count = (l: Level) => results.filter((r) => r.level === l).length;
    process.stdout.write(
      `\n${count('ok')} correctos, ${count('warn')} avisos, ${count('fail')} fallas (${issuer})\n`,
    );
  }
  process.exitCode = failed ? 1 : 0;
}

main().catch((err: unknown) => {
  process.stderr.write(`${String(err)}\n`);
  process.exitCode = 2;
});
