'use client';

import type { PaymentProviderDto, PaymentReversalStatus } from '@commerce/contracts';
import { Badge } from '@commerce/ui';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';

/** Proveedores configurados (para filtros y liquidaciones). */
export const useProviders = () => {
  const { can } = useSession();
  return useQuery({
    queryKey: ['payments', 'providers'],
    queryFn: () => api<{ items: PaymentProviderDto[] }>('payments/providers'),
    select: (d) => d.items,
    enabled: can('payments.view', 'payments.providers.manage'),
  });
};

const TONE: Record<PaymentReversalStatus, 'neutral' | 'warn' | 'ok' | 'danger'> = {
  done: 'neutral',
  open: 'warn',
  won: 'ok',
  lost: 'danger',
};

export function ReversalBadge({ status }: { status: PaymentReversalStatus }) {
  const t = useTranslations('payments.reversals.status');
  return <Badge tone={TONE[status]}>{t(status)}</Badge>;
}
