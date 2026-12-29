import { Injectable } from '@nestjs/common';

type Listener = (organizationId: string, clientId: string) => void;

/**
 * Aviso en el proceso de que cambió un cliente de integración (revocado, reactivado, editado).
 * Lo publica el módulo de integraciones y lo escucha la autenticación de clientes (platform) para
 * invalidar su caché, sin que un módulo de dominio dependa de platform. Los demás procesos se
 * enteran al vencer su caché (30 s).
 */
@Injectable()
export class IntegrationClientChanges {
  private readonly listeners: Listener[] = [];

  onChange(listener: Listener): void {
    this.listeners.push(listener);
  }

  changed(organizationId: string, clientId: string): void {
    for (const l of this.listeners) l(organizationId, clientId);
  }
}
