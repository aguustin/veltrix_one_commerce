'use client';

import {
  PromotionTargetKind,
  PromotionType,
  SalesChannel,
  type PromotionDto,
} from '@commerce/contracts';
import {
  Badge,
  Button,
  Checkbox,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Select,
  Switch,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgePercent, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { decimalField, editableDecimal } from '@/lib/decimal';
import { useFormErrors } from '@/lib/use-form-errors';
import { useFormat } from '@/lib/use-format';
import {
  BrandPicker,
  CategoryPicker,
  SellablePicker,
  sellableLabel,
  useBrands,
  useCategories,
} from './common';

export function PromotionsPage() {
  const t = useTranslations('catalog');
  const { can } = useSession();
  const format = useFormat();
  const [editing, setEditing] = useState<PromotionDto | 'new' | null>(null);
  const promotions = useQuery({
    queryKey: ['catalog', 'promotions'],
    queryFn: () => api<{ items: PromotionDto[] }>('promotions'),
    select: (d) => d.items,
  });
  const editable = can('catalog.promotions.manage');
  const columns = useMemo<ColumnDef<PromotionDto>[]>(
    () => [
      {
        accessorKey: 'name',
        header: t('fields.name'),
        meta: { label: t('fields.name') },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-col">
            <span className="font-medium">{p.name}</span>
            <span className="text-ink-3 text-xs">{summary(p)}</span>
          </span>
        ),
      },
      {
        accessorKey: 'type',
        header: t('promotions.type'),
        meta: { label: t('promotions.type') },
        cell: ({ row: { original: p } }) => t(`promotionTypes.${p.type}`),
      },
      {
        id: 'applies',
        header: t('promotions.appliesTo'),
        meta: { label: t('promotions.appliesTo') },
        cell: ({ row: { original: p } }) => (
          <span className="text-ink-2 line-clamp-2 text-xs">
            {p.type === 'combo'
              ? p.comboItems.map((i) => `${i.quantity} × ${i.label}`).join(' + ')
              : p.targets.map((x) => x.label).join(', ')}
          </span>
        ),
      },
      {
        id: 'validity',
        header: t('promotions.validity'),
        meta: { label: t('promotions.validity') },
        cell: ({ row: { original: p } }) =>
          p.validFrom || p.validUntil ? (
            <span className="text-xs tabular-nums">
              {p.validFrom ? format.day(p.validFrom) : '…'} –{' '}
              {p.validUntil ? format.day(p.validUntil) : '…'}
            </span>
          ) : (
            <span className="text-ink-3 text-xs">{t('promotions.always')}</span>
          ),
      },
      {
        accessorKey: 'isActive',
        header: t('fields.status'),
        meta: { label: t('fields.status') },
        cell: ({ row: { original: p } }) => (
          <span className="flex flex-wrap gap-1">
            {p.isActive ? (
              <Badge tone="ok">{t('fields.active')}</Badge>
            ) : (
              <Badge>{t('status.inactive')}</Badge>
            )}
            {p.stackable ? <Badge tone="accent">{t('promotions.stackable')}</Badge> : null}
          </span>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `summary` depende de t y format
    [t, format],
  );

  function summary(p: PromotionDto): string {
    const money = (v: string | null) => (v ? format.money(v, p.currency) : '');
    switch (p.type) {
      case 'percent':
        return t('promotions.summary.percent', { percent: p.percent ?? '' });
      case 'amount':
        return t('promotions.summary.amount', { amount: money(p.amount) });
      case 'promo_price':
        return t('promotions.summary.promo_price', { price: money(p.price) });
      case 'quantity':
        return p.payQuantity
          ? t('promotions.summary.quantityPay', { min: p.minQuantity ?? '', pay: p.payQuantity })
          : t('promotions.summary.quantityPercent', {
              min: p.minQuantity ?? '',
              percent: p.percent ?? '',
            });
      case 'combo':
        return t('promotions.summary.combo', { price: money(p.price) });
    }
  }

  return (
    <>
      <PageHeader
        title={t('promotions.title')}
        description={t('promotions.description')}
        actions={
          editable ? (
            <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
              {t('promotions.new')}
            </Button>
          ) : null
        }
      />
      {promotions.error ? (
        <LoadError error={promotions.error} retry={promotions.refetch} />
      ) : (
        <DataTable
          caption={t('promotions.title')}
          columns={columns}
          data={promotions.data ?? []}
          getRowId={(p) => p.id}
          loading={promotions.isPending}
          onRowClick={editable ? setEditing : undefined}
          empty={
            <EmptyState
              icon={BadgePercent}
              title={t('promotions.empty')}
              description={t('promotions.emptyBody')}
            />
          }
        />
      )}
      {editing ? (
        <PromotionDialog
          key={editing === 'new' ? 'new' : editing.id}
          promotion={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

type TargetDraft = { kind: PromotionTargetKind; id: string; label: string };
type ComboDraft = { presentationId: string; label: string; quantity: string };

function PromotionDialog({
  promotion: p,
  onClose,
}: {
  promotion: PromotionDto | null;
  onClose: () => void;
}) {
  const t = useTranslations('catalog');
  const tc = useTranslations();
  const queryClient = useQueryClient();
  const { errorOf, fromApi } = useFormErrors();
  const { locale } = useFormat();
  const ed = (v: string | null | undefined) => editableDecimal(v ?? null, locale);
  const categories = useCategories();
  const brands = useBrands();
  const branches = useQuery({
    queryKey: ['me', 'branches'],
    queryFn: () => api<{ items: { id: string; name: string }[] }>('me/branches'),
    select: (d) => d.items,
  });
  const [name, setName] = useState(p?.name ?? '');
  const [type, setType] = useState<PromotionType>(p?.type ?? 'percent');
  const [percent, setPercent] = useState(ed(p?.percent));
  const [amount, setAmount] = useState(ed(p?.amount));
  const [price, setPrice] = useState(ed(p?.price));
  const [minQuantity, setMinQuantity] = useState(ed(p?.minQuantity));
  const [payQuantity, setPayQuantity] = useState(ed(p?.payQuantity));
  const [quantityMode, setQuantityMode] = useState<'pay' | 'percent'>(
    p?.percent ? 'percent' : 'pay',
  );
  const [currency, setCurrency] = useState(p?.currency ?? 'ARS');
  const [validFrom, setValidFrom] = useState(p?.validFrom ?? '');
  const [validUntil, setValidUntil] = useState(p?.validUntil ?? '');
  const [priority, setPriority] = useState(String(p?.priority ?? 0));
  const [stackable, setStackable] = useState(p?.stackable ?? false);
  const [isActive, setIsActive] = useState(p?.isActive ?? true);
  const [channels, setChannels] = useState<SalesChannel[]>(p?.channels ?? []);
  const [branchIds, setBranchIds] = useState<string[]>(p?.branches.map((b) => b.id) ?? []);
  const [targets, setTargets] = useState<TargetDraft[]>(p?.targets ?? []);
  const [combo, setCombo] = useState<ComboDraft[]>(
    p?.comboItems.map((c) => ({ ...c, quantity: ed(c.quantity) })) ?? [],
  );
  const [targetKind, setTargetKind] = useState<PromotionTargetKind>('product');

  const usesPercent = type === 'percent' || (type === 'quantity' && quantityMode === 'percent');
  const usesMoney = type === 'amount' || type === 'promo_price' || type === 'combo';
  const num = (v: string, d = 4) => (v.trim() === '' ? null : (decimalField(v, d) ?? v.trim()));
  const body = {
    name,
    type,
    isActive,
    stackable,
    priority: Number.parseInt(priority, 10) || 0,
    validFrom: validFrom || null,
    validUntil: validUntil || null,
    currency: usesMoney ? currency : null,
    percent: usesPercent ? num(percent) : null,
    amount: type === 'amount' ? num(amount, 2) : null,
    price: type === 'promo_price' || type === 'combo' ? num(price, 2) : null,
    minQuantity: type === 'quantity' ? num(minQuantity) : null,
    payQuantity: type === 'quantity' && quantityMode === 'pay' ? num(payQuantity) : null,
    channels,
    branchIds,
    targets: type === 'combo' ? [] : targets.map(({ kind, id }) => ({ kind, id })),
    comboItems:
      type === 'combo'
        ? combo.map((c) => ({ presentationId: c.presentationId, quantity: num(c.quantity) ?? '' }))
        : [],
  };
  const save = useMutation({
    mutationFn: () =>
      p
        ? api<PromotionDto>(`promotions/${p.id}`, {
            method: 'PATCH',
            body: { ...body, version: p.version },
          })
        : api<PromotionDto>('promotions', { method: 'POST', body }),
    onSuccess: () => {
      toast({ title: tc('common.saved') });
      void queryClient.invalidateQueries({ queryKey: ['catalog', 'promotions'] });
      onClose();
    },
    onError: fromApi,
  });
  const addTarget = (x: TargetDraft) =>
    setTargets((list) =>
      list.some((y) => y.kind === x.kind && y.id === x.id) ? list : [...list, x],
    );
  const toggle = <T,>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  return (
    <Dialog
      open
      size="lg"
      onOpenChange={(o) => !o && onClose()}
      title={p ? t('promotions.edit') : t('promotions.new')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!name.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('fields.name')} required error={errorOf('name')}>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('promotions.type')} hint={t(`promotionTypeHints.${type}`)}>
          <Select value={type} onChange={(e) => setType(e.target.value as PromotionType)}>
            {PromotionType.options.map((x) => (
              <option key={x} value={x}>
                {t(`promotionTypes.${x}`)}
              </option>
            ))}
          </Select>
        </Field>

        {type === 'quantity' ? (
          <>
            <Field label={t('promotions.minQuantity')} required error={errorOf('minQuantity')}>
              <Input
                value={minQuantity}
                inputMode="decimal"
                onChange={(e) => setMinQuantity(e.target.value)}
              />
            </Field>
            <Field label={t('promotions.quantityMode')}>
              <Select
                value={quantityMode}
                onChange={(e) => setQuantityMode(e.target.value as 'pay' | 'percent')}
              >
                <option value="pay">{t('promotions.modePay')}</option>
                <option value="percent">{t('promotions.modePercent')}</option>
              </Select>
            </Field>
            {quantityMode === 'pay' ? (
              <Field label={t('promotions.payQuantity')} required error={errorOf('payQuantity')}>
                <Input
                  value={payQuantity}
                  inputMode="decimal"
                  onChange={(e) => setPayQuantity(e.target.value)}
                />
              </Field>
            ) : null}
          </>
        ) : null}
        {usesPercent ? (
          <Field label={t('promotions.percent')} required error={errorOf('percent')}>
            <Input
              value={percent}
              inputMode="decimal"
              onChange={(e) => setPercent(e.target.value)}
            />
          </Field>
        ) : null}
        {type === 'amount' ? (
          <Field label={t('promotions.amount')} required error={errorOf('amount')}>
            <Input value={amount} inputMode="decimal" onChange={(e) => setAmount(e.target.value)} />
          </Field>
        ) : null}
        {type === 'promo_price' || type === 'combo' ? (
          <Field
            label={type === 'combo' ? t('promotions.comboPrice') : t('promotions.promoPrice')}
            required
            error={errorOf('price')}
          >
            <Input value={price} inputMode="decimal" onChange={(e) => setPrice(e.target.value)} />
          </Field>
        ) : null}
        {usesMoney ? (
          <Field label={t('priceLists.currency')} error={errorOf('currency')}>
            <Input
              value={currency}
              maxLength={3}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            />
          </Field>
        ) : null}

        {type === 'combo' ? (
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-sm font-medium">{t('promotions.comboItems')}</legend>
            {errorOf('comboItems') ? (
              <p className="text-danger mb-1 text-xs">{errorOf('comboItems')}</p>
            ) : null}
            <ul className="mb-2 flex flex-col gap-1.5">
              {combo.map((c, i) => (
                <li key={c.presentationId} className="flex items-center gap-2 text-sm">
                  <Input
                    aria-label={t('promotions.quantityOf', { name: c.label })}
                    value={c.quantity}
                    inputMode="decimal"
                    className="h-8 w-20"
                    onChange={(e) =>
                      setCombo((list) =>
                        list.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)),
                      )
                    }
                  />
                  <span className="min-w-0 flex-1 truncate">× {c.label}</span>
                  <IconButton
                    icon={X}
                    size="sm"
                    label={tc('ui.remove')}
                    onClick={() => setCombo((l) => l.filter((_, j) => j !== i))}
                  />
                </li>
              ))}
            </ul>
            <SellablePicker
              value={null}
              placeholder={t('promotions.addItem')}
              onChange={(s) =>
                s &&
                setCombo((list) =>
                  list.some((x) => x.presentationId === s.presentationId)
                    ? list
                    : [
                        ...list,
                        {
                          presentationId: s.presentationId,
                          label: sellableLabel(s),
                          quantity: '1',
                        },
                      ],
                )
              }
            />
          </fieldset>
        ) : (
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-sm font-medium">{t('promotions.appliesTo')}</legend>
            {errorOf('targets') ? (
              <p className="text-danger mb-1 text-xs">{errorOf('targets')}</p>
            ) : null}
            <ul className="mb-2 flex flex-wrap gap-1.5">
              {targets.map((x) => (
                <li
                  key={`${x.kind}:${x.id}`}
                  className="bg-muted inline-flex h-6 items-center gap-1 rounded-sm pr-0.5 pl-2 text-xs"
                >
                  <span className="text-ink-3">{t(`targetKinds.${x.kind}`)}</span> {x.label}
                  <IconButton
                    icon={X}
                    size="sm"
                    label={tc('ui.remove')}
                    onClick={() =>
                      setTargets((l) => l.filter((y) => !(y.kind === x.kind && y.id === x.id)))
                    }
                  />
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Select
                aria-label={t('promotions.targetKind')}
                value={targetKind}
                className="w-40"
                onChange={(e) => setTargetKind(e.target.value as PromotionTargetKind)}
              >
                {PromotionTargetKind.options.map((k) => (
                  <option key={k} value={k}>
                    {t(`targetKinds.${k}`)}
                  </option>
                ))}
              </Select>
              <div className="min-w-60 flex-1">
                {targetKind === 'category' ? (
                  <CategoryPicker
                    value={null}
                    placeholder={t('promotions.addTarget')}
                    onChange={(id) => {
                      const c = categories.data?.find((x) => x.id === id);
                      if (c) addTarget({ kind: 'category', id: c.id, label: c.path });
                    }}
                  />
                ) : targetKind === 'brand' ? (
                  <BrandPicker
                    value={null}
                    placeholder={t('promotions.addTarget')}
                    onChange={(id) => {
                      const b = brands.data?.find((x) => x.id === id);
                      if (b) addTarget({ kind: 'brand', id: b.id, label: b.name });
                    }}
                  />
                ) : (
                  <SellablePicker
                    value={null}
                    placeholder={t('promotions.addTarget')}
                    onChange={(s) => {
                      if (!s) return;
                      if (targetKind === 'product')
                        addTarget({ kind: 'product', id: s.productId, label: s.productName });
                      else if (targetKind === 'variant')
                        addTarget({
                          kind: 'variant',
                          id: s.variantId,
                          label: [s.productName, s.variantLabel].filter(Boolean).join(' · '),
                        });
                      else
                        addTarget({
                          kind: 'presentation',
                          id: s.presentationId,
                          label: sellableLabel(s),
                        });
                    }}
                  />
                )}
              </div>
            </div>
          </fieldset>
        )}

        <Field label={t('priceLists.validFrom')}>
          <Input type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />
        </Field>
        <Field label={t('priceLists.validUntil')} error={errorOf('validUntil')}>
          <Input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">{t('promotions.channels')}</legend>
          <p className="text-ink-3 mb-1.5 text-xs">{t('promotions.allIfNone')}</p>
          <div className="flex flex-col gap-1.5">
            {SalesChannel.options.map((c) => (
              <label key={c} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={channels.includes(c)}
                  onCheckedChange={() => setChannels((l) => toggle(l, c))}
                />
                {tc(`organization.channels.${c}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">{t('promotions.branches')}</legend>
          <p className="text-ink-3 mb-1.5 text-xs">{t('promotions.allIfNone')}</p>
          <div className="flex flex-col gap-1.5">
            {(branches.data ?? []).map((b) => (
              <label key={b.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={branchIds.includes(b.id)}
                  onCheckedChange={() => setBranchIds((l) => toggle(l, b.id))}
                />
                {b.name}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label={t('priceLists.priorityLabel')} hint={t('promotions.priorityHint')}>
          <Input
            value={priority}
            inputMode="numeric"
            onChange={(e) => setPriority(e.target.value)}
          />
        </Field>
        <div className="flex flex-col gap-3">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>
              {t('promotions.stackable')}
              <span className="text-ink-3 block text-xs">{t('promotions.stackableHint')}</span>
            </span>
            <Switch checked={stackable} onCheckedChange={setStackable} />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            {t('fields.active')}
            <Switch checked={isActive} onCheckedChange={setIsActive} />
          </label>
        </div>
      </div>
    </Dialog>
  );
}
