'use client';

import {
  ObligationStatus,
  type ObligationDetailDto,
  type ObligationDirection,
  type ObligationDto,
  type ObligationPage,
  type ObligationSummary,
} from '@commerce/contracts';
import {
  Button,
  Card,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Segmented,
  Select,
  Skeleton,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { Landmark, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useDebounced } from '@/lib/use-debounced';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { useBaseCurrency } from '../purchasing/common';
import {
  emptyParty,
  ObligationBadge,
  partyBody,
  PartyFields,
  partyReady,
  ReasonDialog,
  today,
  useFinanceRefresh,
  type Party,
} from './common';
import { FinancePaymentDrawer, PayDialog } from './payments';

/**
 * Obligaciones: lo que se debe y lo que nos deben. Las originan Compras (comprobantes), los gastos
 * a pagar y las cargas manuales; se cancelan con pagos, cobros y compensaciones.
 */
export function ObligationsPage() {
  const t = useTranslations('finance');
  const format = useFormat();
  const { can } = useSession();
  const [direction, setDirection] = useState('payable');
  const [status, setStatus] = useState('pending');
  const [q, setQ] = useState('');
  const query = useDebounced(q, 300);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const summary = useQuery({
    queryKey: ['finance', 'obligations', 'summary'],
    queryFn: () => api<ObligationSummary>('finance/obligations/summary'),
  });
  const list = useInfiniteQuery({
    queryKey: ['finance', 'obligations', { direction, status, query }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (direction) p.set('direction', direction);
      if (status === 'overdue') p.set('overdue', 'true');
      else if (status === 'pending') p.set('outstanding', 'true');
      else if (status) p.set('status', status);
      if (query.trim()) p.set('q', query.trim());
      if (pageParam) p.set('cursor', pageParam);
      return api<ObligationPage>(`finance/obligations?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<ObligationDto>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: o } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{o.number}</span>
            <span className="text-ink-3 text-xs">{o.description}</span>
          </span>
        ),
      },
      {
        id: 'counterparty',
        header: t('fields.counterparty'),
        meta: { label: t('fields.counterparty') },
        cell: ({ row: { original: o } }) => (
          <span className="flex flex-col">
            <span>{o.counterparty.name}</span>
            <span className="text-ink-3 text-xs">
              {[o.source.number ?? t(`sources.${sourceKey(o.source.type)}`), o.branch?.name]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
        ),
      },
      {
        id: 'due',
        header: t('fields.dueOn'),
        meta: { label: t('fields.dueOn') },
        cell: ({ row: { original: o } }) =>
          o.dueOn ? (
            <span className={o.overdue ? 'text-danger font-medium' : ''}>
              {format.day(o.dueOn)}
              {o.overdue ? ` · ${t('overdue')}` : ''}
            </span>
          ) : (
            <span className="text-ink-3">{format.day(o.issuedOn)}</span>
          ),
      },
      {
        id: 'amount',
        header: t('fields.amount'),
        meta: { label: t('fields.amount'), align: 'right' },
        cell: ({ row: { original: o } }) => (
          <span className="tabular-nums">{format.money(o.amount, o.currency)}</span>
        ),
      },
      {
        id: 'outstanding',
        header: t('fields.outstanding'),
        meta: { label: t('fields.outstanding'), align: 'right' },
        cell: ({ row: { original: o } }) =>
          o.status === 'cancelled' ? (
            ''
          ) : (
            <span className="font-medium tabular-nums">
              {format.money(o.outstanding, o.currency)}
            </span>
          ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: o } }) => <ObligationBadge status={o.status} />,
      },
    ],
    [t, format],
  );
  return (
    <>
      <PageHeader
        title={t('obligations.title')}
        description={t('obligations.description')}
        actions={
          can('finance.manage') ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              {t('obligations.new')}
            </Button>
          ) : null
        }
      />
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {summary.isPending ? (
          <Skeleton className="h-20 sm:col-span-2" />
        ) : summary.data?.items.length ? (
          summary.data.items.map((s) => (
            <Card key={s.currency}>
              <p className="text-ink-3 text-xs">{t('summary.payable', { currency: s.currency })}</p>
              <p className="text-xl font-semibold tabular-nums">
                {format.money(s.payable, s.currency)}
              </p>
              <p className="text-ink-3 text-xs">
                {Number(s.overdue) ? (
                  <span className="text-danger">
                    {t('summary.overdue', { amount: format.money(s.overdue, s.currency) })}
                  </span>
                ) : null}
                {Number(s.overdue) && Number(s.dueSoon) ? ' · ' : ''}
                {Number(s.dueSoon)
                  ? t('summary.dueSoon', { amount: format.money(s.dueSoon, s.currency) })
                  : ''}
              </p>
              {Number(s.receivable) ? (
                <p className="text-ok text-xs">
                  {t('summary.receivable', { amount: format.money(s.receivable, s.currency) })}
                </p>
              ) : null}
            </Card>
          ))
        ) : null}
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        <Input
          className="w-64"
          type="search"
          aria-label={t('obligations.search')}
          placeholder={t('obligations.search')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Select
          className="w-48"
          aria-label={t('fields.direction')}
          value={direction}
          onChange={(e) => setDirection(e.target.value)}
        >
          <option value="payable">{t('direction.payable')}</option>
          <option value="receivable">{t('direction.receivable')}</option>
          <option value="">{t('direction.all')}</option>
        </Select>
        <Select
          className="w-48"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="pending">{t('filters.pending')}</option>
          <option value="overdue">{t('filters.overdue')}</option>
          {ObligationStatus.options.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
          <option value="">{t('filters.all')}</option>
        </Select>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('obligations.title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          onRowClick={(r) => setOpenId(r.id)}
          empty={
            <EmptyState
              icon={Landmark}
              title={t('obligations.empty')}
              description={t('obligations.emptyBody')}
            />
          }
        />
      )}
      {creating ? (
        <ObligationDialog
          onClose={() => setCreating(false)}
          onDone={(id) => {
            setCreating(false);
            setOpenId(id);
          }}
        />
      ) : null}
      {openId ? <ObligationDrawer id={openId} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

const sourceKey = (type: string) =>
  ['purchase_invoice', 'finance_expense', 'manual'].includes(type) ? type : 'other';

function ObligationDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const t = useTranslations('finance');
  const tc = useTranslations();
  const base = useBaseCurrency();
  const refresh = useFinanceRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [direction, setDirection] = useState<ObligationDirection>('payable');
  const [party, setParty] = useState<Party>(emptyParty);
  const [description, setDescription] = useState('');
  const [currency, setCurrency] = useState(base ?? 'ARS');
  const [value, setValue] = useState('');
  const [issuedOn, setIssuedOn] = useState(today());
  const [dueOn, setDueOn] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api<ObligationDetailDto>('finance/obligations', {
        method: 'POST',
        body: {
          direction,
          ...partyBody(party),
          description: description.trim(),
          currency,
          amount: decimalField(value, 2) ?? value,
          issuedOn,
          dueOn: dueOn || null,
        },
      }),
    onSuccess: (o) => {
      refresh();
      toast({ title: t('obligations.created', { number: o.number }) });
      onDone(o.id);
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={t('obligations.new')}
      description={t('obligations.newHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!partyReady(party) || !description.trim() || !value.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Segmented
          label={t('fields.direction')}
          value={direction}
          onChange={setDirection}
          options={[
            { value: 'payable', label: t('direction.payable') },
            { value: 'receivable', label: t('direction.receivable') },
          ]}
        />
        <PartyFields
          value={party}
          onChange={setParty}
          required
          error={errorOf('counterpartyName')}
        />
        <Field label={t('fields.description')} required error={errorOf('description')}>
          <Input
            value={description}
            maxLength={300}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label={t('fields.currency')} error={errorOf('currency')}>
            <Input
              value={currency}
              maxLength={3}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            />
          </Field>
          <Field label={t('fields.amount')} required error={errorOf('amount')}>
            <Input value={value} inputMode="decimal" onChange={(e) => setValue(e.target.value)} />
          </Field>
          <Field label={t('fields.issuedOn')} required error={errorOf('issuedOn')}>
            <Input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />
          </Field>
          <Field label={t('fields.dueOn')} error={errorOf('dueOn')}>
            <Input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

export function ObligationDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('finance');
  const format = useFormat();
  const refresh = useFinanceRefresh();
  const { showError } = useErrors();
  const [paying, setPaying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [paymentId, setPaymentId] = useState<string | null>(null);
  const obligation = useQuery({
    queryKey: ['finance', 'obligation', id],
    queryFn: () => api<ObligationDetailDto>(`finance/obligations/${id}`),
  });
  const o = obligation.data;
  const cancel = useMutation({
    mutationFn: (reason: string) =>
      api(`finance/obligations/${id}/cancel`, {
        method: 'POST',
        body: { reason, version: o!.version },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: t('obligations.cancelled', { number: o!.number }) });
      setCancelling(false);
    },
    onError: showError,
  });
  const money = (v: string) => (o ? format.money(v, o.currency) : '');
  return (
    <Drawer
      open
      width={600}
      onOpenChange={(v) => !v && onClose()}
      title={o ? `${o.number} · ${o.counterparty.name}` : t('obligations.title')}
      footer={
        o && (o.can.pay || o.can.cancel) ? (
          <div className="flex justify-end gap-2">
            {o.can.cancel ? (
              <Button variant="tertiary" onClick={() => setCancelling(true)}>
                {t('obligations.cancel')}
              </Button>
            ) : null}
            {o.can.pay ? (
              <Button variant="primary" onClick={() => setPaying(true)}>
                {t(o.direction === 'payable' ? 'obligations.pay' : 'obligations.collect')}
              </Button>
            ) : null}
          </div>
        ) : undefined
      }
    >
      {obligation.error ? (
        <LoadError error={obligation.error} retry={obligation.refetch} />
      ) : !o ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <ObligationBadge status={o.status} />
            <span className="text-ink-3">{t(`direction.${o.direction}`)}</span>
          </div>
          <p>{o.description}</p>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            <dt className="text-ink-3">{t('fields.amount')}</dt>
            <dd className="text-right tabular-nums">{money(o.amount)}</dd>
            <dt className="text-ink-3">{t('fields.paid')}</dt>
            <dd className="text-right tabular-nums">{money(o.paidAmount)}</dd>
            <dt className="text-ink-3">{t('fields.outstanding')}</dt>
            <dd className="text-right font-semibold tabular-nums">{money(o.outstanding)}</dd>
            <dt className="text-ink-3">{t('fields.issuedOn')}</dt>
            <dd className="text-right">{format.day(o.issuedOn)}</dd>
            <dt className="text-ink-3">{t('fields.dueOn')}</dt>
            <dd className={`text-right ${o.overdue ? 'text-danger font-medium' : ''}`}>
              {o.dueOn ? format.day(o.dueOn) : '—'}
            </dd>
            <dt className="text-ink-3">{t('fields.source')}</dt>
            <dd className="text-right">
              {o.source.number ?? t(`sources.${sourceKey(o.source.type)}`)}
            </dd>
          </dl>
          {o.cancelReason ? (
            <p className="text-ink-3">
              {t('obligations.cancelledReason', { reason: o.cancelReason })}
            </p>
          ) : null}
          <div>
            <p className="mb-2 font-semibold">{t('obligations.allocations')}</p>
            {o.allocations.length ? (
              <ul className="border-line divide-line divide-y rounded-md border">
                {o.allocations.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <Button variant="tertiary" onClick={() => setPaymentId(a.payment.id)}>
                      {a.payment.number}
                    </Button>
                    <span className="text-ink-3 flex-1 text-xs">
                      {format.day(a.payment.occurredOn)} ·{' '}
                      {t(`payments.methods.${a.payment.method}`)}
                      {a.payment.status === 'cancelled'
                        ? ` · ${t('payments.status.cancelled')}`
                        : ''}
                    </span>
                    <span
                      className={`tabular-nums ${a.payment.status === 'cancelled' ? 'line-through' : ''}`}
                    >
                      {money(a.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-ink-3">{t('obligations.noAllocations')}</p>
            )}
          </div>
        </div>
      )}
      {paying && o ? (
        <PayDialog
          preset={{
            direction: o.direction,
            currency: o.currency,
            party:
              o.counterparty.type === 'supplier'
                ? { supplier: { id: o.counterparty.id!, name: o.counterparty.name }, name: '' }
                : { supplier: null, name: o.counterparty.name },
            obligation: { id: o.id, outstanding: o.outstanding },
          }}
          onClose={() => setPaying(false)}
        />
      ) : null}
      {cancelling && o ? (
        <ReasonDialog
          title={t('obligations.cancelTitle', { number: o.number })}
          action={t('obligations.cancel')}
          loading={cancel.isPending}
          onConfirm={(r) => cancel.mutate(r)}
          onClose={() => setCancelling(false)}
        />
      ) : null}
      {paymentId ? (
        <FinancePaymentDrawer id={paymentId} onClose={() => setPaymentId(null)} />
      ) : null}
    </Drawer>
  );
}
