'use client';

import type { BranchDto } from '@commerce/contracts';
import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { api } from '@/lib/client-api';

export const BRANCH_COOKIE = 'commerce_branch';

interface BranchValue {
  /** Sucursales en las que el usuario puede trabajar (asignadas, o todas si administra sucursales). */
  branches: BranchDto[];
  /** Sucursal de trabajo. Es contexto de interfaz: la API valida el alcance en cada operación. */
  active: BranchDto | null;
  select: (id: string) => void;
  loading: boolean;
}

const BranchContext = createContext<BranchValue | null>(null);

export function useActiveBranch(): BranchValue {
  const value = useContext(BranchContext);
  if (!value) throw new Error('Falta <BranchProvider>');
  return value;
}

/**
 * Sucursal de trabajo (04 §4). Se recuerda por navegador en una cookie; si la recordada ya no
 * está disponible se usa la predeterminada del miembro.
 */
export function BranchProvider({
  initialBranchId,
  children,
}: {
  initialBranchId: string | null;
  children: ReactNode;
}) {
  const [chosen, setChosen] = useState(initialBranchId);
  const { data, isPending } = useQuery({
    queryKey: ['me', 'branches'],
    queryFn: () => api<{ items: BranchDto[]; defaultBranchId: string | null }>('me/branches'),
    staleTime: 60_000,
  });

  const value = useMemo<BranchValue>(() => {
    const branches = data?.items ?? [];
    const active =
      branches.find((b) => b.id === chosen) ??
      branches.find((b) => b.id === data?.defaultBranchId) ??
      null;
    return {
      branches,
      active,
      loading: isPending,
      select: (id) => {
        setChosen(id);
        document.cookie = `${BRANCH_COOKIE}=${id}; path=/; max-age=31536000; samesite=lax`;
      },
    };
  }, [data, chosen, isPending]);

  return <BranchContext.Provider value={value}>{children}</BranchContext.Provider>;
}
