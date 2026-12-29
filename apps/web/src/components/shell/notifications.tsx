'use client';

import type { NotificationDto, NotificationPage } from '@commerce/contracts';
import { Button, Drawer, EmptyState, IconButton, Skeleton, cn } from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, CheckCheck } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useFormat } from '@/lib/use-format';

const KEY = ['notifications'];

/** Texto de un aviso: los parámetros vienen del servidor y se formatean acá. */
export function useNotificationText() {
  const t = useTranslations('notifications');
  const format = useFormat();
  return (n: NotificationDto) => {
    const p: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(n.params)) p[k] = v ?? '';
    if (typeof n.params.amount === 'string' && typeof n.params.currency === 'string')
      p.amount = format.money(n.params.amount, n.params.currency);
    if (typeof n.params.total === 'string' && typeof n.params.currency === 'string')
      p.total = format.money(n.params.total, n.params.currency);
    if (typeof n.params.dueOn === 'string') p.dueOn = format.day(n.params.dueOn);
    if (typeof n.params.origin === 'string')
      p.origin = t.has(`origins.${n.params.origin}`)
        ? t(`origins.${n.params.origin}`)
        : n.params.origin;
    if (typeof n.params.kind === 'string')
      p.kind = t.has(`kinds.${n.params.kind}`) ? t(`kinds.${n.params.kind}`) : n.params.kind;
    if (!t.has(`types.${n.type}.title`)) return { title: n.type, body: '' };
    return { title: t(`types.${n.type}.title`, p), body: t(`types.${n.type}.body`, p) };
  };
}

/** Campana del encabezado: avisos internos (03 §12). Se actualiza cada minuto. */
export function NotificationsBell() {
  const t = useTranslations('notifications');
  const [open, setOpen] = useState(false);
  const unread = useQuery({
    queryKey: [...KEY, 'unread'],
    queryFn: () => api<{ unread: number }>('notifications/unread'),
    refetchInterval: 60_000,
    select: (d) => d.unread,
  });
  const count = unread.data ?? 0;
  return (
    <>
      <span className="relative">
        <IconButton
          icon={Bell}
          label={count ? t('bellUnread', { count }) : t('bell')}
          onClick={() => setOpen(true)}
        />
        {count ? (
          <span
            aria-hidden
            className="bg-danger text-on-danger pointer-events-none absolute -top-0.5 -right-0.5 min-w-4 rounded-full px-1 text-center text-[10px] leading-4 font-semibold tabular-nums"
          >
            {count > 99 ? '99+' : count}
          </span>
        ) : null}
      </span>
      <Drawer open={open} onOpenChange={setOpen} title={t('title')} width={420}>
        {open ? <NotificationList onNavigate={() => setOpen(false)} /> : null}
      </Drawer>
    </>
  );
}

function NotificationList({ onNavigate }: { onNavigate: () => void }) {
  const t = useTranslations('notifications');
  const format = useFormat();
  const text = useNotificationText();
  const qc = useQueryClient();
  const [onlyUnread, setOnlyUnread] = useState(false);
  const list = useInfiniteQuery({
    queryKey: [...KEY, 'list', onlyUnread],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams();
      if (onlyUnread) p.set('unread', 'true');
      if (pageParam) p.set('cursor', pageParam);
      return api<NotificationPage>(`notifications?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const mark = useMutation({
    mutationFn: (body: { ids?: string[]; all?: boolean }) =>
      api('notifications/read', { method: 'POST', body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = list.data?.pages[0]?.unread ?? 0;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={onlyUnread}
            onChange={(e) => setOnlyUnread(e.target.checked)}
            className="accent-accent"
          />
          {t('onlyUnread')}
        </label>
        <Button
          size="sm"
          variant="tertiary"
          icon={CheckCheck}
          disabled={!unread}
          loading={mark.isPending}
          onClick={() => mark.mutate({ all: true })}
        >
          {t('markAll')}
        </Button>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : list.isPending ? (
        <Skeleton className="h-40" />
      ) : rows.length === 0 ? (
        <EmptyState icon={BellOff} title={t('empty')} description={t('emptyHint')} />
      ) : (
        <ul className="divide-line -mx-2 flex flex-col divide-y">
          {rows.map((n) => {
            const { title, body } = text(n);
            const inner = (
              <>
                <span className="flex items-start gap-2">
                  <span
                    aria-hidden
                    className={cn(
                      'mt-1.5 size-2 shrink-0 rounded-full',
                      n.readAt ? 'bg-transparent' : 'bg-accent',
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block text-sm', !n.readAt && 'font-medium')}>{title}</span>
                    {body ? <span className="text-ink-2 block text-xs">{body}</span> : null}
                    <span className="text-ink-3 block text-xs">{format.relative(n.createdAt)}</span>
                  </span>
                </span>
                {!n.readAt ? <span className="sr-only">{t('unread')}</span> : null}
              </>
            );
            const onOpen = () => {
              if (!n.readAt) mark.mutate({ ids: [n.id] });
              onNavigate();
            };
            return (
              <li key={n.id}>
                {n.href ? (
                  <Link
                    href={n.href}
                    onClick={onOpen}
                    className="hover:bg-muted block rounded-sm px-2 py-2.5"
                  >
                    {inner}
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => !n.readAt && mark.mutate({ ids: [n.id] })}
                    className="hover:bg-muted block w-full rounded-sm px-2 py-2.5 text-left"
                  >
                    {inner}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {list.hasNextPage ? (
        <Button onClick={() => void list.fetchNextPage()} loading={list.isFetchingNextPage}>
          {t('loadMore')}
        </Button>
      ) : null}
    </div>
  );
}
