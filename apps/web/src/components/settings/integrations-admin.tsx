'use client';

import {
  INTEGRATION_EVENTS,
  IntegrationProduct,
  IntegrationScope,
  type EventsConsoleDto,
  type IntegrationClientDto,
  type IntegrationEvent,
  type PlanUsageDto,
  type WebhookDeliveryDto,
  type WebhookDto,
} from '@commerce/contracts';
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  DataTable,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  IconButton,
  Input,
  Menu,
  MenuItem,
  Select,
  Skeleton,
  toast,
  cn,
  type ColumnDef,
  type Tone,
} from '@commerce/ui';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Copy,
  KeyRound,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Send,
  Webhook,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useRoles } from '@/lib/queries';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';
import { useLabel } from '@/lib/use-label';

const BASE = 'settings/integrations';
const EVENTS = Object.keys(INTEGRATION_EVENTS) as IntegrationEvent[];

function useInvalidate() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: ['settings', 'integrations'] });
}

function copy(text: string, done: string) {
  void navigator.clipboard.writeText(text).then(() => toast({ title: done }));
}

// ── Clientes ───────────────────────────────────────────────────────────────────

export function ClientsTab() {
  const t = useTranslations('integrationsAdmin');
  const format = useFormat();
  const label = useLabel();
  const [editing, setEditing] = useState<IntegrationClientDto | 'new' | null>(null);
  const [revoking, setRevoking] = useState<IntegrationClientDto | null>(null);
  const invalidate = useInvalidate();
  const { showError } = useErrors();
  const query = useQuery({
    queryKey: ['settings', 'integrations', 'clients'],
    queryFn: () => api<{ items: IntegrationClientDto[] }>(`${BASE}/clients`),
    select: (d) => d.items,
  });
  const revoke = useMutation({
    mutationFn: (c: IntegrationClientDto) =>
      api<IntegrationClientDto>(`${BASE}/clients/${c.id}/revoke`, { method: 'POST' }),
    onSuccess: () => {
      toast({ title: t('clients.revoked') });
      setRevoking(null);
    },
    onError: showError,
    onSettled: invalidate,
  });
  const columns = useMemo<ColumnDef<IntegrationClientDto>[]>(
    () => [
      {
        accessorKey: 'name',
        header: t('clients.name'),
        meta: { label: t('clients.name') },
        cell: ({ row: { original: c } }) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{c.name}</span>
            <span className="text-ink-3 truncate font-mono text-xs">{c.clientId}</span>
          </span>
        ),
      },
      {
        accessorKey: 'product',
        header: t('clients.product'),
        meta: { label: t('clients.product') },
        cell: ({ row: { original: c } }) => t(`products.${c.product}`),
      },
      {
        id: 'role',
        header: t('clients.role'),
        meta: { label: t('clients.role') },
        cell: ({ row: { original: c } }) => (c.role ? label(c.role.name) : '—'),
      },
      {
        id: 'scopes',
        header: t('clients.scopes'),
        meta: { label: t('clients.scopes') },
        cell: ({ row: { original: c } }) => (
          <span className="tabular-nums">
            {t('clients.scopeCount', { count: c.scopes.length })}
          </span>
        ),
      },
      {
        accessorKey: 'lastUsedAt',
        header: t('clients.lastUsed'),
        meta: { label: t('clients.lastUsed') },
        cell: ({ row: { original: c } }) =>
          c.lastUsedAt ? format.relative(c.lastUsedAt) : t('clients.never'),
      },
      {
        accessorKey: 'status',
        header: t('status'),
        meta: { label: t('status') },
        cell: ({ row: { original: c } }) => (
          <Badge tone={c.status === 'active' ? 'ok' : 'neutral'}>
            {t(`clients.statuses.${c.status}`)}
          </Badge>
        ),
      },
      {
        id: 'actions',
        header: t('actions'),
        enableSorting: false,
        meta: { actions: true },
        cell: ({ row: { original: c } }) =>
          c.status === 'active' ? (
            <Menu trigger={<IconButton icon={MoreHorizontal} size="sm" label={t('actions')} />}>
              <MenuItem icon={Pencil} onSelect={() => setEditing(c)}>
                {t('edit')}
              </MenuItem>
              <MenuItem danger onSelect={() => setRevoking(c)}>
                {t('clients.revoke')}
              </MenuItem>
            </Menu>
          ) : null,
      },
    ],
    [t, format, label],
  );
  return (
    <div className="flex flex-col gap-4">
      <Banner tone="info">
        <strong className="font-medium">{t('clients.bannerTitle')}</strong> {t('clients.banner')}
      </Banner>
      <div className="flex justify-end">
        <Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>
          {t('clients.new')}
        </Button>
      </div>
      {query.error ? (
        <LoadError error={query.error} retry={query.refetch} />
      ) : (
        <DataTable
          caption={t('clients.title')}
          columns={columns}
          data={query.data ?? []}
          getRowId={(c) => c.id}
          loading={query.isPending}
          empty={
            <EmptyState
              icon={KeyRound}
              title={t('clients.empty')}
              description={t('clients.emptyHint')}
            />
          }
        />
      )}
      {editing ? (
        <ClientDialog
          key={editing === 'new' ? 'new' : editing.id}
          client={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={t('clients.revokeTitle', { name: revoking?.name ?? '' })}
        description={t('clients.revokeDescription')}
        confirmLabel={t('clients.revoke')}
        danger
        loading={revoke.isPending}
        onConfirm={() => revoking && revoke.mutate(revoking)}
      />
    </div>
  );
}

function ClientDialog({
  client,
  onClose,
}: {
  client: IntegrationClientDto | null;
  onClose: () => void;
}) {
  const t = useTranslations('integrationsAdmin');
  const tc = useTranslations();
  const label = useLabel();
  const roles = useRoles();
  const invalidate = useInvalidate();
  const { showError } = useErrors();
  const [name, setName] = useState(client?.name ?? '');
  const [product, setProduct] = useState<IntegrationProduct>(client?.product ?? 'crm');
  const [clientId, setClientId] = useState(client?.clientId ?? '');
  const [roleId, setRoleId] = useState(client?.role?.id ?? '');
  const [scopes, setScopes] = useState<IntegrationScope[]>(
    client?.scopes ?? ['catalog.read', 'prices.read', 'customers.read'],
  );
  const save = useMutation({
    mutationFn: () =>
      client
        ? api<IntegrationClientDto>(`${BASE}/clients/${client.id}`, {
            method: 'PATCH',
            body: { name, roleId, scopes, version: client.version },
          })
        : api<IntegrationClientDto>(`${BASE}/clients`, {
            method: 'POST',
            body: { name, product, clientId: clientId.trim(), roleId, scopes },
          }),
    onSuccess: () => {
      toast({ title: tc('common.saved') });
      onClose();
    },
    onError: showError,
    onSettled: invalidate,
  });
  const toggle = (s: IntegrationScope, on: boolean) =>
    setScopes((prev) => (on ? [...new Set([...prev, s])] : prev.filter((x) => x !== s)));
  const assignable = (roles.data ?? []).filter((r) => !r.isLocked);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={client ? t('clients.edit') : t('clients.new')}
      description={t('clients.dialogHint')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={
              !name.trim() || !roleId || scopes.length === 0 || (!client && !clientId.trim())
            }
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t('clients.name')} required>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('clients.product')} required>
          <Select
            value={product}
            disabled={!!client}
            onChange={(e) => setProduct(e.target.value as IntegrationProduct)}
          >
            {IntegrationProduct.options.map((p) => (
              <option key={p} value={p}>
                {t(`products.${p}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('clients.clientId')} hint={t('clients.clientIdHint')} required>
          <Input
            value={clientId}
            disabled={!!client}
            maxLength={200}
            className="font-mono"
            onChange={(e) => setClientId(e.target.value)}
          />
        </Field>
        <Field label={t('clients.role')} hint={t('clients.roleHint')} required>
          <Select value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            <option value="">{t('clients.pickRole')}</option>
            {assignable.map((r) => (
              <option key={r.id} value={r.id}>
                {label(r.name)}
              </option>
            ))}
          </Select>
        </Field>
        <fieldset className="sm:col-span-2">
          <legend className="mb-2 text-sm font-medium">{t('clients.scopes')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {IntegrationScope.options.map((s) => (
              <label key={s} className="flex items-start gap-2 text-sm">
                <Checkbox
                  checked={scopes.includes(s)}
                  onCheckedChange={(v) => toggle(s, v === true)}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium">
                    {t(`scopes.${s.replace('.', '_')}.label`)}
                  </span>
                  <span className="text-ink-3 block text-xs">
                    {t(`scopes.${s.replace('.', '_')}.hint`)}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </Dialog>
  );
}

// ── Webhooks ───────────────────────────────────────────────────────────────────

const WEBHOOK_TONE: Record<WebhookDto['status'], Tone> = {
  active: 'ok',
  paused: 'neutral',
  disabled: 'danger',
};

export function WebhooksTab() {
  const t = useTranslations('integrationsAdmin');
  const format = useFormat();
  const invalidate = useInvalidate();
  const { showError } = useErrors();
  const [editing, setEditing] = useState<WebhookDto | 'new' | null>(null);
  const [open, setOpen] = useState<WebhookDto | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [removing, setRemoving] = useState<WebhookDto | null>(null);
  const query = useQuery({
    queryKey: ['settings', 'integrations', 'webhooks'],
    queryFn: () => api<{ items: WebhookDto[] }>(`${BASE}/webhooks`),
    select: (d) => d.items,
  });
  const clients = useQuery({
    queryKey: ['settings', 'integrations', 'clients'],
    queryFn: () => api<{ items: IntegrationClientDto[] }>(`${BASE}/clients`),
    select: (d) => d.items.filter((c) => c.status === 'active'),
  });
  const action = useMutation({
    mutationFn: async ({
      w,
      kind,
    }: {
      w: WebhookDto;
      kind: 'ping' | 'rotate' | 'remove' | 'toggle';
    }): Promise<{ secret: string } | void> => {
      if (kind === 'ping') return api(`${BASE}/webhooks/${w.id}/ping`, { method: 'POST' });
      if (kind === 'rotate')
        return api<{ secret: string }>(`${BASE}/webhooks/${w.id}/rotate-secret`, {
          method: 'POST',
        });
      if (kind === 'remove') return api(`${BASE}/webhooks/${w.id}`, { method: 'DELETE' });
      return api(`${BASE}/webhooks/${w.id}`, {
        method: 'PATCH',
        body: { status: w.status === 'active' ? 'paused' : 'active', version: w.version },
      });
    },
    onSuccess: (res, { kind }) => {
      if (kind === 'rotate' && res && typeof res === 'object' && 'secret' in res)
        setSecret((res as { secret: string }).secret);
      else toast({ title: t(`webhooks.done.${kind}`) });
      setRemoving(null);
    },
    onError: showError,
    onSettled: invalidate,
  });
  const columns = useMemo<ColumnDef<WebhookDto>[]>(
    () => [
      {
        accessorKey: 'url',
        header: t('webhooks.url'),
        meta: { label: t('webhooks.url') },
        cell: ({ row: { original: w } }) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-mono text-xs">{w.url}</span>
            {w.description ? (
              <span className="text-ink-3 truncate text-xs">{w.description}</span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'client',
        header: t('webhooks.client'),
        meta: { label: t('webhooks.client') },
        cell: ({ row: { original: w } }) => w.client.name,
      },
      {
        id: 'events',
        header: t('webhooks.events'),
        meta: { label: t('webhooks.events') },
        cell: ({ row: { original: w } }) => (
          <span className="tabular-nums">
            {t('webhooks.eventCount', { count: w.events.length })}
          </span>
        ),
      },
      {
        accessorKey: 'lastDeliveryAt',
        header: t('webhooks.lastDelivery'),
        meta: { label: t('webhooks.lastDelivery') },
        cell: ({ row: { original: w } }) =>
          w.lastDeliveryAt ? format.relative(w.lastDeliveryAt) : '—',
      },
      {
        accessorKey: 'status',
        header: t('status'),
        meta: { label: t('status') },
        cell: ({ row: { original: w } }) => (
          <span className="flex items-center gap-2">
            <Badge tone={WEBHOOK_TONE[w.status]}>{t(`webhooks.statuses.${w.status}`)}</Badge>
            {w.consecutiveFailures > 0 ? (
              <span className="text-danger text-xs tabular-nums">
                {t('webhooks.failures', { count: w.consecutiveFailures })}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: 'actions',
        header: t('actions'),
        enableSorting: false,
        meta: { actions: true },
        cell: ({ row: { original: w } }) => (
          <Menu trigger={<IconButton icon={MoreHorizontal} size="sm" label={t('actions')} />}>
            <MenuItem icon={Pencil} onSelect={() => setEditing(w)}>
              {t('edit')}
            </MenuItem>
            <MenuItem icon={Send} onSelect={() => action.mutate({ w, kind: 'ping' })}>
              {t('webhooks.ping')}
            </MenuItem>
            <MenuItem icon={KeyRound} onSelect={() => action.mutate({ w, kind: 'rotate' })}>
              {t('webhooks.rotate')}
            </MenuItem>
            <MenuItem onSelect={() => action.mutate({ w, kind: 'toggle' })}>
              {w.status === 'active' ? t('webhooks.pause') : t('webhooks.activate')}
            </MenuItem>
            <MenuItem danger onSelect={() => setRemoving(w)}>
              {t('webhooks.remove')}
            </MenuItem>
          </Menu>
        ),
      },
    ],
    [t, format, action],
  );
  return (
    <div className="flex flex-col gap-4">
      <Banner tone="info">
        <strong className="font-medium">{t('webhooks.bannerTitle')}</strong> {t('webhooks.banner')}
      </Banner>
      <div className="flex justify-end">
        <Button
          variant="primary"
          icon={Plus}
          disabled={!clients.data?.length}
          onClick={() => setEditing('new')}
        >
          {t('webhooks.new')}
        </Button>
      </div>
      {query.error ? (
        <LoadError error={query.error} retry={query.refetch} />
      ) : (
        <DataTable
          caption={t('webhooks.title')}
          columns={columns}
          data={query.data ?? []}
          getRowId={(w) => w.id}
          loading={query.isPending}
          onRowClick={setOpen}
          empty={
            <EmptyState
              icon={Webhook}
              title={t('webhooks.empty')}
              description={
                clients.data?.length ? t('webhooks.emptyHint') : t('webhooks.needsClient')
              }
            />
          }
        />
      )}
      {editing ? (
        <WebhookDialog
          key={editing === 'new' ? 'new' : editing.id}
          webhook={editing === 'new' ? null : editing}
          clients={clients.data ?? []}
          onClose={() => setEditing(null)}
          onSecret={setSecret}
        />
      ) : null}
      <Drawer
        open={open !== null}
        onOpenChange={(o) => !o && setOpen(null)}
        width={640}
        title={t('webhooks.deliveries')}
        description={open?.url}
      >
        {open ? <Deliveries webhook={open} /> : null}
      </Drawer>
      <Dialog
        open={secret !== null}
        onOpenChange={(o) => !o && setSecret(null)}
        size="md"
        title={t('webhooks.secretTitle')}
        description={t('webhooks.secretHint')}
        footer={<Button onClick={() => setSecret(null)}>{t('webhooks.secretDone')}</Button>}
      >
        <div className="flex items-center gap-2">
          <Input
            readOnly
            value={secret ?? ''}
            className="font-mono"
            aria-label={t('webhooks.secretTitle')}
          />
          <IconButton
            icon={Copy}
            label={t('copy')}
            onClick={() => secret && copy(secret, t('copied'))}
          />
        </div>
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('webhooks.removeTitle')}
        description={t('webhooks.removeDescription')}
        confirmLabel={t('webhooks.remove')}
        danger
        loading={action.isPending}
        onConfirm={() => removing && action.mutate({ w: removing, kind: 'remove' })}
      />
    </div>
  );
}

function WebhookDialog({
  webhook,
  clients,
  onClose,
  onSecret,
}: {
  webhook: WebhookDto | null;
  clients: IntegrationClientDto[];
  onClose: () => void;
  onSecret: (secret: string) => void;
}) {
  const t = useTranslations('integrationsAdmin');
  const tc = useTranslations();
  const invalidate = useInvalidate();
  const { showError } = useErrors();
  const [clientId, setClientId] = useState(webhook?.client.id ?? clients[0]?.id ?? '');
  const [url, setUrl] = useState(webhook?.url ?? '');
  const [description, setDescription] = useState(webhook?.description ?? '');
  const [events, setEvents] = useState<IntegrationEvent[]>(webhook?.events ?? []);
  const client = clients.find((c) => c.id === clientId);
  const allowed = (e: IntegrationEvent) =>
    !client || client.scopes.includes(INTEGRATION_EVENTS[e].scope);
  const save = useMutation({
    mutationFn: () =>
      webhook
        ? api<WebhookDto>(`${BASE}/webhooks/${webhook.id}`, {
            method: 'PATCH',
            body: {
              url: url.trim(),
              description: description.trim() || null,
              events,
              version: webhook.version,
            },
          })
        : api<WebhookDto & { secret: string }>(`${BASE}/webhooks`, {
            method: 'POST',
            body: { clientId, url: url.trim(), description: description.trim() || null, events },
          }),
    onSuccess: (saved) => {
      if ('secret' in saved && typeof saved.secret === 'string') onSecret(saved.secret);
      else toast({ title: tc('common.saved') });
      onClose();
    },
    onError: showError,
    onSettled: invalidate,
  });
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      size="lg"
      title={webhook ? t('webhooks.edit') : t('webhooks.new')}
      footer={
        <>
          <Button onClick={onClose}>{tc('ui.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!url.trim() || events.length === 0 || !clientId}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {tc('common.save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label={t('webhooks.client')} required>
          <Select
            value={clientId}
            disabled={!!webhook}
            onChange={(e) => setClientId(e.target.value)}
          >
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('webhooks.url')} hint={t('webhooks.urlHint')} required>
          <Input
            value={url}
            type="url"
            maxLength={2000}
            className="font-mono"
            placeholder="https://"
            onChange={(e) => setUrl(e.target.value)}
          />
        </Field>
        <Field label={t('webhooks.description')}>
          <Input
            value={description}
            maxLength={200}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t('webhooks.events')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {EVENTS.map((e) => (
              <label
                key={e}
                className="flex items-start gap-2 text-sm aria-disabled:opacity-50"
                aria-disabled={!allowed(e) || undefined}
              >
                <Checkbox
                  checked={events.includes(e)}
                  disabled={!allowed(e)}
                  onCheckedChange={(v) =>
                    setEvents((prev) =>
                      v === true ? [...new Set([...prev, e])] : prev.filter((x) => x !== e),
                    )
                  }
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-mono text-xs">{e}</span>
                  <span className="text-ink-3 block text-xs">
                    {t(`eventNames.${e.replace('.', '_')}`)}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </Dialog>
  );
}

const DELIVERY_TONE: Record<WebhookDeliveryDto['status'], Tone> = {
  pending: 'warn',
  succeeded: 'ok',
  failed: 'danger',
};

function Deliveries({ webhook }: { webhook: WebhookDto }) {
  const t = useTranslations('integrationsAdmin');
  const format = useFormat();
  const { showError } = useErrors();
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const list = useInfiniteQuery({
    queryKey: ['settings', 'integrations', 'deliveries', webhook.id, status],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams();
      if (status) p.set('status', status);
      if (pageParam) p.set('cursor', pageParam);
      return api<{ items: WebhookDeliveryDto[]; nextCursor: string | null }>(
        `${BASE}/webhooks/${webhook.id}/deliveries?${p}`,
      );
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const redeliver = useMutation({
    mutationFn: (d: WebhookDeliveryDto) =>
      api(`${BASE}/webhooks/${webhook.id}/deliveries/${d.id}/redeliver`, { method: 'POST' }),
    onSuccess: () => {
      toast({ title: t('webhooks.done.redeliver') });
      void list.refetch();
    },
    onError: showError,
  });
  const replay = useMutation({
    mutationFn: () =>
      api<{ queued: number; until: string | null }>(`${BASE}/webhooks/${webhook.id}/replay`, {
        method: 'POST',
        body: { from: new Date(`${from}T00:00:00`).toISOString() },
      }),
    onSuccess: (r) => {
      toast({
        title: t('webhooks.replayed', { count: r.queued }),
        ...(r.until
          ? { description: t('webhooks.replayMore', { until: format.dateTime(r.until) }) }
          : {}),
      });
      void list.refetch();
    },
    onError: showError,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="flex flex-col gap-4">
      <Card title={t('webhooks.replay')} description={t('webhooks.replayHint')}>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={t('webhooks.replayFrom')}>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Button
            icon={RefreshCw}
            disabled={!from || webhook.status !== 'active'}
            loading={replay.isPending}
            onClick={() => replay.mutate()}
          >
            {t('webhooks.replayAction')}
          </Button>
        </div>
      </Card>
      <div className="flex items-center gap-2">
        <Select
          value={status}
          aria-label={t('status')}
          onChange={(e) => setStatus(e.target.value)}
          className="w-48"
        >
          <option value="">{t('webhooks.allDeliveries')}</option>
          {(['pending', 'succeeded', 'failed'] as const).map((s) => (
            <option key={s} value={s}>
              {t(`webhooks.deliveryStatuses.${s}`)}
            </option>
          ))}
        </Select>
      </div>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : list.isPending ? (
        <Skeleton className="h-40" />
      ) : rows.length === 0 ? (
        <EmptyState icon={Activity} title={t('webhooks.noDeliveries')} />
      ) : (
        <ul className="divide-line flex flex-col divide-y text-sm">
          {rows.map((d) => (
            <li key={d.id} className="flex items-start gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate font-mono text-xs">{d.eventType}</span>
                  <Badge tone={DELIVERY_TONE[d.status]}>
                    {t(`webhooks.deliveryStatuses.${d.status}`)}
                  </Badge>
                </span>
                <span className="text-ink-3 block text-xs tabular-nums">
                  {format.dateTime(d.createdAt)} · {t('webhooks.attempts', { count: d.attempts })}
                  {d.responseStatus ? ` · HTTP ${d.responseStatus}` : ''}
                  {d.durationMs !== null ? ` · ${d.durationMs} ms` : ''}
                  {d.error ? ` · ${d.error}` : ''}
                  {d.nextAttemptAt && d.status === 'pending'
                    ? ` · ${t('webhooks.nextAttempt', { at: format.dateTime(d.nextAttemptAt) })}`
                    : ''}
                </span>
              </span>
              {d.status !== 'pending' && webhook.status === 'active' ? (
                <Button size="sm" onClick={() => redeliver.mutate(d)}>
                  {t('webhooks.redeliver')}
                </Button>
              ) : null}
            </li>
          ))}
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

// ── Consola de eventos ─────────────────────────────────────────────────────────

export function EventsTab() {
  const t = useTranslations('integrationsAdmin');
  const format = useFormat();
  const { showError } = useErrors();
  const [draft, setDraft] = useState('');
  const [correlationId, setCorrelationId] = useState('');
  const query = useQuery({
    queryKey: ['settings', 'integrations', 'events', correlationId],
    queryFn: () =>
      api<EventsConsoleDto>(
        `${BASE}/events${correlationId ? `?correlationId=${encodeURIComponent(correlationId)}` : ''}`,
      ),
    refetchInterval: 15_000,
  });
  const retry = useMutation({
    mutationFn: (path: string) => api(`${BASE}/events/${path}/retry`, { method: 'POST' }),
    onSuccess: () => {
      toast({ title: t('events.retried') });
      void query.refetch();
    },
    onError: showError,
  });
  if (query.error) return <LoadError error={query.error} retry={query.refetch} />;
  if (query.isPending) return <Skeleton className="h-80" />;
  const d = query.data;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={t('events.outbox')}
          value={d.outbox.pending}
          hint={
            d.outbox.oldestPendingAt
              ? t('events.oldest', { at: format.relative(d.outbox.oldestPendingAt) })
              : t('events.upToDate')
          }
          tone={d.outbox.pending > 100 ? 'warn' : 'ok'}
        />
        <Stat
          label={t('events.failedJobs')}
          value={d.failedJobs.length}
          tone={d.failedJobs.length ? 'danger' : 'ok'}
        />
        <Stat
          label={t('events.webhooksPending')}
          value={d.webhooks.pending}
          hint={t('events.webhooksFailed', { count: d.webhooks.failed })}
          tone={d.webhooks.failed ? 'warn' : 'ok'}
        />
        <Stat
          label={t('events.webhooksDisabled')}
          value={d.webhooks.disabled}
          tone={d.webhooks.disabled ? 'danger' : 'ok'}
        />
      </div>
      {d.failedJobs.length ? (
        <Card title={t('events.failedJobs')} description={t('events.failedJobsHint')}>
          <ul className="divide-line flex flex-col divide-y text-sm">
            {d.failedJobs.map((j) => (
              <li key={j.jobId} className="flex items-start gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-xs">
                    {j.eventType ?? j.eventId} → {j.consumer}
                  </span>
                  <span className="text-ink-3 block truncate text-xs">
                    {j.failedAt ? format.dateTime(j.failedAt) : '—'} ·{' '}
                    {t('webhooks.attempts', { count: j.attempts })} · {j.error}
                  </span>
                </span>
                <Button
                  size="sm"
                  onClick={() => retry.mutate(`jobs/${encodeURIComponent(j.jobId)}`)}
                >
                  {t('events.retry')}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {d.platformEvents.length ? (
        <Card title={t('events.platform')} description={t('events.platformHint')}>
          <ul className="divide-line flex flex-col divide-y text-sm">
            {d.platformEvents.map((p) => (
              <li key={p.id} className="flex items-start gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-xs">{p.type}</span>
                  <span className="text-ink-3 block truncate text-xs">
                    {format.dateTime(p.receivedAt)} ·{' '}
                    {t('webhooks.attempts', { count: p.attempts })} · {p.error}
                  </span>
                </span>
                <Button
                  size="sm"
                  onClick={() => retry.mutate(`platform/${encodeURIComponent(p.id)}`)}
                >
                  {t('events.retry')}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Card title={t('events.recent')} description={t('events.recentHint')}>
        <form
          className="mb-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setCorrelationId(draft.trim());
          }}
        >
          <Input
            value={draft}
            maxLength={100}
            placeholder={t('events.correlationPlaceholder')}
            aria-label={t('events.correlation')}
            className="font-mono"
            onChange={(e) => setDraft(e.target.value)}
          />
          <Button type="submit" icon={Search}>
            {t('events.search')}
          </Button>
          {correlationId ? (
            <Button
              variant="tertiary"
              onClick={() => {
                setDraft('');
                setCorrelationId('');
              }}
            >
              {t('events.clear')}
            </Button>
          ) : null}
        </form>
        {d.recent.length === 0 ? (
          <p className="text-ink-3 text-sm">{t('events.noRecent')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('events.recent')}</caption>
              <thead className="text-ink-3 text-left text-xs">
                <tr>
                  <th className="py-1 pr-3 font-medium">{t('events.when')}</th>
                  <th className="py-1 pr-3 font-medium">{t('events.type')}</th>
                  <th className="py-1 pr-3 font-medium">{t('events.actor')}</th>
                  <th className="py-1 pr-3 font-medium">{t('events.correlation')}</th>
                  <th className="py-1 font-medium">{t('status')}</th>
                </tr>
              </thead>
              <tbody className="divide-line divide-y">
                {d.recent.map((e) => (
                  <tr key={e.id}>
                    <td className="py-1.5 pr-3 whitespace-nowrap tabular-nums">
                      {format.dateTime(e.occurredAt)}
                    </td>
                    <td className="py-1.5 pr-3 font-mono text-xs">{e.type}</td>
                    <td className="py-1.5 pr-3">
                      {t.has(`events.actors.${e.actorType}`)
                        ? t(`events.actors.${e.actorType}`)
                        : e.actorType}
                    </td>
                    <td className="max-w-48 py-1.5 pr-3">
                      {e.correlationId ? (
                        <button
                          type="button"
                          className="text-accent-ink block truncate font-mono text-xs"
                          title={e.correlationId}
                          onClick={() => {
                            setDraft(e.correlationId!);
                            setCorrelationId(e.correlationId!);
                          }}
                        >
                          {e.correlationId}
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-1.5">
                      <Badge tone={e.dispatched ? 'ok' : 'warn'}>
                        {t(e.dispatched ? 'events.dispatched' : 'events.pending')}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: number;
  hint?: string;
  tone: Tone;
}) {
  return (
    <div className="border-line bg-surface rounded-md border p-3">
      <div className="text-ink-3 text-xs">{label}</div>
      <div
        className={cn(
          'mt-1 text-lg font-semibold tabular-nums',
          tone === 'danger' ? 'text-danger' : tone === 'warn' ? 'text-warn' : 'text-ink',
        )}
      >
        {value}
      </div>
      {hint ? <div className="text-ink-3 mt-1 text-xs">{hint}</div> : null}
    </div>
  );
}

// ── Plan y uso ────────────────────────────────────────────────────────────────

export function PlanTab() {
  const t = useTranslations('integrationsAdmin');
  const format = useFormat();
  const query = useQuery({
    queryKey: ['settings', 'integrations', 'plan'],
    queryFn: () => api<PlanUsageDto>(`${BASE}/plan`),
  });
  if (query.error) return <LoadError error={query.error} retry={query.refetch} />;
  if (query.isPending) return <Skeleton className="h-48" />;
  const d = query.data;
  return (
    <div className="flex flex-col gap-4">
      <Card
        title={
          d.plan
            ? t('plan.name', {
                plan: t.has(`plan.plans.${d.plan}`) ? t(`plan.plans.${d.plan}`) : d.plan,
              })
            : t('plan.none')
        }
        description={
          d.syncedAt ? t('plan.synced', { at: format.dateTime(d.syncedAt) }) : t('plan.notSynced')
        }
      >
        <ul className="flex flex-col gap-4">
          {d.limits.map((l) => {
            const pct = l.limit ? Math.min(100, Math.round((l.used / l.limit) * 100)) : 0;
            const near = l.limit !== null && l.used >= l.limit;
            return (
              <li key={l.key}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="font-medium">{t(`plan.limits.${l.key.replace('.', '_')}`)}</span>
                  <span className="tabular-nums">
                    {l.limit === null
                      ? t('plan.unlimited', { used: l.used })
                      : t('plan.usage', { used: l.used, limit: l.limit })}
                  </span>
                </div>
                {l.limit !== null ? (
                  <div
                    className="bg-muted mt-1.5 h-2 overflow-hidden rounded-full"
                    role="meter"
                    aria-valuemin={0}
                    aria-valuemax={l.limit}
                    aria-valuenow={l.used}
                    aria-label={t(`plan.limits.${l.key.replace('.', '_')}`)}
                  >
                    <div
                      className={
                        near ? 'bg-warn h-full rounded-full' : 'bg-accent h-full rounded-full'
                      }
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                ) : null}
                {near ? <p className="text-warn mt-1 text-xs">{t('plan.reached')}</p> : null}
              </li>
            );
          })}
        </ul>
        <p className="text-ink-3 mt-4 text-xs">{t('plan.hint')}</p>
      </Card>
    </div>
  );
}
