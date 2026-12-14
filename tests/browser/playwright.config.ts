import { defineConfig } from '@playwright/test';

export default defineConfig({
	testDir: '.',
	testMatch: '*.spec.ts',
	timeout: 360_000,
	expect: { timeout: 60_000 },
	retries: 0,
	workers: 1,
	reporter: [['list']],
	outputDir: './test-results',
	use: {
		baseURL: 'http://127.0.0.1:4173',
		viewport: { width: 1280, height: 800 },
		// The headless shell only exposes WebGL 1; use full Chromium's new headless
		// mode with ANGLE/SwiftShader so three.js r163+ can create a WebGL 2 context.
		channel: 'chromium',
		launchOptions: {
			// POTREE_BROWSER_GPU=1 runs the same suite on the physical GPU instead
			// of SwiftShader (the hardware acceptance run).
			args: process.env.POTREE_BROWSER_GPU === '1'
				? ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-gpu-vsync']
				: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
		},
	},
	webServer: {
		cwd: '../..',
		command: 'npx vite --config tests/browser/vite.config.ts',
		url: 'http://127.0.0.1:4173/',
		reuseExistingServer: !process.env.CI,
		timeout: 120_000,
	},
});
