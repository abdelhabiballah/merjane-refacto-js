export class OrderNotFoundError extends Error {
	public constructor(orderId: number) {
		super(`Order ${orderId} was not found`);
		this.name = 'OrderNotFoundError';
	}
}
