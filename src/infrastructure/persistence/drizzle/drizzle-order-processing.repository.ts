import {
	and, eq, gt, isNull, sql,
} from 'drizzle-orm';
import {type Database} from '@/db/type.js';
import {orders, products, type Product as DrizzleProduct} from '@/db/schema.js';
import {type Product} from '@/domain/entities/product.js';
import {
	type OrderProcessingRepository,
	type OrderProcessingTransaction,
} from '@/application/ports/order-processing.port.js';

type DrizzleContext = Pick<Database, 'update' | 'query'>;

class DrizzleOrderProcessingTransaction implements OrderProcessingTransaction {
	public constructor(private readonly database: DrizzleContext) {}

	public findOrder(orderId: number): {id: number; products: Product[]} | undefined {
		const order = this.database.query.orders.findFirst({
			where: eq(orders.id, orderId),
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
			return undefined;
		}

		return {
			id: order.id,
			products: order.products.map(({product}) => this.toProduct(product)),
		};
	}

	public claimOrder(orderId: number, processedAt: Date): boolean {
		const result = this.database
			.update(orders)
			.set({processedAt})
			.where(and(eq(orders.id, orderId), isNull(orders.processedAt)))
			.run();
		return result.changes === 1;
	}

	public decrementStock(productId: number): boolean {
		const result = this.database
			.update(products)
			.set({available: sql`${products.available} - 1`})
			.where(and(eq(products.id, productId), gt(products.available, 0)))
			.run();
		return result.changes === 1;
	}

	public setLeadTime(productId: number, leadTime: number): void {
		this.database.update(products).set({leadTime}).where(eq(products.id, productId)).run();
	}

	public setUnavailable(productId: number): void {
		this.database.update(products).set({available: 0}).where(eq(products.id, productId)).run();
	}

	private toProduct(product: DrizzleProduct): Product {
		return {
			id: product.id,
			leadTime: product.leadTime,
			available: product.available,
			type: product.type,
			name: product.name,
			expiryDate: product.expiryDate ?? undefined,
			seasonStartDate: product.seasonStartDate ?? undefined,
			seasonEndDate: product.seasonEndDate ?? undefined,
		};
	}
}

export class DrizzleOrderProcessingRepository implements OrderProcessingRepository {
	public constructor(private readonly database: Database) {}

	public runInTransaction<T>(
		work: (transaction: OrderProcessingTransaction) => T,
	): T {
		return this.database.transaction(tx =>
			work(new DrizzleOrderProcessingTransaction(tx)),
		);
	}
}
