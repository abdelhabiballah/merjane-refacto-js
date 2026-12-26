import {type NotificationIntent} from '../types/notification-intent.js';
import {type Product} from '../entities/product.js';

export type ProductProcessingDecision = {
	stockAction: 'decrement' | 'setUnavailable' | 'setLeadTime' | 'none';
	leadTime?: number;
	notification?: NotificationIntent;
};

export class ProductRulesService {
	public process(product: Product, now: Date): ProductProcessingDecision {
		switch (product.type) {
			case 'NORMAL': {
				return this.processNormal(product);
			}

			case 'SEASONAL': {
				return this.processSeasonal(product, now);
			}

			case 'EXPIRABLE': {
				return this.processExpirable(product, now);
			}
		}
	}

	public afterDecrementFailure(product: Product, now: Date): ProductProcessingDecision {
		switch (product.type) {
			case 'NORMAL': {
				return this.processNormalUnavailable(product);
			}

			case 'SEASONAL': {
				return this.processSeasonal({...product, available: 0}, now);
			}

			case 'EXPIRABLE': {
				if (!product.expiryDate) {
					return {stockAction: 'setUnavailable'};
				}

				return product.expiryDate <= now
					? {
						stockAction: 'setUnavailable',
						notification: {
							type: 'expiration',
							productName: product.name,
							expiryDate: product.expiryDate,
						},
					}
					: {stockAction: 'setUnavailable'};
			}
		}
	}

	private processNormal(product: Product): ProductProcessingDecision {
		return product.available > 0
			? {stockAction: 'decrement'}
			: this.processNormalUnavailable(product);
	}

	private processNormalUnavailable(product: Product): ProductProcessingDecision {
		return product.leadTime > 0
			? {
				stockAction: 'setLeadTime',
				leadTime: product.leadTime,
				notification: {
					type: 'delay',
					leadTime: product.leadTime,
					productName: product.name,
				},
			}
			: {stockAction: 'none'};
	}

	private processSeasonal(product: Product, now: Date): ProductProcessingDecision {
		if (
			product.seasonStartDate
			&& product.seasonEndDate
			&& now > product.seasonStartDate
			&& now < product.seasonEndDate
			&& product.available > 0
		) {
			return {stockAction: 'decrement'};
		}

		const dayInMilliseconds = 24 * 60 * 60 * 1000;
		if (
			!product.seasonEndDate
			|| new Date(now.getTime() + (product.leadTime * dayInMilliseconds)) > product.seasonEndDate
		) {
			return {
				stockAction: 'setUnavailable',
				notification: {type: 'outOfStock', productName: product.name},
			};
		}

		if (product.seasonStartDate && product.seasonStartDate > now) {
			return {
				stockAction: 'none',
				notification: {type: 'outOfStock', productName: product.name},
			};
		}

		return {
			stockAction: 'setLeadTime',
			leadTime: product.leadTime,
			notification: {
				type: 'delay',
				leadTime: product.leadTime,
				productName: product.name,
			},
		};
	}

	private processExpirable(product: Product, now: Date): ProductProcessingDecision {
		if (!product.expiryDate) {
			return {stockAction: 'setUnavailable'};
		}

		if (product.expiryDate <= now) {
			return {
				stockAction: 'setUnavailable',
				notification: {
					type: 'expiration',
					productName: product.name,
					expiryDate: product.expiryDate,
				},
			};
		}

		if (product.available > 0) {
			return {stockAction: 'decrement'};
		}

		return {
			stockAction: 'setUnavailable',
		};
	}
}
