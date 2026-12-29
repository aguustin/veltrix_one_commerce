'use client';

import type {
  ImportStatement,
  LineCandidates,
  StatementDto,
  StatementLineDto,
  StatementLineStatus,
  StatementPage,
  StatementRowDto,
} from '@commerce/contracts';
import {
  Badge,
  Banner,
  Button,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Skeleton,
  Textarea,
  toast,
  type ColumnDef,
  type Tone,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { csvRows, parseDate, parseMoney } from '@/lib/csv';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { MovementDialog } from './accounts';
import { AccountSelect, MovementKindBadge, SignedAmount, useFinanceRefresh } from './common';

const LINE_TONE: Record<StatementLineStatus, Tone> = {
  unmatched: 'warn',
  matched: 'ok',
  ignored: 'neutral',
};

/** Extractos bancarios importados y su conciliación contra los movimientos registrados. */
export function ReconciliationPage() {
  const t = useTranslations('finance.reconciliation');
  const format = useFormat();
  const { can } = useSession();
  const [accountId, setAccountId] = useState('');
  const [importing, setImporting] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useInfiniteQuery({
    queryKey: ['finance', 'statements', accountId],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (accountId) p.set('accountId', accountId);
      if (pageParam) p.set('cursor', pageParam);
      return api<StatementPage>(`finance/statements?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<StatementRowDto>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.number'),
        meta: { label: t('fields.number') },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{s.number}</span>
            <span className="text-ink-3 text-xs">{s.reference ?? format.date(s.createdAt)}</span>
          </span>
        ),
      },
      {
        id: 'account',
        header: t('fields.account'),
        meta: { label: t('fields.account') },
        cell: ({ row: { original: s } }) => s.account.name,
      },
      {
        id: 'period',
        header: t('fields.period'),
        meta: { label: t('fields.period') },
        cell: ({ row: { original: s } }) =>
          s.periodFrom && s.periodTo
            ? t('range', { from: format.day(s.periodFrom), to: format.day(s.periodTo) })
            : '—',
      },
      {
        id: 'progress',
        header: t('fields.progress'),
        meta: { label: t('fields.progress') },
        cell: ({ row: { original: s } }) => (
          <span className="flex flex-wrap gap-1">
            <Badge tone="ok">{t('counts.matched', { count: s.counts.matched })}</Badge>
            {s.counts.unmatched ? (
              <Badge tone="warn">{t('counts.unmatched', { count: s.counts.unmatched })}</Badge>
            ) : null}
            {s.counts.ignored ? (
              <Badge tone="neutral">{t('counts.ignored', { count: s.counts.ignored })}</Badge>
            ) : null}
          </span>
        ),
      },
      {
        id: 'balance',
        header: t('fields.closing'),
        meta: { label: t('fields.closing'), align: 'right' },
        cell: ({ row: { original: s } }) => <BalanceCheck statement={s} />,
      },
    ],
    [t, format],
  );
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          can('finance.reconcile') ? (
            <Button variant="primary" icon={Upload} onClick={() => setImporting(true)}>
              {t('import')}
            </Button>
          ) : null
        }
      />
      <div className="mb-3 w-64">
        <AccountSelect
          label={t('fields.account')}
          emptyLabel={t('allAccounts')}
          value={accountId}
          onChange={setAccountId}
        />
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : (
        <DataTable
          caption={t('title')}
          columns={columns}
          data={rows}
          getRowId={(r) => r.id}
          loading={list.isPending}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          onRowClick={(r) => setOpenId(r.id)}
          empty={
            <EmptyState icon={FileSpreadsheet} title={t('empty')} description={t('emptyBody')} />
          }
        />
      )}
      {importing ? (
        <ImportDialog
          accountId={accountId}
          onClose={() => setImporting(false)}
          onDone={(id) => setOpenId(id)}
        />
      ) : null}
      {openId ? <StatementDrawer id={openId} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

/** Saldo de cierre del extracto contra el saldo conciliado de la cuenta a esa fecha. */
function BalanceCheck({ statement: s }: { statement: StatementRowDto }) {
  const t = useTranslations('finance.reconciliation');
  const format = useFormat();
  if (s.closingBalance === null)
    return (
      <span className="tabular-nums">{format.money(s.reconciledBalance, s.account.currency)}</span>
    );
  const diff = Number(s.closingBalance) - Number(s.reconciledBalance);
  return (
    <span className="flex flex-col items-end">
      <span className="tabular-nums">{format.money(s.closingBalance, s.account.currency)}</span>
      <span className={`text-xs ${Math.abs(diff) < 0.005 ? 'text-ok' : 'text-danger'}`}>
        {Math.abs(diff) < 0.005
          ? t('balanced')
          : t('difference', { amount: format.money(diff.toFixed(2), s.account.currency) })}
      </span>
    </span>
  );
}

type Column = 'date' | 'description' | 'reference' | 'amount' | 'debit' | 'credit';
const HEADERS: Record<string, Column> = {
  fecha: 'date',
  date: 'date',
  'fecha operación': 'date',
  'fecha operacion': 'date',
  descripción: 'description',
  descripcion: 'description',
  concepto: 'description',
  detalle: 'description',
  description: 'description',
  referencia: 'reference',
  comprobante: 'reference',
  reference: 'reference',
  ref: 'reference',
  importe: 'amount',
  monto: 'amount',
  amount: 'amount',
  débito: 'debit',
  debito: 'debit',
  debit: 'debit',
  crédito: 'credit',
  credito: 'credit',
  credit: 'credit',
};

/**
 * Extracto en CSV: fecha, descripción, referencia e importe con signo, o débito y crédito en
 * columnas separadas (el débito sale de la cuenta).
 */
function parseStatement(text: string): { rows: ImportStatement['rows']; errors: number } {
  const { header, rows: raw } = csvRows(text);
  const cols = header.map((h) => HEADERS[h]);
  const rows: ImportStatement['rows'] = [];
  let errors = 0;
  for (const cells of raw) {
    const get = (k: Column) => (cols.includes(k) ? (cells[cols.indexOf(k)] ?? '') : '');
    const date = parseDate(get('date'));
    let amount: string | null = null;
    if (cols.includes('amount')) amount = parseMoney(get('amount'));
    else {
      const debit = get('debit').trim() ? parseMoney(get('debit')) : '0';
      const credit = get('credit').trim() ? parseMoney(get('credit')) : '0';
      if (debit !== null && credit !== null)
        amount = (Number(credit) - Math.abs(Number(debit))).toFixed(2);
    }
    const description = get('description').trim();
    if (!date || amount === null || !Number(amount) || !description) {
      errors++;
      continue;
    }
    rows.push({
      date,
      description: description.slice(0, 300),
      reference: get('reference') || null,
      amount,
    });
  }
  return { rows, errors };
}

function ImportDialog({
  accountId: initial,
  onClose,
  onDone,
}: {
  accountId: string;
  onClose: () => void;
  onDone: (id: string) => void;
}) {
  const t = useTranslations('finance.reconciliation');
  const tc = useTranslations();
  const refresh = useFinanceRefresh();
  const { errorOf, fromApi } = useFormErrors();
  const [accountId, setAccountId] = useState(initial);
  const [reference, setReference] = useState('');
  const [closing, setClosing] = useState('');
  const [text, setText] = useState('');
  const parsed = useMemo(() => parseStatement(text), [text]);
  const dates = parsed.rows.map((r) => r.date).sort();
  const save = useMutation({
    mutationFn: () =>
      api<StatementDto>('finance/statements', {
        method: 'POST',
        body: {
          accountId,
          reference: reference.trim() || null,
          periodFrom: dates[0] ?? null,
          periodTo: dates.at(-1) ?? null,
          closingBalance: closing.trim() ? parseMoney(closing) : null,
          note: null,
          rows: parsed.rows,
        },
      }),
    onSuccess: (s) => {
      refresh();
      toast({
        title: t('imported', { number: s.number }),
        description: t('importedBody', {
          matched: s.counts.matched,
          unmatched: s.counts.unmatched,
        }),
      });
      onClose();
      onDone(s.id);
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      size="wizard"
      onOpenChange={(o) => !o && onClose()}
      title={t('importTitle')}
      description={t('importHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!accountId || !parsed.rows.length}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {t('importSave', { count: parsed.rows.length })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={t('fields.account')} required error={errorOf('accountId')}>
            <AccountSelect label={t('fields.account')} value={accountId} onChange={setAccountId} />
          </Field>
          <Field label={t('fields.reference')} error={errorOf('reference')}>
            <Input
              value={reference}
              maxLength={100}
              onChange={(e) => setReference(e.target.value)}
            />
          </Field>
          <Field
            label={t('fields.closing')}
            hint={t('closingHint')}
            error={errorOf('closingBalance')}
          >
            <Input
              value={closing}
              inputMode="decimal"
              onChange={(e) => setClosing(e.target.value)}
            />
          </Field>
        </div>
        <Field label={t('fields.file')} hint={t('fileHint')}>
          <Input
            type="file"
            accept=".csv,text/csv,text/plain"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void f.text().then(setText);
            }}
          />
        </Field>
        <Field label={t('fields.csv')} error={errorOf('rows')}>
          <Textarea
            rows={6}
            value={text}
            spellCheck={false}
            className="font-mono text-xs"
            onChange={(e) => setText(e.target.value)}
          />
        </Field>
        {text.trim() ? (
          <Banner tone={parsed.errors ? 'warn' : 'info'}>
            {t('parsed', { count: parsed.rows.length, errors: parsed.errors })}
          </Banner>
        ) : null}
      </div>
    </Dialog>
  );
}

function StatementDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('finance.reconciliation');
  const format = useFormat();
  const refresh = useFinanceRefresh();
  const { showError } = useErrors();
  const { can } = useSession();
  const [matching, setMatching] = useState<StatementLineDto | null>(null);
  const [creating, setCreating] = useState<StatementLineDto | null>(null);
  const [filter, setFilter] = useState<StatementLineStatus | ''>('');
  const statement = useQuery({
    queryKey: ['finance', 'statement', id],
    queryFn: () => api<StatementDto>(`finance/statements/${id}`),
  });
  const s = statement.data;
  const action = useMutation({
    mutationFn: ({ line, op }: { line: StatementLineDto; op: 'unmatch' | 'ignore' | 'restore' }) =>
      api(`finance/statement-lines/${line.id}/${op === 'unmatch' ? 'unmatch' : 'ignore'}`, {
        method: 'POST',
        body: op === 'unmatch' ? {} : { ignored: op === 'ignore' },
      }),
    onSuccess: () => {
      refresh();
      toast({ title: t('saved') });
    },
    onError: showError,
  });
  const lines = (s?.lines ?? []).filter((l) => !filter || l.status === filter);
  return (
    <Drawer
      open
      width={760}
      onOpenChange={(v) => !v && onClose()}
      title={s ? `${s.number} · ${s.account.name}` : t('title')}
    >
      {statement.error ? (
        <LoadError error={statement.error} retry={statement.refetch} />
      ) : !s ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {(['', 'unmatched', 'matched', 'ignored'] as const).map((k) => (
                <Button
                  key={k || 'all'}
                  variant={filter === k ? 'primary' : 'secondary'}
                  onClick={() => setFilter(k)}
                >
                  {k
                    ? t(`counts.${k}`, { count: s.counts[k] })
                    : t('counts.total', { count: s.counts.total })}
                </Button>
              ))}
            </div>
            <BalanceCheck statement={s} />
          </div>
          {!lines.length ? (
            <p className="text-ink-3">{t('noLines')}</p>
          ) : (
            <ul className="border-line divide-line divide-y rounded-md border">
              {lines.map((l) => (
                <li key={l.id} className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-start">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="text-ink-3 tabular-nums">{format.day(l.occurredOn)}</span>
                      <span className="font-medium">{l.description}</span>
                      <Badge tone={LINE_TONE[l.status]}>{t(`status.${l.status}`)}</Badge>
                    </p>
                    {l.reference ? <p className="text-ink-3 text-xs">{l.reference}</p> : null}
                    {l.movement ? (
                      <p className="text-ink-2 mt-1 flex flex-wrap items-center gap-2 text-xs">
                        <MovementKindBadge kind={l.movement.kind} />
                        <span className="tabular-nums">{l.movement.number}</span>
                        <span>{l.movement.description}</span>
                        <span>{format.day(l.movement.occurredOn)}</span>
                      </p>
                    ) : null}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <SignedAmount value={l.amount} currency={s.account.currency} />
                    {s.can.reconcile && can('finance.reconcile') ? (
                      <div className="flex flex-wrap justify-end gap-1">
                        {l.status === 'unmatched' ? (
                          <>
                            <Button variant="tertiary" onClick={() => setMatching(l)}>
                              {t('match')}
                            </Button>
                            {can('finance.manage') ? (
                              <Button variant="tertiary" onClick={() => setCreating(l)}>
                                {t('createMovement')}
                              </Button>
                            ) : null}
                            <Button
                              variant="tertiary"
                              onClick={() => action.mutate({ line: l, op: 'ignore' })}
                            >
                              {t('ignore')}
                            </Button>
                          </>
                        ) : l.status === 'matched' ? (
                          <Button
                            variant="tertiary"
                            onClick={() => action.mutate({ line: l, op: 'unmatch' })}
                          >
                            {t('unmatch')}
                          </Button>
                        ) : (
                          <Button
                            variant="tertiary"
                            onClick={() => action.mutate({ line: l, op: 'restore' })}
                          >
                            {t('restore')}
                          </Button>
                        )}
                      </div>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {matching && s ? (
        <MatchDialog
          line={matching}
          currency={s.account.currency}
          onClose={() => setMatching(null)}
        />
      ) : null}
      {creating && s ? (
        <MovementDialog
          preset={{
            accountId: s.account.id,
            kind: Number(creating.amount) < 0 ? 'bank_fee' : 'income',
            amount: creating.amount,
            occurredOn: creating.occurredOn,
            description: creating.description,
            reference: creating.reference,
            statementLineId: creating.id,
          }}
          onClose={() => setCreating(null)}
        />
      ) : null}
    </Drawer>
  );
}

/** Movimientos sin conciliar del mismo importe, para vincular a mano una línea del extracto. */
function MatchDialog({
  line,
  currency,
  onClose,
}: {
  line: StatementLineDto;
  currency: string;
  onClose: () => void;
}) {
  const t = useTranslations('finance.reconciliation');
  const tc = useTranslations();
  const format = useFormat();
  const refresh = useFinanceRefresh();
  const { showError } = useErrors();
  const candidates = useQuery({
    queryKey: ['finance', 'line-candidates', line.id],
    queryFn: () => api<LineCandidates>(`finance/statement-lines/${line.id}/candidates`),
  });
  const match = useMutation({
    mutationFn: (movementId: string) =>
      api(`finance/statement-lines/${line.id}/match`, { method: 'POST', body: { movementId } }),
    onSuccess: () => {
      refresh();
      toast({ title: t('matched') });
      onClose();
    },
    onError: showError,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('matchTitle')}
      description={t('matchHint', {
        amount: format.money(line.amount, currency),
        date: format.day(line.occurredOn),
      })}
      footer={<Button onClick={onClose}>{tc('ui.close')}</Button>}
    >
      {candidates.error ? (
        <LoadError error={candidates.error} retry={candidates.refetch} />
      ) : candidates.isPending ? (
        <Skeleton className="h-24" />
      ) : !candidates.data.items.length ? (
        <p className="text-ink-3 text-sm">{t('noCandidates')}</p>
      ) : (
        <ul className="border-line divide-line divide-y rounded-md border text-sm">
          {candidates.data.items.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-3 py-2">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2">
                  <span className="font-medium tabular-nums">{m.number}</span>
                  <MovementKindBadge kind={m.kind} />
                </span>
                <span className="text-ink-3 truncate text-xs">
                  {[format.day(m.occurredOn), m.description, m.reference]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <Button
                variant="secondary"
                loading={match.isPending && match.variables === m.id}
                onClick={() => match.mutate(m.id)}
              >
                {t('link')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
