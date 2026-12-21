import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { BRANCH_COOKIE, BranchProvider } from '@/components/branch-context';
import { resolvePrivateSession } from '@/components/private-session';
import { SessionProvider } from '@/components/session';
import { AppShell } from '@/components/shell/app-shell';

/** Panel administrativo: resuelve sesión, acceso y rol antes de mostrar la carcasa. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await resolvePrivateSession();
  if ('screen' in session) return session.screen;
  const jar = await cookies();
  return (
    <SessionProvider me={session.me} access={session.access}>
      <BranchProvider initialBranchId={jar.get(BRANCH_COOKIE)?.value ?? null}>
        <AppShell initialCollapsed={jar.get('commerce_nav')?.value === 'rail'}>{children}</AppShell>
      </BranchProvider>
    </SessionProvider>
  );
}
