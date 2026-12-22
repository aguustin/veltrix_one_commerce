'use client';

import type { AttributeDto, AttributeValueDto, BrandDto, CategoryDto } from '@commerce/contracts';
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Skeleton,
  Switch,
  toast,
} from '@commerce/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FolderTree, Pencil, Plus, Tag, Tags } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { useSession } from '@/components/session';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { useFormErrors } from '@/lib/use-form-errors';
import { CategoryPicker, useAttributes, useBrands, useCategories } from './common';

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ['catalog'] });
}

export function ClassificationPage() {
  const t = useTranslations('catalog');
  return (
    <>
      <PageHeader title={t('classification.title')} description={t('classification.description')} />
      <div className="grid gap-4 xl:grid-cols-3">
        <Categories />
        <Brands />
        <Attributes />
      </div>
    </>
  );
}

// ── Categorías ─────────────────────────────────────────────────
function Categories() {
  const t = useTranslations('catalog');
  const { can } = useSession();
  const categories = useCategories();
  const [editing, setEditing] = useState<CategoryDto | 'new' | null>(null);
  const editable = can('catalog.manage');
  return (
    <Card
      title={t('classification.categories')}
      description={t('classification.categoriesHint')}
      action={
        editable ? (
          <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>
            {t('classification.add')}
          </Button>
        ) : null
      }
    >
      {categories.error ? (
        <LoadError error={categories.error} retry={categories.refetch} />
      ) : categories.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : categories.data.length === 0 ? (
        <EmptyState icon={FolderTree} title={t('classification.noCategories')} />
      ) : (
        <ul className="-mx-2 flex flex-col">
          {categories.data.map((c) => (
            <li
              key={c.id}
              className="hover:bg-muted flex items-center gap-2 rounded-sm py-1 pr-1"
              style={{ paddingLeft: `${0.5 + c.depth * 1.25}rem` }}
            >
              <span
                className={
                  c.isActive
                    ? 'min-w-0 flex-1 truncate text-sm'
                    : 'text-ink-3 min-w-0 flex-1 truncate text-sm'
                }
              >
                {c.name}
              </span>
              {c.isActive ? null : <Badge>{t('status.inactive')}</Badge>}
              <span className="text-ink-3 text-xs tabular-nums">{c.productCount}</span>
              {editable ? (
                <IconButton
                  icon={Pencil}
                  size="sm"
                  label={t('classification.editNamed', { name: c.name })}
                  onClick={() => setEditing(c)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <CategoryDialog
          key={editing === 'new' ? 'new' : editing.id}
          category={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </Card>
  );
}

function CategoryDialog({
  category: c,
  onClose,
}: {
  category: CategoryDto | null;
  onClose: () => void;
}) {
  const t = useTranslations('catalog');
  const tc = useTranslations();
  const invalidate = useInvalidate();
  const { errorOf, fromApi } = useFormErrors();
  const [name, setName] = useState(c?.name ?? '');
  const [parentId, setParentId] = useState<string | null>(c?.parentId ?? null);
  const [isActive, setIsActive] = useState(c?.isActive ?? true);
  const save = useMutation({
    mutationFn: () =>
      c
        ? api(`categories/${c.id}`, {
            method: 'PATCH',
            body: { name, parentId, isActive, version: c.version },
          })
        : api('categories', { method: 'POST', body: { name, parentId } }),
    onSuccess: () => {
      toast({ title: tc('common.saved') });
      invalidate();
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && onClose()}
      title={c ? t('classification.editCategory') : t('classification.newCategory')}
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
      <div className="flex flex-col gap-4">
        <Field label={t('fields.name')} required error={errorOf('name')}>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field
          label={t('classification.parent')}
          hint={t('classification.parentHint')}
          error={errorOf('parentId')}
        >
          <CategoryPicker
            value={parentId}
            onChange={setParentId}
            exclude={c?.id}
            placeholder={t('classification.root')}
          />
        </Field>
        {c ? (
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>
              {t('fields.active')}
              <span className="text-ink-3 block text-xs">{t('classification.inactiveHint')}</span>
            </span>
            <Switch checked={isActive} onCheckedChange={setIsActive} />
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}

// ── Marcas ─────────────────────────────────────────────────────
function Brands() {
  const t = useTranslations('catalog');
  const { can } = useSession();
  const brands = useBrands();
  const [editing, setEditing] = useState<BrandDto | 'new' | null>(null);
  const editable = can('catalog.manage');
  return (
    <Card
      title={t('classification.brands')}
      action={
        editable ? (
          <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>
            {t('classification.add')}
          </Button>
        ) : null
      }
    >
      {brands.error ? (
        <LoadError error={brands.error} retry={brands.refetch} />
      ) : brands.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : brands.data.length === 0 ? (
        <EmptyState icon={Tag} title={t('classification.noBrands')} />
      ) : (
        <ul className="-mx-2 flex flex-col">
          {brands.data.map((b) => (
            <li
              key={b.id}
              className="hover:bg-muted flex items-center gap-2 rounded-sm py-1 pr-1 pl-2"
            >
              <span
                className={
                  b.isActive
                    ? 'min-w-0 flex-1 truncate text-sm'
                    : 'text-ink-3 min-w-0 flex-1 truncate text-sm'
                }
              >
                {b.name}
              </span>
              {b.isActive ? null : <Badge>{t('status.inactive')}</Badge>}
              <span className="text-ink-3 text-xs tabular-nums">{b.productCount}</span>
              {editable ? (
                <IconButton
                  icon={Pencil}
                  size="sm"
                  label={t('classification.editNamed', { name: b.name })}
                  onClick={() => setEditing(b)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <NameDialog
          key={editing === 'new' ? 'new' : editing.id}
          title={editing === 'new' ? t('classification.newBrand') : t('classification.editBrand')}
          initial={editing === 'new' ? null : editing}
          path="brands"
          onClose={() => setEditing(null)}
        />
      ) : null}
    </Card>
  );
}

/** Alta y edición de marcas y atributos: nombre y activo. */
function NameDialog({
  title,
  initial,
  path,
  onClose,
  withValues = false,
}: {
  title: string;
  initial: { id: string; name: string; isActive: boolean; version: number } | null;
  path: 'brands' | 'attributes';
  onClose: () => void;
  withValues?: boolean;
}) {
  const t = useTranslations('catalog');
  const tc = useTranslations();
  const invalidate = useInvalidate();
  const { errorOf, fromApi } = useFormErrors();
  const [name, setName] = useState(initial?.name ?? '');
  const [values, setValues] = useState('');
  const [isActive, setIsActive] = useState(initial?.isActive ?? true);
  const save = useMutation({
    mutationFn: () =>
      initial
        ? api(`${path}/${initial.id}`, {
            method: 'PATCH',
            body: { name, isActive, version: initial.version },
          })
        : api(path, {
            method: 'POST',
            body: {
              name,
              ...(withValues
                ? {
                    values: values
                      .split(/[,\n]/)
                      .map((v) => v.trim())
                      .filter(Boolean),
                  }
                : {}),
            },
          }),
    onSuccess: () => {
      toast({ title: tc('common.saved') });
      invalidate();
      onClose();
    },
    onError: fromApi,
  });
  return (
    <Dialog
      open
      size="sm"
      onOpenChange={(o) => !o && onClose()}
      title={title}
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
      <div className="flex flex-col gap-4">
        <Field label={t('fields.name')} required error={errorOf('name')}>
          <Input
            value={name}
            maxLength={withValues ? 60 : 120}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        {withValues && !initial ? (
          <Field
            label={t('classification.values')}
            hint={t('classification.valuesHint')}
            error={errorOf('values')}
          >
            <Input
              value={values}
              onChange={(e) => setValues(e.target.value)}
              placeholder="S, M, L, XL"
            />
          </Field>
        ) : null}
        {initial ? (
          <label className="flex items-center justify-between gap-3 text-sm">
            {t('fields.active')}
            <Switch checked={isActive} onCheckedChange={setIsActive} />
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}

// ── Atributos ──────────────────────────────────────────────────
function Attributes() {
  const t = useTranslations('catalog');
  const { can } = useSession();
  const attributes = useAttributes();
  const [editing, setEditing] = useState<AttributeDto | 'new' | null>(null);
  const editable = can('catalog.manage');
  return (
    <Card
      title={t('classification.attributes')}
      description={t('classification.attributesHint')}
      action={
        editable ? (
          <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>
            {t('classification.add')}
          </Button>
        ) : null
      }
    >
      {attributes.error ? (
        <LoadError error={attributes.error} retry={attributes.refetch} />
      ) : attributes.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : attributes.data.length === 0 ? (
        <EmptyState icon={Tags} title={t('classification.noAttributes')} />
      ) : (
        <ul className="divide-line flex flex-col divide-y">
          {attributes.data.map((a) => (
            <li key={a.id} className="py-3">
              <div className="mb-2 flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{a.name}</span>
                {a.isActive ? null : <Badge>{t('status.inactive')}</Badge>}
                {editable ? (
                  <IconButton
                    icon={Pencil}
                    size="sm"
                    label={t('classification.editNamed', { name: a.name })}
                    onClick={() => setEditing(a)}
                  />
                ) : null}
              </div>
              <Values attribute={a} editable={editable} />
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <NameDialog
          key={editing === 'new' ? 'new' : editing.id}
          title={
            editing === 'new' ? t('classification.newAttribute') : t('classification.editAttribute')
          }
          initial={editing === 'new' ? null : editing}
          path="attributes"
          withValues
          onClose={() => setEditing(null)}
        />
      ) : null}
    </Card>
  );
}

function Values({ attribute: a, editable }: { attribute: AttributeDto; editable: boolean }) {
  const t = useTranslations('catalog');
  const invalidate = useInvalidate();
  const { showError } = useErrors();
  const [value, setValue] = useState('');
  const add = useMutation({
    mutationFn: () =>
      api(`attributes/${a.id}/values`, { method: 'POST', body: { value: value.trim() } }),
    onSuccess: () => setValue(''),
    onError: showError,
    onSettled: invalidate,
  });
  const toggle = useMutation({
    mutationFn: (v: AttributeValueDto) =>
      api(`attribute-values/${v.id}`, {
        method: 'PATCH',
        body: { isActive: !v.isActive, version: v.version },
      }),
    onError: showError,
    onSettled: invalidate,
  });
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-wrap gap-1.5">
        {a.values.map((v) => (
          <li key={v.id}>
            <button
              type="button"
              disabled={!editable || toggle.isPending}
              title={
                editable
                  ? v.isActive
                    ? t('classification.deactivateValue')
                    : t('classification.activateValue')
                  : undefined
              }
              onClick={() => toggle.mutate(v)}
              className={
                v.isActive
                  ? 'bg-muted inline-flex h-6 items-center rounded-sm px-2 text-xs'
                  : 'text-ink-3 border-line inline-flex h-6 items-center rounded-sm border border-dashed px-2 text-xs line-through'
              }
              aria-pressed={v.isActive}
            >
              {v.value}
            </button>
          </li>
        ))}
      </ul>
      {editable ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) add.mutate();
          }}
        >
          <Input
            aria-label={t('classification.newValueOf', { name: a.name })}
            placeholder={t('classification.newValue')}
            value={value}
            maxLength={60}
            className="h-8"
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" size="sm" loading={add.isPending} disabled={!value.trim()}>
            {t('classification.add')}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
