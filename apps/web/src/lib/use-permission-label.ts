'use client';

import { isPermissionKey, PERMISSIONS, type PermissionScope } from '@commerce/contracts';
import { useTranslations } from 'next-intl';
import { useCallback } from 'react';

/** "Ventas: Crear" o el nombre propio de un permiso especial. */
export function usePermissionLabel() {
  const t = useTranslations('permissions');
  return useCallback(
    (key: string): string => {
      // `sales.discount` y `sales.discount.exceed` conviven: el nombre del padre va en `_`.
      if (t.has(`special.${key}._`)) return t(`special.${key}._`);
      if (t.has(`special.${key}`)) return t(`special.${key}`);
      const [resource, action] = key.split('.');
      const known = t.has(`resources.${resource}`) && t.has(`actions.${action}`);
      return known ? `${t(`resources.${resource}`)}: ${t(`actions.${action}`)}` : key;
    },
    [t],
  );
}

/** Los permisos sin alcance se leen Sí / No. */
export function useScopeLabel() {
  const t = useTranslations('scopes');
  return useCallback(
    (key: string, scope: PermissionScope): string => {
      const isFlag = isPermissionKey(key) && PERMISSIONS[key].kind === 'flag';
      return isFlag ? t(scope === 'none' ? 'denied' : 'granted') : t(scope);
    },
    [t],
  );
}
