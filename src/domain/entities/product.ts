export type ProductType = 'NORMAL' | 'SEASONAL' | 'EXPIRABLE';

export type Product = {
	id: number;
	leadTime: number;
	available: number;
	type: ProductType;
	name: string;
	expiryDate: Date | undefined;
	seasonStartDate: Date | undefined;
	seasonEndDate: Date | undefined;
};
