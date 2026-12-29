import { Injectable, Logger } from '@nestjs/common';
import { metrics } from '../observability/metrics';

/**
 * Captura de errores no esperados. La implementación por defecto los registra en el log
 * estructurado; un proveedor externo (p. ej. Sentry) se conecta acá cuando se decida (D31).
 */
export abstract class ErrorReporter {
  abstract report(error: unknown, context?: Record<string, unknown>): void;
}

@Injectable()
export class LogErrorReporter extends ErrorReporter {
  private readonly logger = new Logger('ErrorReporter');

  report(error: unknown, context?: Record<string, unknown>): void {
    metrics.inc('commerce_errors_total');
    this.logger.error(
      { err: error, ...context },
      error instanceof Error ? error.message : 'Unknown error',
    );
  }
}
