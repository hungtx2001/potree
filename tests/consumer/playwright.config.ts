import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: './specs',
	fullyParallel: false,
	workers: 1,
	timeout: 180_000,
	expect: { timeout: 30_000 },
	reporter: [['list']],
	outputDir: './test-results',
	use: {
		...devices['Desktop Chrome'],
		viewport: { width: 1024, height: 768 },
		launchOptions: {
			args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
		},
	},
	projects: [{ name: 'chromium' }],
});
