import {
	type OrderProcessingRepository,
	type OrderProcessingResult,
	type OrderProcessingTransaction,
} from '../ports/order-processing.port.js';
import {type NotificationPort} from '../ports/notification.port.js';
import {OrderNotFoundError} from '../errors/order-not-found.error.js';
import {type Product} from '@/domain/entities/product.js';
import {type NotificationIntent} from '@/domain/types/notification-intent.js';
import {type ProductRulesService} from '@/domain/services/product-rules.service.js';

export class ProcessOrderUseCase {
	public constructor(
		private readonly orderRepository: OrderProcessingRepository,
		private readonly productRules: ProductRulesService,
		private readonly notificationPort: NotificationPort,
		private readonly now: () => Date = () => new Date(),
	) {}

	public execute(orderId: number): OrderProcessingResult {
		const result = this.orderRepository.runInTransaction(transaction => {
			const order = transaction.findOrder(orderId);
			if (!order) {
				throw new OrderNotFoundError(orderId);
			}

			if (!transaction.claimOrder(orderId, this.now())) {
				return {
					status: 'alreadyProcessed',
					orderId,
					notificationIntents: [] as NotificationIntent[],
				} as const;
			}

			const notificationIntents: NotificationIntent[] = [];
			for (const product of order.products) {
				notificationIntents.push(...this.processProduct(transaction, product));
			}

			return {status: 'processed', orderId, notificationIntents} as const;
		});

		this.notificationPort.dispatch(result.notificationIntents);
		return result;
	}

	private processProduct(
		transaction: OrderProcessingTransaction,
		product: Product,
	): NotificationIntent[] {
		let decision = this.productRules.process(product, this.now());

		if (decision.stockAction === 'decrement') {
			const decremented = transaction.decrementStock(product.id);
			if (decremented) {
				return [];
			}

			decision = this.productRules.afterDecrementFailure(product, this.now());
		}

		if (decision.stockAction === 'setUnavailable') {
			transaction.setUnavailable(product.id);
		} else if (decision.stockAction === 'setLeadTime' && decision.leadTime !== undefined) {
			transaction.setLeadTime(product.id, decision.leadTime);
		}

		return decision.notification ? [decision.notification] : [];
	}
}
