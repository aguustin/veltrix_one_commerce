'use client';

import {
  PaymentMethod,
  PaymentProviderKind,
  type PaymentConditionDto,
  type PaymentProviderDto,
} from '@commerce/contracts';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Dialog,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  Textarea,
  toast,
} from '@commerce/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useActiveBranch } from '@/components/branch-context';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import { AccountSelect } from '../finance/common';
import { useProviders } from './common';

type Method = PaymentMethod;
const METHODS = PaymentMethod.options.filter((m) => m !== 'cash');

/** Proveedores de pago con sus condiciones por medio, tarjeta, cuotas, sucursal y vigencia. */
export function ProvidersPage() {
  const t = useTranslations('payments.providers');
  const tm = useTranslations('payments.methods');
  const format = useFormat();
  const providers = useProviders();
  const [editing, setEditing] = useState<PaymentProviderDto | 'new' | null>(null);
  const [condition, setCondition] = useState<{
    provider: PaymentProviderDto;
    condition?: PaymentConditionDto;
  } | null>(null);
  const pct = (v: string) =>
    `${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })} %`;
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <Button icon={Plus} onClick={() => setEditing('new')}>
            {t('new')}
          </Button>
        }
      />
      {providers.error ? <LoadError error={providers.error} retry={providers.refetch} /> : null}
      {providers.isPending ? <Skeleton className="h-40" /> : null}
      {providers.data && !providers.data.length ? (
        <EmptyState icon={Building2} title={t('empty')} description={t('emptyBody')} />
      ) : null}
      <div className="flex flex-col gap-4">
        {(providers.data ?? []).map((p) => (
          <Card
            key={p.id}
            title={
              <span className="flex flex-wrap items-center gap-2">
                {p.name}
                <Badge tone="neutral">{t(`kinds.${p.kind}`)}</Badge>
                {!p.isActive ? <Badge tone="neutral">{t('inactive')}</Badge> : null}
                {p.hasCredentials ? <Badge tone="ok">{t('hasCredentials')}</Badge> : null}
              </span>
            }
            description={
              <>
                {p.methods.map((m) => tm(m)).join(' · ')}
                {p.defaultFor.length
                  ? ` — ${t('defaultFor', { list: p.defaultFor.map((m) => tm(m)).join(', ') })}`
                  : ''}
                {' — '}
                {t('integration', { name: t(`integrations.${p.integration}`) })}
              </>
            }
            action={
              <span className="flex gap-2">
                <Button variant="tertiary" onClick={() => setEditing(p)}>
                  {t('edit')}
                </Button>
                <Button icon={Plus} onClick={() => setCondition({ provider: p })}>
                  {t('addCondition')}
                </Button>
              </span>
            }
          >
            {p.conditions.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('conditions')}</caption>
                  <thead className="text-ink-3 text-left text-xs">
                    <tr>
                      <th className="py-1 pr-3 font-medium">{t('fields.scope')}</th>
                      <th className="py-1 pr-3 text-right font-medium">{t('fields.fee')}</th>
                      <th className="py-1 pr-3 text-right font-medium">
                        {t('fields.financialCost')}
                      </th>
                      <th className="py-1 pr-3 text-right font-medium">
                        {t('fields.withholding')}
                      </th>
                      <th className="py-1 pr-3 text-right font-medium">{t('fields.days')}</th>
                      <th className="py-1 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {p.conditions.map((c) => (
                      <tr
                        key={c.id}
                        className={`border-line border-t ${c.isActive ? '' : 'opacity-50'}`}
                      >
                        <td className="py-1 pr-3">
                          {[
                            c.method ? tm(c.method) : t('anyMethod'),
                            c.cardBrand,
                            c.installmentsFrom || c.installmentsTo
                              ? t('installmentsRange', {
                                  from: c.installmentsFrom ?? 1,
                                  to: c.installmentsTo ?? 60,
                                })
                              : null,
                            c.branch?.name,
                            c.validFrom || c.validUntil
                              ? t('validity', {
                                  from: c.validFrom ? format.day(c.validFrom) : '…',
                                  to: c.validUntil ? format.day(c.validUntil) : '…',
                                })
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </td>
                        <td className="py-1 pr-3 text-right tabular-nums">
                          {pct(c.feePercent)}
                          {Number(c.fixedFee) ? ` + ${c.fixedFee}` : ''}
                        </td>
                        <td className="py-1 pr-3 text-right tabular-nums">
                          {pct(c.financialCostPercent)}
                        </td>
                        <td className="py-1 pr-3 text-right tabular-nums">
                          {pct(c.withholdingPercent)}
                        </td>
                        <td className="py-1 pr-3 text-right tabular-nums">{c.settlementDays}</td>
                        <td className="py-1 text-right">
                          <Button
                            variant="tertiary"
                            onClick={() => setCondition({ provider: p, condition: c })}
                          >
                            {t('edit')}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-ink-3 text-sm">{t('noConditions')}</p>
            )}
          </Card>
        ))}
      </div>
      {editing ? (
        <ProviderDialog
          provider={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {condition ? (
        <ConditionDialog
          provider={condition.provider}
          condition={condition.condition}
          onClose={() => setCondition(null)}
        />
      ) : null}
    </>
  );
}

function MethodChecks({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: Method[];
  onChange: (v: Method[]) => void;
  options: readonly Method[];
}) {
  const tm = useTranslations('payments.methods');
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-3">
        {options.map((m) => (
          <label key={m} className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={value.includes(m)}
              onCheckedChange={(c) => onChange(c ? [...value, m] : value.filter((x) => x !== m))}
            />
            {tm(m)}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function ProviderDialog({
  provider,
  onClose,
}: {
  provider?: PaymentProviderDto;
  onClose: () => void;
}) {
  const t = useTranslations('payments.providers');
  const tc = useTranslations();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const [name, setName] = useState(provider?.name ?? '');
  const [kind, setKind] = useState<PaymentProviderDto['kind']>(provider?.kind ?? 'card_processor');
  const [methods, setMethods] = useState<Method[]>(
    provider?.methods ?? ['debit_card', 'credit_card'],
  );
  const [defaultFor, setDefaultFor] = useState<Method[]>(provider?.defaultFor ?? []);
  const [credentials, setCredentials] = useState('');
  const [clearCredentials, setClear] = useState(false);
  const [isActive, setIsActive] = useState(provider?.isActive ?? true);
  const [accountId, setAccountId] = useState(provider?.account?.id ?? '');
  const save = useMutation({
    mutationFn: () => {
      const base = {
        name: name.trim(),
        kind,
        methods,
        defaultFor: defaultFor.filter((m) => methods.includes(m)),
        integration: 'manual',
        accountId: accountId || null,
      };
      return provider
        ? api(`payments/providers/${provider.id}`, {
            method: 'PATCH',
            body: {
              ...base,
              isActive,
              version: provider.version,
              ...(clearCredentials
                ? { credentials: null }
                : credentials.trim()
                  ? { credentials: credentials.trim() }
                  : {}),
            },
          })
        : api('payments/providers', {
            method: 'POST',
            body: { ...base, credentials: credentials.trim() || null },
          });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payments'] });
      toast({ title: tc('common.saved') });
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      dirty
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={provider ? provider.name : t('new')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!name.trim() || !methods.length}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('fields.name')} required error={errorOf('name')}>
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t('fields.kind')}>
            <Select
              value={kind}
              onChange={(e) => setKind(e.target.value as PaymentProviderDto['kind'])}
            >
              {PaymentProviderKind.options.map((k) => (
                <option key={k} value={k}>
                  {t(`kinds.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={t('fields.account')} hint={t('accountHint')} error={errorOf('accountId')}>
          <AccountSelect
            label={t('fields.account')}
            emptyLabel={t('noAccount')}
            value={accountId}
            onChange={setAccountId}
          />
        </Field>
        <MethodChecks
          label={t('fields.methods')}
          value={methods}
          onChange={setMethods}
          options={METHODS}
        />
        {errorOf('methods') ? <p className="text-danger text-xs">{errorOf('methods')}</p> : null}
        <MethodChecks
          label={t('fields.defaultFor')}
          value={defaultFor}
          onChange={setDefaultFor}
          options={methods}
        />
        {errorOf('defaultFor') ? (
          <p className="text-danger text-xs">{errorOf('defaultFor')}</p>
        ) : null}
        <p className="text-ink-3 text-xs">{t('defaultForHint')}</p>
        <Field label={t('fields.integration')} hint={t('integrationHint')}>
          <Select value="manual" disabled>
            <option value="manual">{t('integrations.manual')}</option>
          </Select>
        </Field>
        <Field
          label={t('fields.credentials')}
          hint={provider?.hasCredentials ? t('credentialsKept') : t('credentialsHint')}
          error={errorOf('credentials')}
        >
          <Textarea
            rows={2}
            value={credentials}
            maxLength={4000}
            autoComplete="off"
            spellCheck={false}
            disabled={clearCredentials}
            onChange={(e) => setCredentials(e.target.value)}
          />
        </Field>
        {provider?.hasCredentials ? (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={clearCredentials} onCheckedChange={(c) => setClear(c === true)} />
            {t('clearCredentials')}
          </label>
        ) : null}
        {provider ? (
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={isActive} onCheckedChange={setIsActive} />
            {tc('common.active')}
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}

const intOrNull = (v: string) => (v.trim() ? Math.trunc(Number(v)) : null);

function ConditionDialog({
  provider,
  condition,
  onClose,
}: {
  provider: PaymentProviderDto;
  condition?: PaymentConditionDto;
  onClose: () => void;
}) {
  const t = useTranslations('payments.providers');
  const tm = useTranslations('payments.methods');
  const tc = useTranslations();
  const { branches } = useActiveBranch();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const [method, setMethod] = useState<string>(condition?.method ?? '');
  const [cardBrand, setCardBrand] = useState(condition?.cardBrand ?? '');
  const [from, setFrom] = useState(condition?.installmentsFrom?.toString() ?? '');
  const [to, setTo] = useState(condition?.installmentsTo?.toString() ?? '');
  const [branchId, setBranchId] = useState(condition?.branch?.id ?? '');
  const [fee, setFee] = useState(condition?.feePercent ?? '0');
  const [fixed, setFixed] = useState(condition?.fixedFee ?? '0');
  const [financial, setFinancial] = useState(condition?.financialCostPercent ?? '0');
  const [withholding, setWithholding] = useState(condition?.withholdingPercent ?? '0');
  const [days, setDays] = useState(condition?.settlementDays.toString() ?? '0');
  const [validFrom, setValidFrom] = useState(condition?.validFrom ?? '');
  const [validUntil, setValidUntil] = useState(condition?.validUntil ?? '');
  const [isActive, setIsActive] = useState(condition?.isActive ?? true);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        method: method || null,
        cardBrand: cardBrand.trim() || null,
        installmentsFrom: intOrNull(from),
        installmentsTo: intOrNull(to),
        branchId: branchId || null,
        feePercent: decimalField(fee, 4) ?? fee,
        fixedFee: decimalField(fixed, 2) ?? fixed,
        financialCostPercent: decimalField(financial, 4) ?? financial,
        withholdingPercent: decimalField(withholding, 4) ?? withholding,
        settlementDays: Math.trunc(Number(days) || 0),
        validFrom: validFrom || null,
        validUntil: validUntil || null,
      };
      return condition
        ? api(`payments/conditions/${condition.id}`, {
            method: 'PATCH',
            body: { ...body, isActive, version: condition.version },
          })
        : api(`payments/providers/${provider.id}/conditions`, { method: 'POST', body });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['payments'] });
      toast({ title: tc('common.saved') });
      onClose();
    },
    onError: fromApi,
  });
  const num = (label: string, value: string, set: (v: string) => void, path: string) => (
    <Field label={label} error={errorOf(path)}>
      <Input value={value} inputMode="decimal" onChange={(e) => set(e.target.value)} />
    </Field>
  );
  return (
    <Dialog
      open
      dirty
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={t(condition ? 'editCondition' : 'addCondition')}
      description={t('conditionHint', { name: provider.name })}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('fields.method')} error={errorOf('method')}>
          <Select value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="">{t('anyMethod')}</option>
            {provider.methods.map((m) => (
              <option key={m} value={m}>
                {tm(m)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.cardBrand')} hint={t('cardBrandHint')}>
          <Input value={cardBrand} maxLength={40} onChange={(e) => setCardBrand(e.target.value)} />
        </Field>
        <Field label={t('fields.installmentsFrom')} error={errorOf('installmentsFrom')}>
          <Input value={from} inputMode="numeric" onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('fields.installmentsTo')} error={errorOf('installmentsTo')}>
          <Input value={to} inputMode="numeric" onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label={t('fields.branch')} error={errorOf('branchId')}>
          <Select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">{t('anyBranch')}</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('fields.days')} hint={t('daysHint')} error={errorOf('settlementDays')}>
          <Input value={days} inputMode="numeric" onChange={(e) => setDays(e.target.value)} />
        </Field>
        {num(t('fields.feePercent'), fee, setFee, 'feePercent')}
        {num(t('fields.fixedFee'), fixed, setFixed, 'fixedFee')}
        {num(t('fields.financialCostPercent'), financial, setFinancial, 'financialCostPercent')}
        {num(t('fields.withholdingPercent'), withholding, setWithholding, 'withholdingPercent')}
        <Field label={t('fields.validFrom')} error={errorOf('validFrom')}>
          <Input type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />
        </Field>
        <Field label={t('fields.validUntil')} error={errorOf('validUntil')}>
          <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </Field>
        {condition ? (
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={isActive} onCheckedChange={setIsActive} />
            {tc('common.active')}
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}
