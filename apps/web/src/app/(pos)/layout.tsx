import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { BRANCH_COOKIE, BranchProvider } from '@/components/branch-context';
import { resolvePrivateSession } from '@/components/private-session';
import { SessionProvider } from '@/components/session';

/**
 * Espacio del POS (04 §8): experiencia independiente del panel administrativo, a pantalla
 * completa y pensada para teclado, lector y pantallas táctiles.
 */
export default async function PosLayout({ children }: { children: ReactNode }) {
  const session = await resolvePrivateSession();
  if ('screen' in session) return session.screen;
  const jar = await cookies();
  return (
    <SessionProvider me={session.me} access={session.access}>
      <BranchProvider initialBranchId={jar.get(BRANCH_COOKIE)?.value ?? null}>
        {children}
      </BranchProvider>
    </SessionProvider>
  );
}
