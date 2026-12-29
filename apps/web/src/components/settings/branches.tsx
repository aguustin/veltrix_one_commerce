'use client';

import {
  WarehouseKind,
  type BranchDto,
  type LocationDto,
  type WarehouseDto,
} from '@commerce/contracts';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  IconButton,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Switch,
  toast,
  type ColumnDef,
} from '@commerce/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Store, Warehouse } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useBranches } from '@/lib/queries';
import { useErrors } from '@/lib/use-errors';

/**
 * Sucursales, depósitos y ubicaciones (02 §11). Nada se elimina: se desactiva, porque las
 * operaciones confirmadas los referencian.
 */
export function BranchesPage() {
  const t = useTranslations('branches');
  const branches = useBranches();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<BranchDto | 'new' | null>(null);
  const selected = branches.data?.find((b) => b.id === (selectedId ?? branches.data[0]?.id));

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
            {t('newBranch')}
          </Button>
        }
      />
      {branches.error ? (
        <LoadError error={branches.error} retry={branches.refetch} />
      ) : branches.isPending ? (
        <Skeleton className="h-60 w-full" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
          <Card title={t('branchList')}>
            <ul className="-mx-2 flex flex-col gap-0.5">
              {branches.data.map((b) => (
                <li key={b.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(b.id)}
                    aria-current={b.id === selected?.id ? 'true' : undefined}
                    className={
                      b.id === selected?.id
                        ? 'bg-accent-subtle flex w-full items-center gap-2 rounded-sm px-2 py-2 text-left'
                        : 'hover:bg-muted flex w-full items-center gap-2 rounded-sm px-2 py-2 text-left'
                    }
                  >
                    <Store size={16} strokeWidth={1.5} aria-hidden className="text-ink-3" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{b.name}</span>
                      <span className="text-ink-3 block text-xs tabular-nums">
                        {b.code} · {t('warehouseCount', { count: b.warehouseCount })}
                      </span>
                    </span>
                    {b.isActive ? null : <Badge>{t('inactive')}</Badge>}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          {selected ? <BranchDetail branch={selected} onEdit={() => setEditing(selected)} /> : null}
        </div>
      )}
      {editing ? (
        <BranchDialog
          key={editing === 'new' ? 'new' : editing.id}
          branch={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onCreated={(b) => setSelectedId(b.id)}
        />
      ) : null}
    </>
  );
}

function useInvalidateStructure() {
  const queryClient = useQueryClient();
  return () => {
    for (const key of ['branches', 'warehouses', 'locations', 'me'])
      void queryClient.invalidateQueries({ queryKey: [key] });
  };
}

function BranchDetail({ branch, onEdit }: { branch: BranchDto; onEdit: () => void }) {
  const t = useTranslations('branches');
  const [editing, setEditing] = useState<WarehouseDto | 'new' | null>(null);
  const [open, setOpen] = useState<WarehouseDto | null>(null);
  const warehouses = useQuery({
    queryKey: ['warehouses', branch.id],
    queryFn: () => api<{ items: WarehouseDto[] }>(`warehouses?branchId=${branch.id}`),
    select: (d) => d.items,
  });

  const columns = useMemo<ColumnDef<WarehouseDto>[]>(
    () => [
      {
        accessorKey: 'name',
        header: t('name'),
        meta: { label: t('name') },
        cell: ({ row: { original: w } }) => (
          <span className="flex items-center gap-2">
            <span className="truncate font-medium">{w.name}</span>
            {w.isDefault ? <Badge tone="accent">{t('default')}</Badge> : null}
            {w.isActive ? null : <Badge>{t('inactive')}</Badge>}
          </span>
        ),
      },
      {
        accessorKey: 'code',
        header: t('code'),
        meta: { label: t('code') },
        cell: ({ getValue }) => <span className="tabular-nums">{getValue<string>()}</span>,
      },
      {
        accessorKey: 'kind',
        header: t('kind'),
        meta: { label: t('kind') },
        cell: ({ row: { original: w } }) => t(`kinds.${w.kind}`),
      },
      {
        accessorKey: 'allowsSales',
        header: t('allowsSales'),
        meta: { label: t('allowsSales') },
        cell: ({ row: { original: w } }) => t(w.allowsSales ? 'yes' : 'no'),
      },
      {
        accessorKey: 'locationCount',
        header: t('locations'),
        meta: { label: t('locations') },
        cell: ({ getValue }) => <span className="tabular-nums">{getValue<number>()}</span>,
      },
      {
        id: 'actions',
        header: t('actions'),
        enableSorting: false,
        meta: { actions: true },
        cell: ({ row: { original: w } }) => (
          <IconButton
            icon={Pencil}
            size="sm"
            label={t('editWarehouse', { name: w.name })}
            onClick={(e) => {
              e.stopPropagation();
              setEditing(w);
            }}
          />
        ),
      },
    ],
    [t],
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card
        title={branch.name}
        description={[branch.code, branch.address, branch.phone].filter(Boolean).join(' · ')}
        action={
          <Button icon={Pencil} onClick={onEdit}>
            {t('editBranch')}
          </Button>
        }
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">{t('warehouses')}</h3>
          <Button icon={Plus} onClick={() => setEditing('new')} disabled={!branch.isActive}>
            {t('newWarehouse')}
          </Button>
        </div>
        {warehouses.error ? (
          <LoadError error={warehouses.error} retry={warehouses.refetch} />
        ) : (
          <DataTable
            caption={t('warehouses')}
            columns={columns}
            data={warehouses.data ?? []}
            getRowId={(w) => w.id}
            loading={warehouses.isPending}
            onRowClick={setOpen}
            empty={<EmptyState icon={Warehouse} title={t('noWarehouses')} />}
          />
        )}
      </Card>
      {editing ? (
        <WarehouseDialog
          key={editing === 'new' ? 'new' : editing.id}
          branchId={branch.id}
          warehouse={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <Drawer
        open={open !== null}
        onOpenChange={(o) => !o && setOpen(null)}
        title={open ? open.name : ''}
        description={open ? t('locationsOf', { code: open.code }) : undefined}
      >
        {open ? <Locations warehouse={open} /> : null}
      </Drawer>
    </div>
  );
}

const blank = (v: string) => (v.trim() === '' ? null : v.trim());

function BranchDialog({
  branch,
  onClose,
  onCreated,
}: {
  branch: BranchDto | null;
  onClose: () => void;
  onCreated: (b: BranchDto) => void;
}) {
  const t = useTranslations('branches');
  const tc = useTranslations();
  const invalidate = useInvalidateStructure();
  const { showError } = useErrors();
  const [code, setCode] = useState(branch?.code ?? '');
  const [name, setName] = useState(branch?.name ?? '');
  const [address, setAddress] = useState(branch?.address ?? '');
  const [phone, setPhone] = useState(branch?.phone ?? '');
  const [isActive, setIsActive] = useState(branch?.isActive ?? true);
  const [withWarehouse, setWithWarehouse] = useState(true);
  const save = useMutation({
    mutationFn: () =>
      branch
        ? api<BranchDto>(`branches/${branch.id}`, {
            method: 'PATCH',
            body: {
              code,
              name,
              address: blank(address),
              phone: blank(phone),
              isActive,
              version: branch.version,
            },
          })
        : api<BranchDto>('branches', {
            method: 'POST',
            body: {
              code,
              name,
              address: blank(address),
              phone: blank(phone),
              createDefaultWarehouse: withWarehouse,
            },
          }),
    onSuccess: (saved) => {
      toast({ title: tc('common.saved') });
      if (!branch) onCreated(saved);
      onClose();
    },
    onError: showError,
    onSettled: invalidate,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="sm"
      title={branch ? t('editBranch') : t('newBranch')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!code.trim() || !name.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('name')} required>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('code')} hint={t('codeHint')} required>
          <Input value={code} maxLength={20} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label={t('address')}>
          <Input value={address} maxLength={300} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <Field label={t('phone')}>
          <Input value={phone} maxLength={40} onChange={(e) => setPhone(e.target.value)} />
        </Field>
        {branch ? (
          <label className="flex items-center justify-between gap-3 text-sm">
            {t('active')}
            <Switch checked={isActive} onCheckedChange={setIsActive} />
          </label>
        ) : (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={withWarehouse}
              onCheckedChange={(v) => setWithWarehouse(v === true)}
            />
            {t('createDefaultWarehouse')}
          </label>
        )}
      </div>
    </Dialog>
  );
}

function WarehouseDialog({
  branchId,
  warehouse,
  onClose,
}: {
  branchId: string;
  warehouse: WarehouseDto | null;
  onClose: () => void;
}) {
  const t = useTranslations('branches');
  const tc = useTranslations();
  const invalidate = useInvalidateStructure();
  const { showError } = useErrors();
  const [code, setCode] = useState(warehouse?.code ?? '');
  const [name, setName] = useState(warehouse?.name ?? '');
  const [kind, setKind] = useState<WarehouseKind>(warehouse?.kind ?? 'storage');
  const [allowsSales, setAllowsSales] = useState(warehouse?.allowsSales ?? true);
  const [isDefault, setIsDefault] = useState(warehouse?.isDefault ?? false);
  const [isActive, setIsActive] = useState(warehouse?.isActive ?? true);
  const save = useMutation({
    mutationFn: () =>
      warehouse
        ? api(`warehouses/${warehouse.id}`, {
            method: 'PATCH',
            body: {
              code,
              name,
              kind,
              allowsSales,
              isActive,
              ...(isDefault && !warehouse.isDefault ? { isDefault: true } : {}),
              version: warehouse.version,
            },
          })
        : api('warehouses', {
            method: 'POST',
            body: { branchId, code, name, kind, allowsSales, isDefault },
          }),
    onSuccess: () => {
      toast({ title: tc('common.saved') });
      onClose();
    },
    onError: showError,
    onSettled: invalidate,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="sm"
      title={warehouse ? t('editWarehouse', { name: warehouse.name }) : t('newWarehouse')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!code.trim() || !name.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t('name')} required>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('code')} hint={t('codeHint')} required>
          <Input value={code} maxLength={20} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label={t('kind')}>
          <Select value={kind} onChange={(e) => setKind(e.target.value as WarehouseKind)}>
            {WarehouseKind.options.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        <label className="flex items-center justify-between gap-3 text-sm">
          {t('allowsSales')}
          <Switch checked={allowsSales} onCheckedChange={setAllowsSales} />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            {t('default')}
            <span className="text-ink-3 block text-xs">{t('defaultHint')}</span>
          </span>
          <Switch
            checked={isDefault}
            disabled={warehouse?.isDefault}
            onCheckedChange={setIsDefault}
          />
        </label>
        {warehouse ? (
          <label className="flex items-center justify-between gap-3 text-sm">
            {t('active')}
            <Switch
              checked={isActive}
              disabled={warehouse.isDefault}
              onCheckedChange={setIsActive}
            />
          </label>
        ) : null}
      </div>
    </Dialog>
  );
}

function Locations({ warehouse }: { warehouse: WarehouseDto }) {
  const t = useTranslations('branches');
  const tc = useTranslations();
  const invalidate = useInvalidateStructure();
  const { showError } = useErrors();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const locations = useQuery({
    queryKey: ['locations', warehouse.id],
    queryFn: () => api<{ items: LocationDto[] }>(`warehouses/${warehouse.id}/locations`),
    select: (d) => d.items,
  });
  const create = useMutation({
    mutationFn: () =>
      api('locations', {
        method: 'POST',
        body: { warehouseId: warehouse.id, code, name: blank(name) },
      }),
    onSuccess: () => {
      setCode('');
      setName('');
      toast({ title: tc('common.saved') });
    },
    onError: showError,
    onSettled: invalidate,
  });
  const toggle = useMutation({
    mutationFn: (l: LocationDto) =>
      api(`locations/${l.id}`, {
        method: 'PATCH',
        body: { isActive: !l.isActive, version: l.version },
      }),
    onError: showError,
    onSettled: invalidate,
  });

  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="text-ink-2">{t('locationsHint')}</p>
      {warehouse.isActive ? (
        <form
          className="grid grid-cols-[8rem_minmax(0,1fr)_auto] items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim()) create.mutate();
          }}
        >
          <Field label={t('code')}>
            <Input value={code} maxLength={20} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <Field label={t('name')}>
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Button type="submit" icon={Plus} loading={create.isPending} disabled={!code.trim()}>
            {t('add')}
          </Button>
        </form>
      ) : null}
      {locations.error ? (
        <LoadError error={locations.error} retry={locations.refetch} />
      ) : locations.isPending ? (
        <Skeleton className="h-20 w-full" />
      ) : locations.data.length === 0 ? (
        <p className="text-ink-3">{t('noLocations')}</p>
      ) : (
        <ul className="divide-line divide-y">
          {locations.data.map((l) => (
            <li key={l.id} className="flex items-center gap-3 py-2">
              <span className="w-24 shrink-0 font-medium tabular-nums">{l.code}</span>
              <span className="text-ink-2 min-w-0 flex-1 truncate">{l.name ?? ''}</span>
              <label className="flex items-center gap-2 text-xs">
                {t('active')}
                <Switch
                  checked={l.isActive}
                  disabled={toggle.isPending}
                  onCheckedChange={() => toggle.mutate(l)}
                  aria-label={t('locationActive', { code: l.code })}
                />
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
