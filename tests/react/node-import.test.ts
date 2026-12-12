import { describe, expect, it } from 'vitest';

describe('SSR/Node import safety', () => {
	it('runs without a DOM', () => {
		expect(typeof document).toBe('undefined');
		expect(typeof window).toBe('undefined');
	});

	it('imports potree/react without touching the DOM', async () => {
		const reactEntry = await import('../../src/react/index.js');
		expect(Object.keys(reactEntry).length).toBeGreaterThan(10);
		expect(typeof reactEntry.PotreeViewer).toBe('function');
		expect(typeof reactEntry.CesiumPotreeOverlay).toBe('function');
		expect(typeof reactEntry.usePotree).toBe('function');
	}, 20_000);

	it('imports potree/cesium without touching the DOM or window.Cesium', async () => {
		const globalScope = globalThis as typeof globalThis & { Cesium?: unknown };
		Object.defineProperty(globalScope, 'Cesium', {
			configurable: true,
			get() {
				throw new Error('potree/cesium read window.Cesium at import time');
			},
		});

		try {
			const cesiumEntry = await import('../../src/cesium/index.js');
			expect(typeof cesiumEntry.CesiumControls).toBe('function');
			expect(typeof cesiumEntry.CesiumPotreeOverlay).toBe('function');
		} finally {
			delete globalScope.Cesium;
		}
	}, 20_000);
});
