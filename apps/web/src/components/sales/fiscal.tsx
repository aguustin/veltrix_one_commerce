'use client';

import {
  FiscalDocumentStatus,
  FiscalEnvironment,
  type FiscalDocumentDto,
  type FiscalDocumentPage,
  type FiscalSettingsDto,
  type FiscalTestResult,
  type SalesSettingsDto,
} from '@commerce/contracts';
import {
  Banner,
  Button,
  Card,
  DataTable,
  Drawer,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  Textarea,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useActiveBranch } from '@/components/branch-context';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { FiscalBadge, useFiscalName, useSalesRefresh } from './common';

export function FiscalDocumentsPage() {
  const t = useTranslations('fiscal');
  const format = useFormat();
  const fiscalName = useFiscalName();
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const list = useInfiniteQuery({
    queryKey: ['fiscal', 'documents', { status, kind }],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: '50' });
      if (status) p.set('status', status);
      if (kind) p.set('kind', kind);
      if (pageParam) p.set('cursor', pageParam);
      return api<FiscalDocumentPage>(`fiscal/documents?${p}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (p) => p,
  });
  const rows = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const columns = useMemo<ColumnDef<FiscalDocumentDto>[]>(
    () => [
      {
        id: 'number',
        header: t('fields.document'),
        meta: { label: t('fields.document') },
        cell: ({ row: { original: d } }) => (
          <span className="flex flex-col">
            <span className="font-medium tabular-nums">{fiscalName(d)}</span>
            <span className="text-ink-3 text-xs">
              {format.day(d.issuedOn)} · {d.source.number ?? ''}
            </span>
          </span>
        ),
      },
      {
        id: 'receiver',
        header: t('fields.receiver'),
        meta: { label: t('fields.receiver') },
        cell: ({ row: { original: d } }) => (
          <span className="flex flex-col">
            <span>{d.receiver.name ?? t('finalConsumer')}</span>
            <span className="text-ink-3 text-xs">
              {d.receiver.docNumber !== '0' ? d.receiver.docNumber : ''}
            </span>
          </span>
        ),
      },
      {
        id: 'total',
        header: t('fields.total'),
        meta: { label: t('fields.total'), align: 'right' },
        cell: ({ row: { original: d } }) => (
          <span className="tabular-nums">{format.money(d.total, d.currency)}</span>
        ),
      },
      {
        id: 'status',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: d } }) => (
          <span className="flex flex-col gap-1">
            <FiscalBadge status={d.status} />
            {d.environment !== 'production' ? (
              <span className="text-ink-3 text-xs">{t(`environments.${d.environment}`)}</span>
            ) : null}
          </span>
        ),
      },
    ],
    [t, format, fiscalName],
  );
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="mb-3 flex flex-wrap gap-2">
        <Select
          className="w-44"
          aria-label={t('fields.status')}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t('allStatuses')}</option>
          {FiscalDocumentStatus.options.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
        <Select
          className="w-44"
          aria-label={t('fields.kind')}
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">{t('allKinds')}</option>
          <option value="invoice">{t('kinds.invoice')}</option>
          <option value="credit_note">{t('kinds.credit_note')}</option>
        </Select>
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
          onRowClick={(r) => setOpen(r.id)}
          hasMore={list.hasNextPage}
          loadingMore={list.isFetchingNextPage}
          onLoadMore={() => void list.fetchNextPage()}
          empty={<EmptyState icon={FileText} title={t('empty')} description={t('emptyBody')} />}
        />
      )}
      {open ? <FiscalDrawer id={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function FiscalDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('fiscal');
  const format = useFormat();
  const fiscalName = useFiscalName();
  const refresh = useSalesRefresh();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const doc = useQuery({
    queryKey: ['fiscal', 'document', id],
    queryFn: () => api<FiscalDocumentDto>(`fiscal/documents/${id}`),
  });
  const d = doc.data;
  const retry = useMutation({
    mutationFn: () =>
      api<FiscalDocumentDto>(`fiscal/documents/${id}/retry`, { method: 'POST', body: {} }),
    onSuccess: (x) => {
      queryClient.setQueryData(['fiscal', 'document', id], x);
      refresh();
      toast({ title: x.status === 'authorized' ? t('authorized') : t('stillPending') });
    },
    onError: showError,
  });
  const money = (v: string) => format.money(v, d!.currency);
  return (
    <Drawer
      open
      width={600}
      onOpenChange={(v) => !v && onClose()}
      title={d ? fiscalName(d) : t('title')}
      footer={
        d?.can.retry ? (
          <Button variant="primary" loading={retry.isPending} onClick={() => retry.mutate()}>
            {t('retry')}
          </Button>
        ) : undefined
      }
    >
      {doc.error ? (
        <LoadError error={doc.error} retry={doc.refetch} />
      ) : !d ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="flex flex-col gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <FiscalBadge status={d.status} />
            <span className="text-ink-3 text-xs">
              {t(`environments.${d.environment}`)} · {t('typeCode', { code: d.typeCode })} ·{' '}
              {d.branch.name}
            </span>
          </div>
          {d.environment !== 'production' ? <Banner tone="warn">{t('notValid')}</Banner> : null}
          {d.lastError ? (
            <Banner tone={d.status === 'rejected' ? 'danger' : 'warn'}>{d.lastError}</Banner>
          ) : null}
          {d.observations.length ? (
            <ul className="text-ink-2 list-disc pl-5 text-xs">
              {d.observations.map((o) => (
                <li key={o.code}>
                  {o.code}: {o.message}
                </li>
              ))}
            </ul>
          ) : null}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
            <dt className="text-ink-3">{t('fields.issuedOn')}</dt>
            <dd>{format.day(d.issuedOn)}</dd>
            <dt className="text-ink-3">{t('fields.source')}</dt>
            <dd>{d.source.number ?? '—'}</dd>
            <dt className="text-ink-3">{t('fields.receiver')}</dt>
            <dd>
              {d.receiver.name ?? t('finalConsumer')}{' '}
              {d.receiver.docNumber !== '0' ? `· ${d.receiver.docNumber}` : ''}
            </dd>
            {d.associated ? (
              <>
                <dt className="text-ink-3">{t('fields.associated')}</dt>
                <dd>{fiscalName({ kind: 'invoice', ...d.associated })}</dd>
              </>
            ) : null}
            <dt className="text-ink-3">CAE</dt>
            <dd className="tabular-nums">{d.cae ?? '—'}</dd>
            <dt className="text-ink-3">{t('fields.caeDueOn')}</dt>
            <dd>{d.caeDueOn ? format.day(d.caeDueOn) : '—'}</dd>
            <dt className="text-ink-3">{t('fields.attempts')}</dt>
            <dd>
              {d.attempts}
              {d.nextAttemptAt && d.status === 'pending'
                ? ` · ${t('nextAttempt', { date: format.dateTime(d.nextAttemptAt) })}`
                : ''}
            </dd>
          </dl>
          <dl className="ml-auto grid w-full max-w-72 grid-cols-2 gap-1">
            <dt className="text-ink-2">{t('fields.netTaxed')}</dt>
            <dd className="text-right tabular-nums">{money(d.netTaxed)}</dd>
            {Number(d.netUntaxed) ? (
              <>
                <dt className="text-ink-2">{t('fields.netUntaxed')}</dt>
                <dd className="text-right tabular-nums">{money(d.netUntaxed)}</dd>
              </>
            ) : null}
            {Number(d.exempt) ? (
              <>
                <dt className="text-ink-2">{t('fields.exempt')}</dt>
                <dd className="text-right tabular-nums">{money(d.exempt)}</dd>
              </>
            ) : null}
            {d.taxes.map((x) => (
              <div key={x.ivaRate} className="contents">
                <dt className="text-ink-2">{t('iva', { rate: x.ivaRate })}</dt>
                <dd className="text-right tabular-nums">{money(x.amount)}</dd>
              </div>
            ))}
            <dt className="font-semibold">{t('fields.total')}</dt>
            <dd className="text-right font-semibold tabular-nums">{money(d.total)}</dd>
          </dl>
        </div>
      )}
    </Drawer>
  );
}

// ── Configuración ────────────────────────────────────────────
export function SalesSettingsPage() {
  const t = useTranslations('sales.settings');
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <div className="flex max-w-4xl flex-col gap-4">
        <SalesSettingsCard />
        <FiscalSettingsCard />
      </div>
    </>
  );
}

function SalesSettingsCard() {
  const t = useTranslations('sales.settings');
  const tc = useTranslations();
  const { locale } = useFormat();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const settings = useQuery({
    queryKey: ['sales', 'settings'],
    queryFn: () => api<SalesSettingsDto>('sales/settings'),
  });
  const s = settings.data;
  const [draft, setDraft] = useState<{ max: string; reserve: boolean; validity: string } | null>(
    null,
  );
  const f =
    draft ??
    (s
      ? {
          max: editableDecimal(s.maxDiscountPercent, locale),
          reserve: s.reserveOrders,
          validity: s.orderValidityDays?.toString() ?? '',
        }
      : null);
  const save = useMutation({
    mutationFn: () =>
      api<SalesSettingsDto>('sales/settings', {
        method: 'PATCH',
        body: {
          maxDiscountPercent: decimalField(f!.max) ?? f!.max,
          reserveOrders: f!.reserve,
          orderValidityDays: f!.validity.trim() ? Number.parseInt(f!.validity, 10) : null,
          version: s!.version,
        },
      }),
    onSuccess: (d) => {
      queryClient.setQueryData(['sales', 'settings'], d);
      setDraft(null);
      toast({ title: tc('common.saved') });
    },
    onError: fromApi,
  });
  if (settings.error) return <LoadError error={settings.error} retry={settings.refetch} />;
  if (!f) return <Skeleton className="h-40" />;
  return (
    <Card
      title={t('salesTitle')}
      footer={
        <Button
          variant="primary"
          disabled={!draft}
          loading={save.isPending}
          onClick={() => save.mutate()}
        >
          {tc('common.save')}
        </Button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label={t('maxDiscount')}
          hint={t('maxDiscountHint')}
          error={errorOf('maxDiscountPercent')}
        >
          <Input
            value={f.max}
            inputMode="decimal"
            className="w-28"
            onChange={(e) => setDraft({ ...f, max: e.target.value })}
          />
        </Field>
        <Field
          label={t('orderValidity')}
          hint={t('orderValidityHint')}
          error={errorOf('orderValidityDays')}
        >
          <Input
            value={f.validity}
            inputMode="numeric"
            className="w-28"
            onChange={(e) => setDraft({ ...f, validity: e.target.value })}
          />
        </Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <Switch checked={f.reserve} onCheckedChange={(v) => setDraft({ ...f, reserve: v })} />
          {t('reserveOrders')}
        </label>
      </div>
    </Card>
  );
}

type FiscalDraft = {
  enabled: boolean;
  environment: FiscalSettingsDto['environment'];
  cuit: string;
  legalName: string;
  taxCondition: string;
  grossIncome: string;
  activityStart: string;
  address: string;
  anonymousLimit: string;
};

function FiscalSettingsCard() {
  const t = useTranslations('fiscal.settings');
  const tf = useTranslations('fiscal');
  const tc = useTranslations();
  const format = useFormat();
  const { branches } = useActiveBranch();
  const { can } = useSession();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const { showError } = useErrors();
  const settings = useQuery({
    queryKey: ['fiscal', 'settings'],
    queryFn: () => api<FiscalSettingsDto>('fiscal/settings'),
    enabled: can('settings.organization.manage'),
  });
  const s = settings.data;
  const [draft, setDraft] = useState<FiscalDraft | null>(null);
  const f: FiscalDraft | null =
    draft ??
    (s
      ? {
          enabled: s.enabled,
          environment: s.environment,
          cuit: s.cuit ?? '',
          legalName: s.legalName ?? '',
          taxCondition: s.taxCondition ?? '',
          grossIncome: s.grossIncome ?? '',
          activityStart: s.activityStart ?? '',
          address: s.address ?? '',
          anonymousLimit: editableDecimal(s.anonymousLimit, format.locale),
        }
      : null);
  const set = (patch: Partial<FiscalDraft>) => setDraft({ ...f!, ...patch });
  const onSaved = (d: FiscalSettingsDto) => {
    queryClient.setQueryData(['fiscal', 'settings'], d);
    setDraft(null);
    toast({ title: tc('common.saved') });
  };
  const save = useMutation({
    mutationFn: () =>
      api<FiscalSettingsDto>('fiscal/settings', {
        method: 'PATCH',
        body: {
          enabled: f!.enabled,
          environment: f!.environment,
          cuit: f!.cuit.replace(/\D/g, '') || null,
          legalName: f!.legalName.trim() || null,
          taxCondition: f!.taxCondition || null,
          grossIncome: f!.grossIncome.trim() || null,
          activityStart: f!.activityStart || null,
          address: f!.address.trim() || null,
          anonymousLimit: f!.anonymousLimit.trim()
            ? (decimalField(f!.anonymousLimit, 2) ?? f!.anonymousLimit)
            : null,
          version: s!.version,
        },
      }),
    onSuccess: onSaved,
    onError: fromApi,
  });
  const [cert, setCert] = useState('');
  const [key, setKey] = useState('');
  const upload = useMutation({
    mutationFn: () =>
      api<FiscalSettingsDto>('fiscal/settings/certificate', {
        method: 'POST',
        body: { certificate: cert, privateKey: key },
      }),
    onSuccess: (d) => {
      setCert('');
      setKey('');
      onSaved(d);
    },
    onError: fromApi,
  });
  const [test, setTest] = useState<FiscalTestResult | null>(null);
  const runTest = useMutation({
    mutationFn: () => api<FiscalTestResult>('fiscal/settings/test', { method: 'POST', body: {} }),
    onSuccess: setTest,
    onError: showError,
  });
  const [posBranch, setPosBranch] = useState('');
  const [posNumber, setPosNumber] = useState('');
  const addPos = useMutation({
    mutationFn: () =>
      api('fiscal/points-of-sale', {
        method: 'POST',
        body: { branchId: posBranch, number: Number.parseInt(posNumber, 10) },
      }),
    onSuccess: () => {
      setPosNumber('');
      void queryClient.invalidateQueries({ queryKey: ['fiscal', 'settings'] });
      toast({ title: tc('common.saved') });
    },
    onError: fromApi,
  });
  const togglePos = useMutation({
    mutationFn: (p: FiscalSettingsDto['pointsOfSale'][number]) =>
      api(`fiscal/points-of-sale/${p.id}`, {
        method: 'PATCH',
        body: { isActive: !p.isActive, version: p.version },
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['fiscal', 'settings'] }),
    onError: showError,
  });
  if (settings.error) return <LoadError error={settings.error} retry={settings.refetch} />;
  if (!f || !s) return <Skeleton className="h-64" />;
  const readFile = (file: File | undefined, to: (v: string) => void) => {
    if (file) void file.text().then(to);
  };
  return (
    <Card
      title={t('title')}
      description={t('description')}
      footer={
        <>
          <Button loading={runTest.isPending} onClick={() => runTest.mutate()}>
            {t('test')}
          </Button>
          <Button
            variant="primary"
            disabled={!draft}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {s.ready ? (
          <Banner tone="ok">
            {t('ready', { environment: tf(`environments.${s.environment}`) })}
          </Banner>
        ) : (
          <Banner tone="warn">
            {t('missing')} {s.missing.map((m) => t(`missingItems.${m}`)).join(', ')}
          </Banner>
        )}
        {test ? (
          <Banner tone={test.ok ? 'ok' : 'danger'}>
            {test.ok ? t('testOk') : t('testFailed')} {test.message ?? ''}
            {test.lastNumbers.length
              ? ` · ${test.lastNumbers.map((n) => t('lastNumber', { pos: n.pointOfSale, type: n.typeCode, number: n.number })).join(' · ')}`
              : ''}
          </Banner>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <Switch checked={f.enabled} onCheckedChange={(v) => set({ enabled: v })} />
            {t('enabled')}
          </label>
          <Field
            label={t('environment')}
            hint={t('environmentHint')}
            error={errorOf('environment')}
          >
            <Select
              value={f.environment}
              onChange={(e) => set({ environment: e.target.value as FiscalDraft['environment'] })}
            >
              {FiscalEnvironment.options.map((e) => (
                <option key={e} value={e}>
                  {tf(`environments.${e}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('cuit')} error={errorOf('cuit')}>
            <Input
              value={f.cuit}
              maxLength={13}
              inputMode="numeric"
              onChange={(e) => set({ cuit: e.target.value })}
            />
          </Field>
          <Field label={t('legalName')} error={errorOf('legalName')}>
            <Input
              value={f.legalName}
              maxLength={200}
              onChange={(e) => set({ legalName: e.target.value })}
            />
          </Field>
          <Field label={t('taxCondition')} error={errorOf('taxCondition')}>
            <Select value={f.taxCondition} onChange={(e) => set({ taxCondition: e.target.value })}>
              <option value="">{tc('common.notSet')}</option>
              {(['registered', 'monotax', 'exempt'] as const).map((c) => (
                <option key={c} value={c}>
                  {tc(`customers.taxCondition.${c}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('grossIncome')} error={errorOf('grossIncome')}>
            <Input
              value={f.grossIncome}
              maxLength={40}
              onChange={(e) => set({ grossIncome: e.target.value })}
            />
          </Field>
          <Field label={t('activityStart')} error={errorOf('activityStart')}>
            <Input
              type="date"
              value={f.activityStart}
              onChange={(e) => set({ activityStart: e.target.value })}
            />
          </Field>
          <Field label={t('address')} className="sm:col-span-2" error={errorOf('address')}>
            <Input
              value={f.address}
              maxLength={300}
              onChange={(e) => set({ address: e.target.value })}
            />
          </Field>
          <Field
            label={t('anonymousLimit')}
            hint={t('anonymousLimitHint')}
            error={errorOf('anonymousLimit')}
          >
            <Input
              value={f.anonymousLimit}
              inputMode="decimal"
              className="w-40"
              onChange={(e) => set({ anonymousLimit: e.target.value })}
            />
          </Field>
        </div>

        <section className="border-line flex flex-col gap-2 border-t pt-4">
          <h3 className="font-semibold">{t('certificate')}</h3>
          <p className="text-ink-2 text-sm">
            {s.certificate.uploaded
              ? t('certificateInfo', {
                  subject: s.certificate.subject ?? '',
                  date: s.certificate.expiresAt ? format.date(s.certificate.expiresAt) : '—',
                })
              : t('noCertificate')}
          </p>
          <p className="text-ink-3 text-xs">{t('certificateHint')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t('certificatePem')} error={errorOf('certificate')}>
              <Textarea
                rows={3}
                value={cert}
                onChange={(e) => setCert(e.target.value)}
                placeholder="-----BEGIN CERTIFICATE-----"
              />
              <input
                type="file"
                accept=".crt,.pem,.cer"
                className="mt-1 text-xs"
                onChange={(e) => readFile(e.target.files?.[0], setCert)}
              />
            </Field>
            <Field label={t('privateKey')} error={errorOf('privateKey')}>
              <Textarea
                rows={3}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="-----BEGIN PRIVATE KEY-----"
              />
              <input
                type="file"
                accept=".key,.pem"
                className="mt-1 text-xs"
                onChange={(e) => readFile(e.target.files?.[0], setKey)}
              />
            </Field>
          </div>
          <div>
            <Button
              disabled={!cert.trim() || !key.trim()}
              loading={upload.isPending}
              onClick={() => upload.mutate()}
            >
              {t('upload')}
            </Button>
          </div>
        </section>

        <section className="border-line flex flex-col gap-2 border-t pt-4">
          <h3 className="font-semibold">{t('pointsOfSale')}</h3>
          <p className="text-ink-3 text-xs">{t('pointsOfSaleHint')}</p>
          <ul className="flex flex-col gap-1">
            {s.pointsOfSale.map((p) => (
              <li key={p.id} className="flex items-center gap-3 text-sm">
                <span className="tabular-nums">{String(p.number).padStart(5, '0')}</span>
                <span>{p.branch.name}</span>
                <span className="ml-auto flex items-center gap-2">
                  <Switch
                    checked={p.isActive}
                    aria-label={tc('common.active')}
                    onCheckedChange={() => togglePos.mutate(p)}
                  />
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('branch')} error={errorOf('branchId')}>
              <Select value={posBranch} onChange={(e) => setPosBranch(e.target.value)}>
                <option value="" disabled />
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('posNumber')} error={errorOf('number')}>
              <Input
                value={posNumber}
                inputMode="numeric"
                className="w-28"
                onChange={(e) => setPosNumber(e.target.value)}
              />
            </Field>
            <Button
              disabled={!posBranch || !posNumber.trim()}
              loading={addPos.isPending}
              onClick={() => addPos.mutate()}
            >
              {t('addPos')}
            </Button>
          </div>
        </section>
      </div>
    </Card>
  );
}
