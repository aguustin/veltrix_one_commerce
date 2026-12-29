'use client';

import {
  FILE_MIME_TYPES,
  MAX_FILE_BYTES,
  type FileDto,
  type FileOwnerType,
  type FileUpload,
} from '@commerce/contracts';
import { Badge, Dropzone, IconButton, Skeleton, toast, type Tone } from '@commerce/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { LoadError } from '@/components/load-error';
import { api } from '@/lib/client-api';
import { useErrors } from '@/lib/use-errors';
import { useFormat } from '@/lib/use-format';

const TONE: Record<FileDto['status'], Tone> = {
  pending: 'neutral',
  uploaded: 'warn',
  clean: 'ok',
  infected: 'danger',
};
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.csv,.xlsx,.xml';

/**
 * Adjuntos de un registro (03 §11). La subida va directo al almacenamiento con una URL firmada de
 * pocos minutos; el archivo se puede descargar recién cuando el antivirus lo da por limpio.
 */
export function Attachments({
  ownerType,
  ownerId,
  canUpload = true,
}: {
  ownerType: FileOwnerType;
  ownerId: string;
  canUpload?: boolean;
}) {
  const t = useTranslations('files');
  const format = useFormat();
  const { showError } = useErrors();
  const qc = useQueryClient();
  const key = ['files', ownerType, ownerId];
  const [uploading, setUploading] = useState(0);
  const list = useQuery({
    queryKey: key,
    queryFn: () => api<{ items: FileDto[] }>(`files?ownerType=${ownerType}&ownerId=${ownerId}`),
    select: (d) => d.items,
    // Mientras haya archivos en análisis, se consulta de nuevo.
    refetchInterval: (q) =>
      q.state.data?.items.some((f) => f.status === 'uploaded') ? 3_000 : false,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: key });

  const upload = async (file: File) => {
    if (!(FILE_MIME_TYPES as readonly string[]).includes(file.type)) {
      toast({ title: t('typeNotAllowed', { name: file.name }), tone: 'error' });
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      toast({ title: t('tooBig', { name: file.name }), tone: 'error' });
      return;
    }
    setUploading((n) => n + 1);
    try {
      const created = await api<FileUpload>('files', {
        method: 'POST',
        body: {
          ownerType,
          ownerId,
          // eslint-disable-next-line no-control-regex -- caracteres de control prohibidos en nombres
          filename: file.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 255),
          mimeType: file.type,
          sizeBytes: file.size,
        },
      });
      const res = await fetch(created.upload.url, {
        method: 'PUT',
        headers: created.upload.headers,
        body: file,
      });
      if (!res.ok) throw new Error(`upload_${res.status}`);
      await api<FileDto>(`files/${created.file.id}/complete`, { method: 'POST' });
      toast({ title: t('uploaded', { name: file.name }) });
    } catch (error) {
      showError(error);
    } finally {
      setUploading((n) => n - 1);
      refresh();
    }
  };

  const download = useMutation({
    mutationFn: (f: FileDto) => api<{ url: string }>(`files/${f.id}/download`),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: showError,
  });
  const remove = useMutation({
    mutationFn: (f: FileDto) => api(`files/${f.id}`, { method: 'DELETE' }),
    onSuccess: () => toast({ title: t('removed') }),
    onError: showError,
    onSettled: refresh,
  });

  const items = list.data ?? [];
  return (
    <section className="flex flex-col gap-2" aria-label={t('title')}>
      <h3 className="text-sm font-medium">{t('title')}</h3>
      {list.error ? (
        <LoadError error={list.error} retry={list.refetch} />
      ) : list.isPending ? (
        <Skeleton className="h-12" />
      ) : items.length ? (
        <ul className="divide-line border-line flex flex-col divide-y rounded-md border">
          {items.map((f) => (
            <li key={f.id} className="flex items-center gap-2 px-2 py-1.5 text-sm">
              <FileText size={16} strokeWidth={1.5} aria-hidden className="text-ink-3 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{f.filename}</span>
                <span className="text-ink-3 block text-xs">
                  {[
                    `${format.number(Math.ceil(f.sizeBytes / 1024))} KB`,
                    format.relative(f.createdAt),
                    f.uploadedBy?.name,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              {f.status !== 'clean' ? (
                <Badge tone={TONE[f.status]}>{t(`status.${f.status}`)}</Badge>
              ) : null}
              {f.can.download ? (
                <IconButton
                  icon={Download}
                  size="sm"
                  label={t('download', { name: f.filename })}
                  onClick={() => download.mutate(f)}
                />
              ) : null}
              {f.can.delete ? (
                <IconButton
                  icon={Trash2}
                  size="sm"
                  label={t('remove', { name: f.filename })}
                  onClick={() => remove.mutate(f)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-3 text-sm">{t('empty')}</p>
      )}
      {canUpload ? (
        <Dropzone
          label={uploading ? t('uploading') : t('drop')}
          hint={t('hint')}
          accept={ACCEPT}
          disabled={uploading > 0}
          onFiles={(files) => {
            for (const f of files.slice(0, 5)) void upload(f);
          }}
        />
      ) : null}
    </section>
  );
}
