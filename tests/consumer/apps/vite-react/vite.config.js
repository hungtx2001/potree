import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
	root: import.meta.dirname,
	base: '/',
	plugins: [react()],
	define: { 'process.env.NODE_ENV': JSON.stringify('production') },
	build: {
		outDir: '../../dist/vite-react',
		emptyOutDir: true,
	},
});
