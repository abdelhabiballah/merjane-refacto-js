import {
	describe, it, expect, vi,
} from 'vitest';
import {ProcessOrderUseCase} from './process-order.use-case.js';
import {ProductRulesService} from '@/domain/services/product-rules.service.js';
import {OrderNotFoundError} from '@/application/errors/order-not-found.error.js';
import {type OrderProcessingRepository, type OrderProcessingTransaction} from '@/application/ports/order-processing.port.js';
import {type NotificationPort} from '@/application/ports/notification.port.js';
import {type Product} from '@/domain/entities/product.js';

describe('ProcessOrderUseCase', () => {
	it('processes products and dispatches notification intents after the transaction', () => {
		const setLeadTime = vi.fn();
		const product: Product = {
			id: 10,
			leadTime: 5,
			available: 0,
			type: 'NORMAL',
			name: 'No Stock',
			expiryDate: undefined,
			seasonStartDate: undefined,
			seasonEndDate: undefined,
		};
		const transaction: OrderProcessingTransaction = {
			findOrder: vi.fn<(orderId: number) => {id: number; products: Product[]} | undefined>(
				orderId => ({id: orderId, products: [product]}),
			),
			claimOrder: vi.fn<(orderId: number, processedAt: Date) => boolean>(() => true),
			decrementStock: vi.fn<(productId: number) => boolean>(() => false),
			setLeadTime,
			setUnavailable: vi.fn<(productId: number) => void>(),
		};
		const dispatch = vi.fn();
		const repository: OrderProcessingRepository = {
			runInTransaction: work => work(transaction),
		};
		const notificationPort: NotificationPort = {dispatch};

		const useCase = new ProcessOrderUseCase(
			repository,
			new ProductRulesService(),
			notificationPort,
		);
		const result = useCase.execute(1);

		expect(result.status).toBe('processed');
		expect(setLeadTime).toHaveBeenCalledWith(10, 5);
		expect(dispatch).toHaveBeenCalledWith([{
			type: 'delay',
			leadTime: 5,
			productName: 'No Stock',
		}]);
	});

	it('returns alreadyProcessed without processing products', () => {
		const decrementStock = vi.fn<(productId: number) => boolean>(() => true);
		const dispatch = vi.fn();
		const transaction: OrderProcessingTransaction = {
			findOrder: vi.fn<(orderId: number) => {id: number; products: Product[]} | undefined>(() => ({id: 2, products: []})),
			claimOrder: vi.fn<(orderId: number, processedAt: Date) => boolean>(() => false),
			decrementStock,
			setLeadTime: vi.fn<(productId: number, leadTime: number) => void>(),
			setUnavailable: vi.fn<(productId: number) => void>(),
		};
		const repository: OrderProcessingRepository = {
			runInTransaction: work => work(transaction),
		};
		const notificationPort: NotificationPort = {dispatch};

		const useCase = new ProcessOrderUseCase(
			repository,
			new ProductRulesService(),
			notificationPort,
		);
		const result = useCase.execute(2);

		expect(result.status).toBe('alreadyProcessed');
		expect(decrementStock).not.toHaveBeenCalled();
		expect(dispatch).toHaveBeenCalledWith([]);
	});

	it('throws OrderNotFoundError when the order is missing', () => {
		const claimOrder = vi.fn<(orderId: number, processedAt: Date) => boolean>(() => true);
		const dispatch = vi.fn();
		const transaction: OrderProcessingTransaction = {
			findOrder: vi.fn<(orderId: number) => {id: number; products: Product[]} | undefined>(() => undefined),
			claimOrder,
			decrementStock: vi.fn<(productId: number) => boolean>(() => true),
			setLeadTime: vi.fn<(productId: number, leadTime: number) => void>(),
			setUnavailable: vi.fn<(productId: number) => void>(),
		};
		const repository: OrderProcessingRepository = {
			runInTransaction: work => work(transaction),
		};
		const notificationPort: NotificationPort = {dispatch};

		const useCase = new ProcessOrderUseCase(
			repository,
			new ProductRulesService(),
			notificationPort,
		);

		expect(() => useCase.execute(404)).toThrow(OrderNotFoundError);
		expect(claimOrder).not.toHaveBeenCalled();
		expect(dispatch).not.toHaveBeenCalled();
	});
});
