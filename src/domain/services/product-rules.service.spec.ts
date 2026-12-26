import {
	describe, it, expect,
} from 'vitest';
import {type Product} from '../entities/product.js';
import {ProductRulesService} from './product-rules.service.js';

describe('ProductRulesService', () => {
	const baseProduct: Product = {
		id: 1,
		leadTime: 5,
		available: 2,
		type: 'NORMAL',
		name: 'Test Product',
		expiryDate: undefined,
		seasonStartDate: undefined,
		seasonEndDate: undefined,
	};

	it('decrements normal stock only while positive', () => {
		const rules = new ProductRulesService();
		expect(rules.process(baseProduct, new Date()).stockAction).toBe('decrement');
		expect(rules.process({...baseProduct, available: 0}, new Date())).toMatchObject({
			stockAction: 'setLeadTime',
			notification: {
				type: 'delay',
				leadTime: 5,
				productName: 'Test Product',
			},
		});
	});

	it('preserves strict seasonal boundaries', () => {
		const rules = new ProductRulesService();
		const start = new Date('2026-06-01T00:00:00.000Z');
		const end = new Date('2026-07-01T00:00:00.000Z');
		const seasonal: Product = {
			...baseProduct,
			type: 'SEASONAL',
			seasonStartDate: start,
			seasonEndDate: end,
		};

		expect(rules.process(seasonal, start).stockAction).toBe('setLeadTime');
		expect(rules.process(seasonal, end).stockAction).toBe('setUnavailable');
		expect(rules.process(seasonal, new Date('2026-06-15T00:00:00.000Z')).stockAction).toBe('decrement');
	});

	it('uses strict replenishment and expiration boundaries', () => {
		const rules = new ProductRulesService();
		const end = new Date('2026-07-01T00:00:00.000Z');
		const seasonal: Product = {
			...baseProduct,
			type: 'SEASONAL',
			available: 0,
			leadTime: 1,
			seasonStartDate: new Date('2026-06-01T00:00:00.000Z'),
			seasonEndDate: end,
		};

		expect(rules.process(seasonal, new Date('2026-06-30T00:00:00.000Z')).stockAction).toBe('setLeadTime');
		expect(rules.process(seasonal, new Date('2026-07-01T00:00:00.000Z')).stockAction).toBe('setUnavailable');

		const now = new Date('2026-01-10T12:00:00.000Z');
		const expirable: Product = {
			...baseProduct,
			type: 'EXPIRABLE',
			expiryDate: now,
		};
		expect(rules.process(expirable, now).stockAction).toBe('setUnavailable');
		expect(rules.process({...expirable, expiryDate: undefined}, now).notification).toBeUndefined();
		expect(rules.process({...expirable, expiryDate: new Date(now.getTime() + 1)}, now).stockAction).toBe('decrement');
	});

	it('does not treat future-expiry stock exhaustion as expiration', () => {
		const rules = new ProductRulesService();
		const now = new Date('2026-01-10T12:00:00.000Z');
		const expirable: Product = {
			...baseProduct,
			type: 'EXPIRABLE',
			available: 0,
			expiryDate: new Date('2026-02-10T12:00:00.000Z'),
		};

		expect(rules.process(expirable, now)).toEqual({
			stockAction: 'setUnavailable',
		});
		expect(rules.afterDecrementFailure(expirable, now)).toEqual({
			stockAction: 'setUnavailable',
		});
	});

	it('notifies expiration only for expired or expired-today products', () => {
		const rules = new ProductRulesService();
		const now = new Date('2026-01-10T12:00:00.000Z');
		const expirable: Product = {
			...baseProduct,
			type: 'EXPIRABLE',
			available: 0,
			expiryDate: now,
		};

		expect(rules.process(expirable, now)).toEqual({
			stockAction: 'setUnavailable',
			notification: {
				type: 'expiration',
				productName: expirable.name,
				expiryDate: now,
			},
		});
	});
});
