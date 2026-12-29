import type { PermissionKey } from '@commerce/contracts';
import { redirect } from 'next/navigation';
import { getAccess } from '@/lib/api';
import { visibleSettings } from '@/lib/navigation';

/** Entra a la primera sección que administra el usuario o, si no administra nada, a la personal. */
export default async function SettingsIndex() {
  const access = await getAccess();
  const can = (...anyOf: PermissionKey[]) =>
    Boolean(access?.ok) &&
    anyOf.some((key) => access?.ok && (access.data.permissions[key] ?? 'none') !== 'none');
  const first = visibleSettings(can)
    .filter((g) => g.id !== 'personal')
    .flatMap((g) => g.entries)
    .find((e) => e.href.startsWith('/settings/'));
  redirect(first?.href ?? '/settings/me');
}
