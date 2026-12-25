import {and, eq, isNull} from 'drizzle-orm';
import fastifyPlugin from 'fastify-plugin';
import {serializerCompiler, validatorCompiler, type ZodTypeProvider} from 'fastify-type-provider-zod';
import {z} from 'zod';
import {orders} from '@/db/schema.js';
import {type NotificationIntent} from '@/services/impl/product.service.js';

export const myController = fastifyPlugin(async server => {
	// Add schema validator and serializer
	server.setValidatorCompiler(validatorCompiler);
	server.setSerializerCompiler(serializerCompiler);

	server.withTypeProvider<ZodTypeProvider>().post('/orders/:orderId/processOrder', {
		schema: {
			params: z.object({
				orderId: z.coerce.number(),
			}),
		},
	}, async (request, reply) => {
		const dbse = server.diContainer.resolve('db');
		const ps = server.diContainer.resolve('ps');
		const result = dbse.transaction(tx => {
			const claim = tx
				.update(orders)
				.set({processedAt: new Date()})
				.where(and(eq(orders.id, request.params.orderId), isNull(orders.processedAt)))
				.run();

			if (claim.changes === 0) {
				return {orderId: request.params.orderId, notificationIntents: []};
			}

			const order = tx.query.orders.findFirst({
				where: eq(orders.id, request.params.orderId),
				with: {
					products: {
						columns: {},
						with: {
							product: true,
						},
					},
				},
			}).sync();
			if (!order) {
				throw new Error(`Order ${request.params.orderId} was not found`);
			}

			const notificationIntents: NotificationIntent[] = [];
			for (const {product: p} of order.products) {
				notificationIntents.push(...ps.processProduct(p, tx));
			}

			return {orderId: order.id, notificationIntents};
		});

		ps.dispatchNotificationIntents(result.notificationIntents);

		await reply.send({orderId: result.orderId});
	});
});

