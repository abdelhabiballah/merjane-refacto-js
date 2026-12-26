import fastifyPlugin from 'fastify-plugin';
import {serializerCompiler, validatorCompiler, type ZodTypeProvider} from 'fastify-type-provider-zod';
import {z} from 'zod';
import {OrderNotFoundError} from '@/application/errors/order-not-found.error.js';

export const orderController = fastifyPlugin(async server => {
	server.setValidatorCompiler(validatorCompiler);
	server.setSerializerCompiler(serializerCompiler);

	server.withTypeProvider<ZodTypeProvider>().post('/orders/:orderId/processOrder', {
		schema: {
			params: z.object({
				orderId: z.coerce.number(),
			}),
		},
	}, async (request, reply) => {
		const processOrder = server.diContainer.resolve('processOrder');
		let result;
		try {
			result = processOrder.execute(request.params.orderId);
		} catch (error) {
			if (error instanceof OrderNotFoundError) {
				await reply.code(404).send({
					statusCode: 404,
					error: 'Not Found',
					message: error.message,
				});
				return;
			}

			throw error;
		}

		await reply.send({orderId: result.orderId});
	});
});
