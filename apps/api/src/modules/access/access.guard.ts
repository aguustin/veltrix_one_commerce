import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@commerce/contracts';
import { ACCESS_RULE, type AccessRule } from '../../core/auth/access.decorators';
import { IS_PUBLIC } from '../../core/auth/public.decorator';
import { requestContext } from '../../core/context/request-context';
import { AppError } from '../../core/errors/app-error';
import { AccessService } from './access.service';

/** Autorización de rutas, después de AuthGuard. Deniega toda ruta que no declare su regla. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const rule = this.reflector.getAllAndOverride<AccessRule | undefined>(ACCESS_RULE, targets);
    if (!rule) throw new AppError(ErrorCode.forbidden, 'La ruta no declara su regla de acceso');
    // Los clientes de integración sólo usan la API de integración, y las personas, la de siempre.
    const client = requestContext.require().integrationClient;
    const integration = typeof rule === 'object' && 'integration' in rule;
    if (integration !== Boolean(client)) {
      throw new AppError(
        client ? ErrorCode.forbidden : ErrorCode.integrationClientRequired,
        'La ruta no corresponde a este tipo de credencial',
      );
    }
    if (integration) {
      const scope = (rule as { integration: string }).integration;
      if (!client!.scopes.includes(scope)) throw new AppError(ErrorCode.scopeRequired, scope);
    }
    const ctx = await this.access.prepare();
    if (integration) return true;
    if (rule === 'any-member') return true;
    if (!('anyOf' in rule)) return true;
    const granted = this.access.granted(ctx);
    // Sin ninguno, `assert` lanza el error que corresponde (sin rol, plan o permiso).
    if (!rule.anyOf.some((key) => granted[key])) this.access.assert(ctx, rule.anyOf[0]!);
    return true;
  }
}
