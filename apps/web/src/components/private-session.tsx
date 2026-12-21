import type { MeResponse, MyPermissions } from '@commerce/contracts';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactElement } from 'react';
import { AccessDenied } from '@/components/access-denied';
import { PendingRole } from '@/components/pending-role';
import { getAccess, getMe } from '@/lib/api';

/**
 * Resuelve sesión, acceso y rol de una página privada. Devuelve los datos o la pantalla que
 * corresponde mostrar en su lugar (inicio de sesión, acceso denegado o rol pendiente).
 */
export async function resolvePrivateSession(): Promise<
  { me: MeResponse; access: MyPermissions } | { screen: ReactElement | null }
> {
  const [me, access] = await Promise.all([getMe(), getAccess()]);
  for (const result of [me, access]) {
    if (!result || (!result.ok && result.status === 401)) {
      const path = (await headers()).get('x-commerce-path') ?? '/home';
      redirect(`/auth/login?returnTo=${encodeURIComponent(path)}`);
    }
    if (!result.ok)
      return {
        screen: <AccessDenied code={result.problem?.code} requestId={result.problem?.requestId} />,
      };
  }
  if (!me?.ok || !access?.ok) return { screen: null };
  if (!access.data.role)
    return {
      screen: <PendingRole organization={me.data.organization.name} access={access.data} />,
    };
  return { me: me.data, access: access.data };
}
