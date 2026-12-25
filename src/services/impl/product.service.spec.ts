import {
	describe, it, expect, beforeEach,
	afterEach,
} from 'vitest';
import {mockDeep, type DeepMockProxy} from 'vitest-mock-extended';
import {type INotificationService} from '../notifications.port.js';
import {createDatabaseMock, cleanUp} from '../../utils/test-utils/database-tools.ts.js';
import {ProductService} from './product.service.js';
import {products, type Product} from '@/db/schema.js';
import {type Database} from '@/db/type.js';

describe('ProductService Tests', () => {
	let notificationServiceMock: DeepMockProxy<INotificationService>;
	let productService: ProductService;
	let databaseMock: Database;
	let databaseName: string;
	let closeDatabase: () => void;

	beforeEach(async () => {
		({databaseMock, databaseName, close: closeDatabase} = await createDatabaseMock());
		notificationServiceMock = mockDeep<INotificationService>();
		productService = new ProductService({
			ns: notificationServiceMock,
			db: databaseMock,
		});
	});

	afterEach(async () => {
		closeDatabase();
		await cleanUp(databaseName);
	});

	it('should handle delay notification correctly', async () => {
		// GIVEN
		const product: Product = {
			id: 1,
			leadTime: 15,
			available: 0,
			type: 'NORMAL',
			name: 'RJ45 Cable',
			expiryDate: null,
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(product);

		// WHEN
		await productService.notifyDelay(product.leadTime, product);

		// THEN
		expect(product.available).toBe(0);
		expect(product.leadTime).toBe(15);
		expect(notificationServiceMock.sendDelayNotification).toHaveBeenCalledWith(product.leadTime, product.name);
		const result = await databaseMock.query.products.findFirst({
			where: (product, {eq}) => eq(product.id, product.id),
		});
		expect(result).toEqual(product);
	});

	it('should decrement normal stock and preserve zero-stock behavior', async () => {
		const stockedProduct: Product = {
			id: 1,
			leadTime: 15,
			available: 2,
			type: 'NORMAL',
			name: 'Stocked Cable',
			expiryDate: null,
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(stockedProduct);

		productService.processProduct(stockedProduct);

		expect(stockedProduct.available).toBe(1);

		const emptyProduct: Product = {
			id: 2,
			leadTime: 0,
			available: 0,
			type: 'NORMAL',
			name: 'Empty Cable',
			expiryDate: null,
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(emptyProduct);

		productService.processProduct(emptyProduct);

		expect(emptyProduct.available).toBe(0);
		expect(notificationServiceMock.sendDelayNotification).not.toHaveBeenCalled();
	});

	it('should notify at the replenishment boundary for a seasonal product', async () => {
		const now = new Date('2026-01-10T12:00:00.000Z');
		productService = new ProductService({
			ns: notificationServiceMock,
			db: databaseMock,
		}, () => now);
		const product: Product = {
			id: 3,
			leadTime: 2,
			available: 0,
			type: 'SEASONAL',
			name: 'Seasonal Fruit',
			expiryDate: null,
			seasonStartDate: new Date('2026-01-01T12:00:00.000Z'),
			seasonEndDate: new Date('2026-01-12T12:00:00.000Z'),
		};
		await databaseMock.insert(products).values(product);

		const intents = productService.processProduct(product);
		productService.dispatchNotificationIntents(intents);

		expect(notificationServiceMock.sendDelayNotification).toHaveBeenCalledWith(2, product.name);
		expect(notificationServiceMock.sendOutOfStockNotification).not.toHaveBeenCalled();
	});

	it('should mark expired and expired-today stock unavailable', async () => {
		const now = new Date('2026-01-10T12:00:00.000Z');
		productService = new ProductService({
			ns: notificationServiceMock,
			db: databaseMock,
		}, () => now);
		const product: Product = {
			id: 4,
			leadTime: 5,
			available: 3,
			type: 'EXPIRABLE',
			name: 'Expired Product',
			expiryDate: now,
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(product);

		const intents = productService.processProduct(product);
		productService.dispatchNotificationIntents(intents);

		expect(product.available).toBe(0);
		expect(notificationServiceMock.sendExpirationNotification).toHaveBeenCalledWith(product.name, now);
	});

	it('should decrement normal stock only once when stock reaches zero', async () => {
		const product: Product = {
			id: 5,
			leadTime: 15,
			available: 1,
			type: 'NORMAL',
			name: 'One Unit Cable',
			expiryDate: null,
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(product);

		productService.processProduct(product);
		const secondIntents = productService.processProduct(product);
		productService.dispatchNotificationIntents(secondIntents);

		expect(product.available).toBe(0);
		expect(notificationServiceMock.sendDelayNotification).toHaveBeenCalledWith(15, product.name);
		const stored = await databaseMock.query.products.findFirst({
			where: (row, {eq}) => eq(row.id, product.id),
		});
		expect(stored?.available).toBe(0);
	});

	it('should decrement seasonal stock while strictly inside the season', async () => {
		const now = new Date('2026-06-15T12:00:00.000Z');
		productService = new ProductService({
			ns: notificationServiceMock,
			db: databaseMock,
		}, () => now);
		const product: Product = {
			id: 6,
			leadTime: 5,
			available: 2,
			type: 'SEASONAL',
			name: 'In Season Fruit',
			expiryDate: null,
			seasonStartDate: new Date('2026-06-01T12:00:00.000Z'),
			seasonEndDate: new Date('2026-07-01T12:00:00.000Z'),
		};
		await databaseMock.insert(products).values(product);

		productService.processProduct(product);

		expect(product.available).toBe(1);
	});

	it('should mark seasonal stock unavailable after replenishment occurs after the season', async () => {
		const now = new Date('2026-07-02T12:00:00.000Z');
		productService = new ProductService({
			ns: notificationServiceMock,
			db: databaseMock,
		}, () => now);
		const product: Product = {
			id: 7,
			leadTime: 30,
			available: 4,
			type: 'SEASONAL',
			name: 'Late Fruit',
			expiryDate: null,
			seasonStartDate: new Date('2026-06-01T12:00:00.000Z'),
			seasonEndDate: new Date('2026-07-01T12:00:00.000Z'),
		};
		await databaseMock.insert(products).values(product);

		const intents = productService.processProduct(product);
		productService.dispatchNotificationIntents(intents);

		expect(product.available).toBe(0);
		expect(notificationServiceMock.sendOutOfStockNotification).toHaveBeenCalledWith(product.name);
	});

	it('should keep expirables valid before expiration and unavailable after expiration', async () => {
		const now = new Date('2026-01-10T12:00:00.000Z');
		productService = new ProductService({
			ns: notificationServiceMock,
			db: databaseMock,
		}, () => now);
		const validProduct: Product = {
			id: 8,
			leadTime: 5,
			available: 2,
			type: 'EXPIRABLE',
			name: 'Valid Milk',
			expiryDate: new Date('2026-01-11T12:00:00.000Z'),
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(validProduct);
		productService.processProduct(validProduct);
		expect(validProduct.available).toBe(1);

		const expiredProduct: Product = {
			id: 9,
			leadTime: 5,
			available: 2,
			type: 'EXPIRABLE',
			name: 'Already Expired Milk',
			expiryDate: new Date('2026-01-09T12:00:00.000Z'),
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(expiredProduct);
		const intents = productService.processProduct(expiredProduct);
		productService.dispatchNotificationIntents(intents);
		expect(expiredProduct.available).toBe(0);
		expect(notificationServiceMock.sendExpirationNotification).toHaveBeenCalledWith(expiredProduct.name, expiredProduct.expiryDate);
	});

	it('should propagate notification failures without corrupting database stock', async () => {
		const now = new Date('2026-07-02T12:00:00.000Z');
		notificationServiceMock.sendOutOfStockNotification.mockImplementation(() => {
			throw new Error('notification unavailable');
		});
		productService = new ProductService({
			ns: notificationServiceMock,
			db: databaseMock,
		}, () => now);
		const product: Product = {
			id: 10,
			leadTime: 30,
			available: 4,
			type: 'SEASONAL',
			name: 'Notification Failure Fruit',
			expiryDate: null,
			seasonStartDate: new Date('2026-06-01T12:00:00.000Z'),
			seasonEndDate: new Date('2026-07-01T12:00:00.000Z'),
		};
		await databaseMock.insert(products).values(product);

		const intents = productService.processProduct(product);
		expect(() => {
			productService.dispatchNotificationIntents(intents);
		}).toThrow('notification unavailable');

		const stored = await databaseMock.query.products.findFirst({
			where: (row, {eq}) => eq(row.id, product.id),
		});
		expect(stored?.available).toBe(0);
	});

	it('should roll back earlier stock updates when processing a later product fails', async () => {
		const first: Product = {
			id: 11,
			leadTime: 5,
			available: 3,
			type: 'NORMAL',
			name: 'First Product',
			expiryDate: null,
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(first);

		expect(() => databaseMock.transaction(tx => {
			productService.processProduct(first, tx);
			throw new Error('second product failed');
		})).toThrow('second product failed');

		const stored = await databaseMock.query.products.findFirst({
			where: (row, {eq}) => eq(row.id, first.id),
		});
		expect(stored?.available).toBe(3);
	});

	it('should decrement stock with separate stale product instances', async () => {
		const storedProduct: Product = {
			id: 12,
			leadTime: 5,
			available: 2,
			type: 'NORMAL',
			name: 'Concurrent Product',
			expiryDate: null,
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(storedProduct);

		const firstInstance = {...storedProduct};
		const secondInstance = {...storedProduct};
		productService.processProduct(firstInstance);
		productService.processProduct(secondInstance);

		const stored = await databaseMock.query.products.findFirst({
			where: (row, {eq}) => eq(row.id, storedProduct.id),
		});
		expect(stored?.available).toBe(0);
	});

	it('should preserve exact seasonal start and end boundaries', async () => {
		const start = new Date('2026-06-01T12:00:00.000Z');
		const end = new Date('2026-07-01T12:00:00.000Z');

		productService = new ProductService({
			ns: notificationServiceMock,
			db: databaseMock,
		}, () => start);
		const atStart: Product = {
			id: 13,
			leadTime: 5,
			available: 2,
			type: 'SEASONAL',
			name: 'At Season Start',
			expiryDate: null,
			seasonStartDate: start,
			seasonEndDate: end,
		};
		await databaseMock.insert(products).values(atStart);

		const startIntents = productService.processProduct(atStart);
		productService.dispatchNotificationIntents(startIntents);
		const storedAtStart = await databaseMock.query.products.findFirst({
			where: (row, {eq}) => eq(row.id, atStart.id),
		});
		expect(storedAtStart?.available).toBe(2);

		productService = new ProductService({
			ns: notificationServiceMock,
			db: databaseMock,
		}, () => end);
		const atEnd: Product = {
			id: 14,
			leadTime: 5,
			available: 2,
			type: 'SEASONAL',
			name: 'At Season End',
			expiryDate: null,
			seasonStartDate: start,
			seasonEndDate: end,
		};
		await databaseMock.insert(products).values(atEnd);

		const endIntents = productService.processProduct(atEnd);
		productService.dispatchNotificationIntents(endIntents);
		const storedAtEnd = await databaseMock.query.products.findFirst({
			where: (row, {eq}) => eq(row.id, atEnd.id),
		});
		expect(storedAtEnd?.available).toBe(0);
	});

	it('should use replenishment exactly at the season end as available', async () => {
		const now = new Date('2026-06-30T12:00:00.000Z');
		const end = new Date('2026-07-01T12:00:00.000Z');
		productService = new ProductService({
			ns: notificationServiceMock,
			db: databaseMock,
		}, () => now);
		const product: Product = {
			id: 15,
			leadTime: 1,
			available: 0,
			type: 'SEASONAL',
			name: 'Exact Replenishment Boundary',
			expiryDate: null,
			seasonStartDate: new Date('2026-06-01T12:00:00.000Z'),
			seasonEndDate: end,
		};
		await databaseMock.insert(products).values(product);

		const intents = productService.processProduct(product);
		productService.dispatchNotificationIntents(intents);

		expect(notificationServiceMock.sendDelayNotification).toHaveBeenCalledWith(1, product.name);
		expect(notificationServiceMock.sendOutOfStockNotification).not.toHaveBeenCalled();
	});

	it('should keep negative stock unchanged and notify for insufficient normal stock', async () => {
		const product: Product = {
			id: 16,
			leadTime: 4,
			available: -2,
			type: 'NORMAL',
			name: 'Negative Stock',
			expiryDate: null,
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(product);

		const intents = productService.processProduct(product);
		productService.dispatchNotificationIntents(intents);

		const stored = await databaseMock.query.products.findFirst({
			where: (row, {eq}) => eq(row.id, product.id),
		});
		expect(stored?.available).toBe(-2);
		expect(notificationServiceMock.sendDelayNotification).toHaveBeenCalledWith(4, product.name);
	});

	it('should set missing expiration data unavailable without inventing an expiry date', async () => {
		const product: Product = {
			id: 17,
			leadTime: 4,
			available: 3,
			type: 'EXPIRABLE',
			name: 'Missing Expiry',
			expiryDate: null,
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(product);

		const intents = productService.processProduct(product);
		productService.dispatchNotificationIntents(intents);

		const stored = await databaseMock.query.products.findFirst({
			where: (row, {eq}) => eq(row.id, product.id),
		});
		expect(stored?.available).toBe(0);
		expect(notificationServiceMock.sendExpirationNotification).not.toHaveBeenCalled();
	});

	it('should propagate expirable notification failures after processing', async () => {
		const now = new Date('2026-01-10T12:00:00.000Z');
		notificationServiceMock.sendExpirationNotification.mockImplementation(() => {
			throw new Error('expiration notification unavailable');
		});
		productService = new ProductService({
			ns: notificationServiceMock,
			db: databaseMock,
		}, () => now);
		const product: Product = {
			id: 18,
			leadTime: 4,
			available: 0,
			type: 'EXPIRABLE',
			name: 'Expirable Notification Failure',
			expiryDate: new Date('2026-02-10T12:00:00.000Z'),
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(product);

		const intents = productService.processProduct(product);
		expect(() => {
			productService.dispatchNotificationIntents(intents);
		}).toThrow('expiration notification unavailable');

		const stored = await databaseMock.query.products.findFirst({
			where: (row, {eq}) => eq(row.id, product.id),
		});
		expect(stored?.available).toBe(0);
	});

	it('should propagate normal notification failures after delay persistence', async () => {
		notificationServiceMock.sendDelayNotification.mockImplementation(() => {
			throw new Error('delay notification unavailable');
		});
		const product: Product = {
			id: 19,
			leadTime: 7,
			available: 0,
			type: 'NORMAL',
			name: 'Normal Notification Failure',
			expiryDate: null,
			seasonStartDate: null,
			seasonEndDate: null,
		};
		await databaseMock.insert(products).values(product);

		const intents = productService.processProduct(product);
		expect(() => {
			productService.dispatchNotificationIntents(intents);
		}).toThrow('delay notification unavailable');

		const stored = await databaseMock.query.products.findFirst({
			where: (row, {eq}) => eq(row.id, product.id),
		});
		expect(stored?.leadTime).toBe(7);
	});
});

