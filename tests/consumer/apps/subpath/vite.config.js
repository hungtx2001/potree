import { defineConfig } from 'vite';

export default defineConfig({
	root: import.meta.dirname,
	base: '/deploy/sub/app/',
	build: {
		outDir: '../../dist/subpath',
		emptyOutDir: true,
	},
});
