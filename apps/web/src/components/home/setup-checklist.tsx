import type { SetupProgress } from '@commerce/contracts';
import { Badge, Card } from '@commerce/ui';
import { ChevronRight, Circle, CircleCheck } from 'lucide-react';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

/** Primeros pasos (01 §6): se calculan con los datos reales y nunca bloquean nada. */
export async function SetupChecklist({ progress }: { progress: SetupProgress }) {
  const t = await getTranslations('home.setup');
  const required = progress.steps.filter((s) => s.required);
  const done = required.filter((s) => s.done).length;
  const pct = Math.round((done / Math.max(required.length, 1)) * 100);
  return (
    <Card title={t('title')} description={t('description', { done, total: required.length })}>
      <div className="px-4 pt-3">
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={required.length}
          aria-valuenow={done}
          aria-label={t('progressLabel')}
          className="bg-muted h-1.5 overflow-hidden rounded-full"
        >
          <div className="bg-accent h-full rounded-full" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <ol className="px-2 py-2">
        {progress.steps.map((s) => {
          const Icon = s.done ? CircleCheck : Circle;
          return (
            <li key={s.id}>
              <Link
                href={s.href}
                className="hover:bg-muted flex min-h-12 items-center gap-3 rounded-sm px-2 py-2"
              >
                <Icon
                  size={18}
                  strokeWidth={1.5}
                  aria-hidden
                  className={s.done ? 'text-accent shrink-0' : 'text-ink-3 shrink-0'}
                />
                <span className="min-w-0 flex-1">
                  <span
                    className={s.done ? 'text-ink-2 block text-sm' : 'block text-sm font-medium'}
                  >
                    {t(`steps.${s.id}.title`)}
                    <span className="sr-only">{s.done ? t('doneLabel') : t('pendingLabel')}</span>
                  </span>
                  {s.done ? null : (
                    <span className="text-ink-3 block text-xs">{t(`steps.${s.id}.body`)}</span>
                  )}
                </span>
                {s.required ? null : <Badge>{t('optional')}</Badge>}
                <ChevronRight size={16} strokeWidth={1.5} aria-hidden className="text-ink-3" />
              </Link>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
