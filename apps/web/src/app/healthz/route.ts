import { NextResponse } from 'next/server';
import { redis } from '@/lib/redis';

export const dynamic = 'force-dynamic';

/**
 * Salud del BFF para el orquestador: responde si el proceso atiende y Redis (sesiones) está
 * disponible. No consulta la API: una API caída no debe reiniciar la web.
 */
export async function GET() {
  try {
    await redis().ping();
    return NextResponse.json({ status: 'ok' }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return NextResponse.json({ status: 'down', checks: { redis: 'down' } }, { status: 503 });
  }
}
