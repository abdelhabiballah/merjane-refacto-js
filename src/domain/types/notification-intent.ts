export type NotificationIntent =
	| {type: 'delay'; leadTime: number; productName: string}
	| {type: 'outOfStock'; productName: string}
	| {type: 'expiration'; productName: string; expiryDate: Date};
