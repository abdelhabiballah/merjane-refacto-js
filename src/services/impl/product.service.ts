import {type Cradle} from '@fastify/awilix';
import {
	and, eq, gt, sql,
} from 'drizzle-orm';
import {type INotificationService} from '../notifications.port.js';
import {products, type Product} from '@/db/schema.js';
import {type Database} from '@/db/type.js';

export type NotificationIntent =
	| {type: 'delay'; leadTime: number; productName: string}
	| {type: 'outOfStock'; productName: string}
	| {type: 'expiration'; productName: string; expiryDate: Date};

export class ProductService {
	private readonly ns: INotificationService;
	private readonly db: Database;
	private readonly now: () => Date;

	public constructor({ns, db}: Pick<Cradle, 'ns' | 'db'>, now: () => Date = () => new Date()) {
		this.ns = ns;
		this.db = db;
		this.now = now;
	}

	public processProduct(
		p: Product,
		database: Pick<Database, 'update'> = this.db,
	): NotificationIntent[] {
		const notificationIntents: NotificationIntent[] = [];
		switch (p.type) {
			case 'NORMAL': {
				const decremented = this.decrementStock(p, database);
				if (!decremented && p.leadTime > 0) {
					database.update(products).set({leadTime: p.leadTime}).where(eq(products.id, p.id)).run();
					notificationIntents.push({
						type: 'delay',
						leadTime: p.leadTime,
						productName: p.name,
					});
				}

				break;
			}

			case 'SEASONAL': {
				const currentDate = this.now();
				if (
					p.seasonStartDate
					&& p.seasonEndDate
					&& currentDate > p.seasonStartDate
					&& currentDate < p.seasonEndDate
				) {
					const decremented = this.decrementStock(p, database);
					if (!decremented) {
						notificationIntents.push(...this.getSeasonalNotificationIntents(p, currentDate, database));
					}
				} else {
					notificationIntents.push(...this.getSeasonalNotificationIntents(p, currentDate, database));
				}

				break;
			}

			case 'EXPIRABLE': {
				const currentDate = this.now();
				if (p.expiryDate && p.expiryDate > currentDate) {
					const decremented = this.decrementStock(p, database);
					if (!decremented) {
						database.update(products).set({available: 0}).where(eq(products.id, p.id)).run();
						p.available = 0;
						notificationIntents.push({
							type: 'expiration',
							productName: p.name,
							expiryDate: p.expiryDate,
						});
					}
				} else if (p.expiryDate) {
					database.update(products).set({available: 0}).where(eq(products.id, p.id)).run();
					p.available = 0;
					notificationIntents.push({
						type: 'expiration',
						productName: p.name,
						expiryDate: p.expiryDate,
					});
				} else {
					database.update(products).set({available: 0}).where(eq(products.id, p.id)).run();
					p.available = 0;
				}

				break;
			}
		}

		return notificationIntents;
	}

	public dispatchNotificationIntents(notificationIntents: NotificationIntent[]): void {
		for (const intent of notificationIntents) {
			if (intent.type === 'delay') {
				this.ns.sendDelayNotification(intent.leadTime, intent.productName);
			} else if (intent.type === 'outOfStock') {
				this.ns.sendOutOfStockNotification(intent.productName);
			} else {
				this.ns.sendExpirationNotification(intent.productName, intent.expiryDate);
			}
		}
	}

	public async notifyDelay(leadTime: number, p: Product): Promise<void> {
		p.leadTime = leadTime;
		this.db.update(products).set({leadTime}).where(eq(products.id, p.id)).run();
		this.ns.sendDelayNotification(leadTime, p.name);
	}

	public async handleSeasonalProduct(p: Product): Promise<void> {
		const currentDate = this.now();
		const d = 1000 * 60 * 60 * 24;
		if (!p.seasonEndDate || new Date(currentDate.getTime() + (p.leadTime * d)) > p.seasonEndDate) {
			this.ns.sendOutOfStockNotification(p.name);
			p.available = 0;
			this.db.update(products).set({available: 0}).where(eq(products.id, p.id)).run();
		} else if (p.seasonStartDate && p.seasonStartDate > currentDate) {
			this.ns.sendOutOfStockNotification(p.name);
			this.db.update(products).set({available: p.available}).where(eq(products.id, p.id)).run();
		} else {
			await this.notifyDelay(p.leadTime, p);
		}
	}

	public async handleExpiredProduct(p: Product): Promise<void> {
		const currentDate = this.now();
		if (p.available > 0 && p.expiryDate && p.expiryDate > currentDate) {
			this.decrementStock(p, this.db);
			return;
		}

		if (!p.expiryDate) {
			p.available = 0;
			this.db.update(products).set({available: 0}).where(eq(products.id, p.id)).run();
			return;
		}

		this.ns.sendExpirationNotification(p.name, p.expiryDate);
		p.available = 0;
		this.db.update(products).set({available: 0}).where(eq(products.id, p.id)).run();
	}

	private getSeasonalNotificationIntents(
		p: Product,
		currentDate: Date,
		database: Pick<Database, 'update'>,
	): NotificationIntent[] {
		const d = 1000 * 60 * 60 * 24;
		if (!p.seasonEndDate || new Date(currentDate.getTime() + (p.leadTime * d)) > p.seasonEndDate) {
			database.update(products).set({available: 0}).where(eq(products.id, p.id)).run();
			p.available = 0;
			return [{type: 'outOfStock', productName: p.name}];
		}

		if (p.seasonStartDate && p.seasonStartDate > currentDate) {
			return [{type: 'outOfStock', productName: p.name}];
		}

		database.update(products).set({leadTime: p.leadTime}).where(eq(products.id, p.id)).run();
		return [{type: 'delay', leadTime: p.leadTime, productName: p.name}];
	}

	private decrementStock(p: Product, database: Pick<Database, 'update'>): boolean {
		const result = database
			.update(products)
			.set({available: sql`${products.available} - 1`})
			.where(and(eq(products.id, p.id), gt(products.available, 0)))
			.run();
		if (result.changes === 1) {
			p.available -= 1;
			return true;
		}

		return false;
	}
}
