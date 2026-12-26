import {type NotificationPort} from '@/application/ports/notification.port.js';
import {type NotificationIntent} from '@/domain/types/notification-intent.js';
import {type INotificationService} from '@/services/notifications.port.js';

export class NotificationAdapter implements NotificationPort {
	public constructor(private readonly notifications: INotificationService) {}

	public dispatch(intents: NotificationIntent[]): void {
		for (const intent of intents) {
			if (intent.type === 'delay') {
				this.notifications.sendDelayNotification(intent.leadTime, intent.productName);
			} else if (intent.type === 'outOfStock') {
				this.notifications.sendOutOfStockNotification(intent.productName);
			} else {
				this.notifications.sendExpirationNotification(intent.productName, intent.expiryDate);
			}
		}
	}
}
