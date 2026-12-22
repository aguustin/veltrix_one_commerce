'use client';

import { SalesChannel, type Simulation } from '@commerce/contracts';
import {
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Select,
} from '@commerce/ui';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Calculator, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/client-api';
import { decimalField } from '@/lib/decimal';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { SellablePicker, sellableLabel } from './common';

interface Line {
  presentationId: string;
  label: string;
  quantity: string;
}

/**
 * Qué precio y qué promociones se aplicarían a un carrito, en una sucursal, canal y momento
 * dados (P03). Es la misma resolución que usarán ventas y POS.
 */
export function SimulatorPage() {
  const t = useTranslations('catalog');
  const tc = useTranslations();
  const format = useFormat();
  const { showError } = useErrors();
  const [lines, setLines] = useState<Line[]>([]);
  const [branchId, setBranchId] = useState('');
  const [channel, setChannel] = useState<SalesChannel | ''>('');
  const [at, setAt] = useState('');
  const branches = useQuery({
    queryKey: ['me', 'branches'],
    queryFn: () => api<{ items: { id: string; name: string }[] }>('me/branches'),
    select: (d) => d.items,
  });
  const run = useMutation({
    mutationFn: () =>
      api<Simulation>('catalog/prices/simulate', {
        method: 'POST',
        body: {
          branchId: branchId || null,
          channel: channel || null,
          at: at ? new Date(at).toISOString() : null,
          lines: lines.map((l) => ({
            presentationId: l.presentationId,
            quantity: decimalField(l.quantity),
          })),
        },
      }),
    onError: showError,
  });
  const invalid = lines.some(
    (l) => !decimalField(l.quantity) || Number(decimalField(l.quantity)) <= 0,
  );
  const result = run.data;
  return (
    <>
      <PageHeader title={t('simulator.title')} description={t('simulator.description')} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <Card
          title={t('simulator.context')}
          footer={
            <Button
              variant="primary"
              icon={Calculator}
              disabled={lines.length === 0 || invalid}
              loading={run.isPending}
              onClick={() => run.mutate()}
            >
              {t('simulator.run')}
            </Button>
          }
        >
          <div className="flex flex-col gap-4">
            <Field label={t('priceLists.branch')}>
              <Select value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">{t('simulator.anyBranch')}</option>
                {(branches.data ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('priceLists.channel')}>
              <Select
                value={channel}
                onChange={(e) => setChannel(e.target.value as SalesChannel | '')}
              >
                <option value="">{t('simulator.anyChannel')}</option>
                {SalesChannel.options.map((c) => (
                  <option key={c} value={c}>
                    {tc(`organization.channels.${c}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('simulator.at')} hint={t('simulator.atHint')}>
              <Input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
            </Field>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">{t('simulator.items')}</legend>
              <ul className="mb-2 flex flex-col gap-1.5">
                {lines.map((l, i) => (
                  <li key={l.presentationId} className="flex items-center gap-2 text-sm">
                    <Input
                      aria-label={t('promotions.quantityOf', { name: l.label })}
                      value={l.quantity}
                      inputMode="decimal"
                      className="h-8 w-20"
                      onChange={(e) =>
                        setLines((list) =>
                          list.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)),
                        )
                      }
                    />
                    <span className="min-w-0 flex-1 truncate">{l.label}</span>
                    <IconButton
                      icon={X}
                      size="sm"
                      label={tc('ui.remove')}
                      onClick={() => setLines((list) => list.filter((_, j) => j !== i))}
                    />
                  </li>
                ))}
              </ul>
              <SellablePicker
                value={null}
                placeholder={t('promotions.addItem')}
                onChange={(s) =>
                  s &&
                  setLines((list) =>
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
          </div>
        </Card>
        <Card title={t('simulator.result')}>
          {!result ? (
            <EmptyState icon={Calculator} title={t('simulator.empty')} />
          ) : (
            <div className="flex flex-col gap-4">
              <p className="text-ink-2 text-sm">
                {result.lists.length
                  ? t('simulator.listsInOrder', {
                      lists: result.lists.map((l) => l.name).join(' › '),
                    })
                  : t('simulator.noLists')}
              </p>
              {result.lines.some((l) => l.unitPrice === null) ? (
                <Banner tone="warn">{t('simulator.missingPrice')}</Banner>
              ) : null}
              <table className="w-full text-sm">
                <thead className="text-ink-3 border-line border-b text-left text-xs">
                  <tr>
                    <th className="py-2 font-medium">{t('fields.item')}</th>
                    <th className="py-2 text-right font-medium">{t('simulator.unitPrice')}</th>
                    <th className="py-2 text-right font-medium">{t('simulator.discount')}</th>
                    <th className="py-2 text-right font-medium">{t('simulator.net')}</th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {result.lines.map((l) => (
                    <tr key={l.presentationId} className="align-top">
                      <td className="py-2">
                        <span className="block">
                          {l.quantity} × {l.label}
                        </span>
                        <span className="text-ink-3 block text-xs">
                          {l.priceList ? l.priceList.name : t('simulator.noPrice')}
                          {l.source && l.source !== 'presentation'
                            ? ` · ${t(`priceSource.${l.source}`)}`
                            : ''}
                          {l.taxIncluded === false ? ` · ${t('priceLists.taxExcluded')}` : ''}
                        </span>
                        {l.promotions.map((p) => (
                          <Badge key={p.id} tone="accent">
                            {p.name}
                          </Badge>
                        ))}
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {l.unitPrice ? format.money(l.unitPrice, result.currency) : '—'}
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {Number(l.discount) > 0
                          ? `−${format.money(l.discount, result.currency)}`
                          : ''}
                      </td>
                      <td className="py-2 text-right font-medium tabular-nums">
                        {format.money(l.net, result.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-line border-t">
                  <tr>
                    <td className="py-2 font-medium">{t('simulator.total')}</td>
                    <td className="py-2 text-right tabular-nums">
                      {format.money(result.gross, result.currency)}
                    </td>
                    <td className="py-2 text-right tabular-nums">
                      {Number(result.discount) > 0
                        ? `−${format.money(result.discount, result.currency)}`
                        : ''}
                    </td>
                    <td className="py-2 text-right font-semibold tabular-nums">
                      {format.money(result.net, result.currency)}
                    </td>
                  </tr>
                </tfoot>
              </table>
              <p className="text-ink-3 text-xs">{t('simulator.rulesNote')}</p>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
