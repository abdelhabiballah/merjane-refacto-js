import {resolve} from 'node:path';
import {type UserConfig} from 'vitest/config';

export const baseConfig: UserConfig = {
	test: {
		reporters: ['default'],
		root: resolve(import.meta.dirname),
		globals: true,
	},
	resolve: {
		alias: {
			'@': resolve(import.meta.dirname, './src'),
		},
	},
};

