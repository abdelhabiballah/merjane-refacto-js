import {diContainer} from '@fastify/awilix';
import {asClass, asFunction, asValue} from 'awilix';
import {type FastifyBaseLogger, type FastifyInstance} from 'fastify';
import {type INotificationService} from '@/services/notifications.port.js';
import {NotificationService} from '@/services/impl/notification.service.js';
import {type Database} from '@/db/type.js';
import {ProcessOrderUseCase} from '@/application/use-cases/process-order.use-case.js';
import {ProductRulesService} from '@/domain/services/product-rules.service.js';
import {DrizzleOrderProcessingRepository} from '@/infrastructure/persistence/drizzle/drizzle-order-processing.repository.js';
import {NotificationAdapter} from '@/infrastructure/notifications/notification.adapter.js';

declare module '@fastify/awilix' {

	interface Cradle { // eslint-disable-line @typescript-eslint/consistent-type-definitions
		logger: FastifyBaseLogger;
		db: Database;
		ns: INotificationService;
		processOrder: ProcessOrderUseCase;
		productRules: ProductRulesService;
		orderRepository: DrizzleOrderProcessingRepository;
		notificationPort: NotificationAdapter;
	}
}

export async function configureDiContext(
	server: FastifyInstance,
): Promise<void> {
	diContainer.register({
		logger: asValue(server.log),
	});
	diContainer.register({
		db: asValue(server.database),
	});
	diContainer.register({
		ns: asClass(NotificationService),
	});
	diContainer.register({
		productRules: asClass(ProductRulesService),
	});
	diContainer.register({
		orderRepository: asFunction(() =>
			new DrizzleOrderProcessingRepository(diContainer.resolve('db')),
		),
	});
	diContainer.register({
		notificationPort: asFunction(() =>
			new NotificationAdapter(diContainer.resolve('ns')),
		),
	});
	diContainer.register({
		processOrder: asFunction(() =>
			new ProcessOrderUseCase(
				diContainer.resolve('orderRepository'),
				diContainer.resolve('productRules'),
				diContainer.resolve('notificationPort'),
			),
		),
	});
}
