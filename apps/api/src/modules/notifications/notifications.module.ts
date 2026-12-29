import { Global, Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { NotificationConsumers } from './notification-consumers';
import { NotificationsController } from './notifications.controller';
import { Notifier } from './notifier';

/** Notificaciones internas (03 §12). Global: cualquier módulo puede avisar con `Notifier`. */
@Global()
@Module({
  imports: [AccessModule],
  controllers: [NotificationsController],
  providers: [Notifier, NotificationConsumers],
  exports: [Notifier],
})
export class NotificationsModule {}
