/* eslint-disable @typescript-eslint/switch-exhaustiveness-check */
import {type Cradle} from '@fastify/awilix';
import {eq} from 'drizzle-orm';
import {type INotificationService} from '../notifications.port.js';
import {products, type Product} from '@/db/schema.js';
import {type Database} from '@/db/type.js';

export class ProductService {
	private readonly ns: INotificationService;
	private readonly db: Database;
	private readonly now: () => Date;

	public constructor({ns, db}: Pick<Cradle, 'ns' | 'db'>, now: () => Date = () => new Date()) {
		this.ns = ns;
		this.db = db;
		this.now = now;
	}

	public async processProduct(p: Product): Promise<void> {
		switch (p.type) {
			case 'NORMAL': {
				if (p.available > 0) {
					p.available -= 1;
					await this.db.update(products).set(p).where(eq(products.id, p.id));
				} else if (p.leadTime > 0) {
					await this.notifyDelay(p.leadTime, p);
				}

				break;
			}

			case 'SEASONAL': {
				const currentDate = this.now();
				if (currentDate > p.seasonStartDate! && currentDate < p.seasonEndDate! && p.available > 0) {
					p.available -= 1;
					await this.db.update(products).set(p).where(eq(products.id, p.id));
				} else {
					await this.handleSeasonalProduct(p);
				}

				break;
			}

			case 'EXPIRABLE': {
				const currentDate = this.now();
				if (p.available > 0 && p.expiryDate! > currentDate) {
					p.available -= 1;
					await this.db.update(products).set(p).where(eq(products.id, p.id));
				} else {
					await this.handleExpiredProduct(p);
				}

				break;
			}
		}
	}

	public async notifyDelay(leadTime: number, p: Product): Promise<void> {
		p.leadTime = leadTime;
		await this.db.update(products).set(p).where(eq(products.id, p.id));
		this.ns.sendDelayNotification(leadTime, p.name);
	}

	public async handleSeasonalProduct(p: Product): Promise<void> {
		const currentDate = this.now();
		const d = 1000 * 60 * 60 * 24;
		if (new Date(currentDate.getTime() + (p.leadTime * d)) > p.seasonEndDate!) {
			this.ns.sendOutOfStockNotification(p.name);
			p.available = 0;
			await this.db.update(products).set(p).where(eq(products.id, p.id));
		} else if (p.seasonStartDate! > currentDate) {
			this.ns.sendOutOfStockNotification(p.name);
			await this.db.update(products).set(p).where(eq(products.id, p.id));
		} else {
			await this.notifyDelay(p.leadTime, p);
		}
	}

	public async handleExpiredProduct(p: Product): Promise<void> {
		const currentDate = this.now();
		if (p.available > 0 && p.expiryDate! > currentDate) {
			p.available -= 1;
			await this.db.update(products).set(p).where(eq(products.id, p.id));
		} else {
			this.ns.sendExpirationNotification(p.name, p.expiryDate!);
			p.available = 0;
			await this.db.update(products).set(p).where(eq(products.id, p.id));
		}
	}
}
