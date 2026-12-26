import {type NotificationIntent} from '@/domain/types/notification-intent.js';

export type NotificationPort = {
	dispatch(intents: NotificationIntent[]): void;
};
