import { NextResponse, type NextRequest } from 'next/server';
import { cookieOptions, LOGIN_STATE_COOKIE } from '@/lib/cookies';
import { client, oidcConfig, redirectUri, SCOPES } from '@/lib/oidc';
import { redis } from '@/lib/redis';
import { safeReturnTo } from '@/lib/return-to';

const LOGIN_TTL_SECONDS = 600;

/** Inicia Authorization Code + PKCE contra la plataforma (C01). */
export async function GET(request: NextRequest) {
  const config = await oidcConfig();
  const codeVerifier = client.randomPKCECodeVerifier();
  const state = client.randomState();
  const nonce = client.randomNonce();
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get('returnTo'));
  // Cambiar de organización: la organización activa se elige en la plataforma al autenticarse
  // (03 §4–5), así que se fuerza una nueva interacción con `prompt=login` (OIDC estándar).
  const switching = request.nextUrl.searchParams.get('switch') === '1';

  await redis().set(
    `bff:login:${state}`,
    JSON.stringify({ codeVerifier, nonce, returnTo }),
    'EX',
    LOGIN_TTL_SECONDS,
  );

  const url = client.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri(),
    scope: SCOPES,
    code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
    code_challenge_method: 'S256',
    state,
    nonce,
    ...(switching ? { prompt: 'login' } : {}),
  });
  const response = NextResponse.redirect(url);
  // Vincula el flujo al navegador que lo inició (evita login CSRF).
  response.cookies.set(LOGIN_STATE_COOKIE, state, cookieOptions(LOGIN_TTL_SECONDS));
  return response;
}
