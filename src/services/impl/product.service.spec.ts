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

		await productService.processProduct(stockedProduct);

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

		await productService.processProduct(emptyProduct);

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

		await productService.processProduct(product);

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

		await productService.processProduct(product);

		expect(product.available).toBe(0);
		expect(notificationServiceMock.sendExpirationNotification).toHaveBeenCalledWith(product.name, now);
	});
});

