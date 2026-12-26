import {type Product} from '@/domain/entities/product.js';
import {type NotificationIntent} from '@/domain/types/notification-intent.js';

export type OrderProcessingResult =
	| {status: 'processed'; orderId: number; notificationIntents: NotificationIntent[]}
	| {status: 'alreadyProcessed'; orderId: number; notificationIntents: NotificationIntent[]};

export type OrderProcessingTransaction = {
	findOrder(orderId: number): {id: number; products: Product[]} | undefined;
	claimOrder(orderId: number, processedAt: Date): boolean;
	decrementStock(productId: number): boolean;
	setLeadTime(productId: number, leadTime: number): void;
	setUnavailable(productId: number): void;
};

export type OrderProcessingRepository = {
	runInTransaction<T>(work: (transaction: OrderProcessingTransaction) => T): T;
};
