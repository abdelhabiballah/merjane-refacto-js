import {
	describe, it, expect, beforeEach,
	afterEach, vi,
} from 'vitest';
import {type FastifyInstance} from 'fastify';
import supertest from 'supertest';
import {eq, sql} from 'drizzle-orm';
import {asValue} from 'awilix';
import {type INotificationService} from '@/services/notifications.port.js';
import {
	type ProductInsert,
	products,
	orders,
	ordersToProducts,
} from '@/db/schema.js';
import {type Database} from '@/db/type.js';
import {buildFastify} from '@/fastify.js';

describe('OrderController Integration Tests', () => {
	let fastify: FastifyInstance;
	let database: Database;
	let notificationServiceMock: INotificationService;
	let sendDelayNotification: ReturnType<typeof vi.fn<(leadTime: number, productName: string) => void>>;
	let sendOutOfStockNotification: ReturnType<typeof vi.fn<(productName: string) => void>>;
	let sendExpirationNotification: ReturnType<typeof vi.fn<(productName: string, expiryDate: Date) => void>>;

	beforeEach(async () => {
		sendDelayNotification = vi.fn<(leadTime: number, productName: string) => void>();
		sendOutOfStockNotification = vi.fn<(productName: string) => void>();
		sendExpirationNotification = vi.fn<(productName: string, expiryDate: Date) => void>();
		notificationServiceMock = {
			sendDelayNotification,
			sendOutOfStockNotification,
			sendExpirationNotification,
		};

		fastify = await buildFastify();
		fastify.diContainer.register({
			ns: asValue(notificationServiceMock),
		});
		await fastify.ready();
		database = fastify.database;
	});
	afterEach(async () => {
		await fastify.close();
	});

	it('ProcessOrderShouldReturn', async () => {
		const client = supertest(fastify.server);
		const allProducts = createProducts();
		const orderId = database.transaction(tx => {
			const productList = tx.insert(products).values(allProducts).returning({productId: products.id}).all();
			const order = tx.insert(orders).values([{}]).returning({orderId: orders.id}).get();
			tx.insert(ordersToProducts).values(productList.map(p => ({orderId: order.orderId, productId: p.productId}))).run();
			return order.orderId;
		});

		await client.post(`/orders/${orderId}/processOrder`).expect(200).expect('Content-Type', /application\/json/);

		const resultOrder = await database.query.orders.findFirst({where: eq(orders.id, orderId)});
		expect(resultOrder?.id).toBe(orderId);

		const processedProducts = await database.query.products.findMany();
		const productsByName = new Map(processedProducts.map(product => [product.name, product]));
		expect(productsByName.get('USB Cable')?.available).toBe(29);
		expect(productsByName.get('USB Dongle')?.available).toBe(0);
		expect(productsByName.get('Butter')?.available).toBe(29);
		expect(productsByName.get('Milk')?.available).toBe(0);
		expect(productsByName.get('Watermelon')?.available).toBe(29);
		expect(productsByName.get('Grapes')?.available).toBe(30);

		expect(notificationServiceMock.sendDelayNotification).toHaveBeenCalledWith(10, 'USB Dongle');
		expect(notificationServiceMock.sendExpirationNotification).toHaveBeenCalledWith(
			'Milk',
			expect.any(Date),
		);
		expect(notificationServiceMock.sendOutOfStockNotification).toHaveBeenCalledWith('Grapes');

		await client.post(`/orders/${orderId}/processOrder`).expect(200);
		const afterReplay = await database.query.products.findMany();
		expect(afterReplay.find(product => product.name === 'USB Cable')?.available).toBe(29);
	});

	it('rolls back all product updates when processing fails', async () => {
		const client = supertest(fastify.server);
		const productList = database.insert(products).values([
			{
				leadTime: 5,
				available: 2,
				type: 'NORMAL',
				name: 'First Stock',
			},
			{
				leadTime: 5,
				available: 3,
				type: 'NORMAL',
				name: 'Second Stock',
			},
		]).returning({productId: products.id}).all();
		const order = database.insert(orders).values([{}]).returning({orderId: orders.id}).get();
		database.insert(ordersToProducts).values(productList.map(p => ({
			orderId: order.orderId,
			productId: p.productId,
		}))).run();
		database.run(sql.raw(`
			CREATE TRIGGER fail_second_product
			BEFORE UPDATE OF available ON products
			WHEN OLD.id = ${productList[1]!.productId}
			BEGIN
				SELECT RAISE(ABORT, 'forced product failure');
			END
		`));

		await client.post(`/orders/${order.orderId}/processOrder`).expect(500);

		const stored = await database.query.products.findMany();
		expect(stored.find(product => product.name === 'First Stock')?.available).toBe(2);
		expect(stored.find(product => product.name === 'Second Stock')?.available).toBe(3);
	});

	it('allows only one concurrent request to process an order', async () => {
		const client = supertest(fastify.server);
		const productList = database.insert(products).values([
			{
				leadTime: 5,
				available: 2,
				type: 'NORMAL',
				name: 'Concurrent Stock',
			},
		]).returning({productId: products.id}).all();
		const order = database.insert(orders).values([{}]).returning({orderId: orders.id}).get();
		database.insert(ordersToProducts).values([{
			orderId: order.orderId,
			productId: productList[0]!.productId,
		}]).run();

		const responses = await Promise.all([
			client.post(`/orders/${order.orderId}/processOrder`),
			client.post(`/orders/${order.orderId}/processOrder`),
		]);

		expect(responses.every(response => response.status === 200)).toBe(true);
		const stored = await database.query.products.findFirst({
			where: eq(products.name, 'Concurrent Stock'),
		});
		expect(stored?.available).toBe(1);
	});

	it('allows concurrent orders to decrement the last stock unit only once', async () => {
		const client = supertest(fastify.server);
		const productList = database.insert(products).values([
			{
				leadTime: 5,
				available: 1,
				type: 'NORMAL',
				name: 'Last Unit',
			},
		]).returning({productId: products.id}).all();
		const firstOrder = database.insert(orders).values([{}]).returning({orderId: orders.id}).get();
		const secondOrder = database.insert(orders).values([{}]).returning({orderId: orders.id}).get();
		database.insert(ordersToProducts).values([
			{
				orderId: firstOrder.orderId,
				productId: productList[0]!.productId,
			},
			{
				orderId: secondOrder.orderId,
				productId: productList[0]!.productId,
			},
		]).run();

		const responses = await Promise.all([
			client.post(`/orders/${firstOrder.orderId}/processOrder`),
			client.post(`/orders/${secondOrder.orderId}/processOrder`),
		]);

		expect(responses.every(response => response.status === 200)).toBe(true);
		const stored = await database.query.products.findFirst({
			where: eq(products.name, 'Last Unit'),
		});
		expect(stored?.available).toBe(0);
		expect(notificationServiceMock.sendDelayNotification).toHaveBeenCalledWith(5, 'Last Unit');
	});

	it('commits inventory before dispatching notifications', async () => {
		const client = supertest(fastify.server);
		sendOutOfStockNotification.mockImplementation(() => {
			throw new Error('notification unavailable');
		});
		const d = 24 * 60 * 60 * 1000;
		const productList = database.insert(products).values([
			{
				leadTime: 5,
				available: 2,
				type: 'SEASONAL',
				name: 'Committed Before Notification',
				seasonStartDate: new Date(Date.now() - (10 * d)),
				seasonEndDate: new Date(Date.now() - (5 * d)),
			},
		]).returning({productId: products.id}).all();
		const order = database.insert(orders).values([{}]).returning({orderId: orders.id}).get();
		database.insert(ordersToProducts).values([{
			orderId: order.orderId,
			productId: productList[0]!.productId,
		}]).run();

		await client.post(`/orders/${order.orderId}/processOrder`).expect(500);

		const stored = await database.query.products.findFirst({
			where: eq(products.name, 'Committed Before Notification'),
		});
		expect(stored?.available).toBe(0);
	});

	it('returns 404 when the order does not exist', async () => {
		const client = supertest(fastify.server);
		await client.post('/orders/999999/processOrder')
			.expect(404)
			.expect('Content-Type', /application\/json/)
			.expect({
				statusCode: 404,
				error: 'Not Found',
				message: 'Order 999999 was not found',
			});
	});

	function createProducts(): ProductInsert[] {
		const d = 24 * 60 * 60 * 1000;
		return [
			{
				leadTime: 15, available: 30, type: 'NORMAL', name: 'USB Cable',
			},
			{
				leadTime: 10, available: 0, type: 'NORMAL', name: 'USB Dongle',
			},
			{
				leadTime: 15, available: 30, type: 'EXPIRABLE', name: 'Butter', expiryDate: new Date(Date.now() + (26 * d)),
			},
			{
				leadTime: 90, available: 6, type: 'EXPIRABLE', name: 'Milk', expiryDate: new Date(Date.now() - (2 * d)),
			},
			{
				leadTime: 15, available: 30, type: 'SEASONAL', name: 'Watermelon', seasonStartDate: new Date(Date.now() - (2 * d)), seasonEndDate: new Date(Date.now() + (58 * d)),
			},
			{
				leadTime: 15, available: 30, type: 'SEASONAL', name: 'Grapes', seasonStartDate: new Date(Date.now() + (180 * d)), seasonEndDate: new Date(Date.now() + (240 * d)),
			},
		];
	}
});
