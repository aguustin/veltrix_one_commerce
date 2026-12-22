'use client';

import {
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  ImportField,
  type ImportPreview,
  type ImportResult,
} from '@commerce/contracts';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dropzone,
  Field,
  PageHeader,
  Select,
  Switch,
  buttonClass,
  toast,
} from '@commerce/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, FileUp, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { usePriceLists } from './common';

export function ExchangePage() {
  const t = useTranslations('catalog');
  const { can } = useSession();
  return (
    <>
      <PageHeader title={t('exchange.title')} description={t('exchange.description')} />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        {can('catalog.import') ? <ImportWizard /> : null}
        {can('catalog.export') ? <ExportCard /> : null}
      </div>
    </>
  );
}

/** Excel en español guarda CSV en Windows-1252; si no es UTF-8 válido, se relee así. */
async function readText(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

const TEMPLATE =
  '\ufeffNombre;SKU;Código de barras;Código interno;Categoría;Marca;Unidad;IVA;Precio;Descripción;Grupo;Atributo: Talle\r\n' +
  'Yerba mate 1 kg;YER-001;7790000000001;;Almacén > Infusiones;Marca;u;21;3250,50;;;\r\n' +
  'Remera lisa;REM-S;;;Indumentaria;;u;21;12000;;Remera lisa;S\r\n' +
  'Remera lisa;REM-M;;;Indumentaria;;u;21;12000;;Remera lisa;M\r\n';

function ImportWizard() {
  const t = useTranslations('catalog');
  const tc = useTranslations();
  const format = useFormat();
  const queryClient = useQueryClient();
  const { showError } = useErrors();
  const lists = usePriceLists();
  const [file, setFile] = useState<{ name: string; content: string } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [mode, setMode] = useState<'create' | 'upsert'>('create');
  const [priceListId, setPriceListId] = useState('');
  const [createMissing, setCreateMissing] = useState(true);
  const [mapping, setMapping] = useState<Partial<Record<ImportField, number>> | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const request = () => ({
    content: file!.content,
    mode,
    priceListId: priceListId || null,
    createMissing,
    ...(mapping ? { mapping } : {}),
  });
  const preview = useMutation({
    mutationFn: () =>
      api<ImportPreview>('catalog/import/preview', { method: 'POST', body: request() }),
    onSuccess: (p) => setMapping(p.mapping as Partial<Record<ImportField, number>>),
    onError: showError,
  });
  const commit = useMutation({
    mutationFn: () =>
      api<ImportResult>('catalog/import/commit', { method: 'POST', body: request() }),
    onSuccess: (r) => {
      setResult(r);
      toast({ title: t('exchange.imported', { count: r.created + r.updated }) });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError: showError,
  });
  const reset = () => {
    setFile(null);
    setMapping(null);
    setResult(null);
    preview.reset();
  };
  const p = preview.data;

  if (result)
    return (
      <Card
        title={t('exchange.done')}
        footer={
          <Button icon={RotateCcw} onClick={reset}>
            {t('exchange.another')}
          </Button>
        }
      >
        <ul className="flex flex-col gap-1 text-sm">
          <li>{t('exchange.resultCreated', { count: result.created })}</li>
          <li>{t('exchange.resultUpdated', { count: result.updated })}</li>
          <li>{t('exchange.resultSkipped', { count: result.skipped })}</li>
          <li>{t('exchange.resultPrices', { count: result.pricesSet })}</li>
        </ul>
        <p className="text-ink-3 mt-3 text-xs">{t('exchange.draftNote')}</p>
      </Card>
    );

  return (
    <Card
      title={t('exchange.import')}
      description={t('exchange.importHint', { rows: format.number(IMPORT_MAX_ROWS) })}
      action={
        <a
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`}
          download="plantilla-catalogo.csv"
          className={buttonClass('tertiary', 'sm')}
        >
          {t('exchange.template')}
        </a>
      }
      footer={
        file ? (
          <>
            <Button onClick={reset}>{tc('ui.cancel')}</Button>
            <Button loading={preview.isPending} onClick={() => preview.mutate()}>
              {p ? t('exchange.refresh') : t('exchange.preview')}
            </Button>
            {p ? (
              <Button
                variant="primary"
                disabled={p.summary.create + p.summary.update === 0}
                loading={commit.isPending}
                onClick={() => commit.mutate()}
              >
                {t('exchange.commit', { count: p.summary.create + p.summary.update })}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {file ? (
          <p className="flex items-center gap-2 text-sm">
            <FileUp size={16} aria-hidden className="text-ink-3" />
            <span className="font-medium">{file.name}</span>
          </p>
        ) : (
          <Dropzone
            label={t('exchange.drop')}
            hint={t('exchange.dropHint', { size: format.bytes(IMPORT_MAX_BYTES) })}
            accept=".csv,.txt,text/csv"
            onFiles={async ([f]) => {
              if (!f) return;
              if (f.size > IMPORT_MAX_BYTES) {
                setFileError(t('exchange.tooLarge', { size: format.bytes(IMPORT_MAX_BYTES) }));
                return;
              }
              setFileError(null);
              setMapping(null);
              setFile({ name: f.name, content: await readText(f) });
            }}
          />
        )}
        {fileError ? <Banner tone="danger">{fileError}</Banner> : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('exchange.mode')} hint={t(`exchange.modeHint.${mode}`)}>
            <Select value={mode} onChange={(e) => setMode(e.target.value as 'create' | 'upsert')}>
              <option value="create">{t('exchange.modes.create')}</option>
              <option value="upsert">{t('exchange.modes.upsert')}</option>
            </Select>
          </Field>
          <Field label={t('fields.priceList')} hint={t('exchange.priceListHint')}>
            <Select value={priceListId} onChange={(e) => setPriceListId(e.target.value)}>
              <option value="">{t('exchange.noPrices')}</option>
              {(lists.data ?? [])
                .filter((l) => l.isActive)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </Select>
          </Field>
          <label className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
            <span>
              {t('exchange.createMissing')}
              <span className="text-ink-3 block text-xs">{t('exchange.createMissingHint')}</span>
            </span>
            <Switch checked={createMissing} onCheckedChange={setCreateMissing} />
          </label>
        </div>

        {p ? (
          <>
            <section aria-label={t('exchange.mapping')}>
              <h3 className="mb-2 text-sm font-medium">{t('exchange.mapping')}</h3>
              <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
                {ImportField.options.map((f) => (
                  <label
                    key={f}
                    className="grid grid-cols-[9rem_minmax(0,1fr)] items-center gap-2 text-sm"
                  >
                    <span className="text-ink-2">{t(`importFields.${f}`)}</span>
                    <Select
                      value={mapping?.[f] ?? ''}
                      className="h-8"
                      onChange={(e) => {
                        const v = e.target.value;
                        setMapping((m) => {
                          const next = { ...m };
                          if (v === '') delete next[f];
                          else next[f] = Number(v);
                          return next;
                        });
                      }}
                    >
                      <option value="">{t('exchange.ignore')}</option>
                      {p.columns.map((c, i) => (
                        <option key={i} value={i}>
                          {c || t('exchange.column', { n: i + 1 })}
                        </option>
                      ))}
                    </Select>
                  </label>
                ))}
              </div>
              {p.attributeColumns.length ? (
                <p className="text-ink-2 mt-2 text-xs">
                  {t('exchange.attributeColumns', {
                    columns: p.attributeColumns.map((a) => a.name).join(', '),
                  })}
                </p>
              ) : (
                <p className="text-ink-3 mt-2 text-xs">{t('exchange.attributeHint')}</p>
              )}
            </section>
            <div className="flex flex-wrap gap-2">
              <Badge tone="ok">{t('exchange.summary.create', { count: p.summary.create })}</Badge>
              {p.summary.update ? (
                <Badge tone="accent">
                  {t('exchange.summary.update', { count: p.summary.update })}
                </Badge>
              ) : null}
              {p.summary.skip ? (
                <Badge>{t('exchange.summary.skip', { count: p.summary.skip })}</Badge>
              ) : null}
              {p.summary.error ? (
                <Badge tone="danger">
                  {t('exchange.summary.error', { count: p.summary.error })}
                </Badge>
              ) : null}
            </div>
            {p.summary.error ? <Banner tone="warn">{t('exchange.errorsNote')}</Banner> : null}
            <div className="max-h-96 overflow-auto">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('exchange.rows')}</caption>
                <thead className="text-ink-3 bg-surface sticky top-0 text-left text-xs">
                  <tr>
                    <th className="py-1.5 pr-2 font-medium">{t('exchange.line')}</th>
                    <th className="py-1.5 pr-2 font-medium">{t('fields.name')}</th>
                    <th className="py-1.5 pr-2 font-medium">{t('fields.sku')}</th>
                    <th className="py-1.5 font-medium">{t('exchange.outcome')}</th>
                  </tr>
                </thead>
                <tbody className="divide-line divide-y">
                  {p.rows.map((r) => (
                    <tr key={r.line} className="align-top">
                      <td className="text-ink-3 py-1.5 pr-2 tabular-nums">{r.line}</td>
                      <td className="py-1.5 pr-2">{r.name}</td>
                      <td className="py-1.5 pr-2 tabular-nums">{r.sku ?? ''}</td>
                      <td className="py-1.5">
                        {r.action === 'error' ? (
                          <ul className="text-danger text-xs">
                            {r.errors.map((e, i) => (
                              <li key={i}>
                                {t.has(`importFields.${e.field}`)
                                  ? t(`importFields.${e.field}`)
                                  : e.field}
                                :{' '}
                                {tc.has(`validation.${e.code}`)
                                  ? tc(`validation.${e.code}`)
                                  : tc('validation.invalid')}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <span className="text-ink-2 text-xs">
                            {t(`exchange.actions.${r.action}`)}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </div>
    </Card>
  );
}

function ExportCard() {
  const t = useTranslations('catalog');
  const lists = usePriceLists();
  const [priceListId, setPriceListId] = useState('');
  return (
    <Card
      title={t('exchange.export')}
      description={t('exchange.exportHint')}
      footer={
        <a
          href={`/api/catalog/export${priceListId ? `?priceListId=${priceListId}` : ''}`}
          download
          className={buttonClass('primary')}
        >
          <Download size={16} aria-hidden /> {t('exchange.download')}
        </a>
      }
    >
      <Field label={t('fields.priceList')}>
        <Select value={priceListId} onChange={(e) => setPriceListId(e.target.value)}>
          <option value="">{t('exchange.noPrices')}</option>
          {(lists.data ?? []).map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </Select>
      </Field>
    </Card>
  );
}
