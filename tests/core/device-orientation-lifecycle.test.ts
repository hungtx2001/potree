// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { DeviceOrientationControls } from '../../src/core/navigation/DeviceOrientationControls.js';

function countWindowListeners() {
	const counts: Record<string, number> = {};
	const add = window.addEventListener.bind(window);
	const remove = window.removeEventListener.bind(window);
	vi.spyOn(window, 'addEventListener').mockImplementation((type: string, fn: any, opts?: any) => {
		counts[type] = (counts[type] ?? 0) + 1;
		add(type, fn, opts);
	});
	vi.spyOn(window, 'removeEventListener').mockImplementation((type: string, fn: any, opts?: any) => {
		counts[type] = (counts[type] ?? 0) - 1;
		remove(type, fn, opts);
	});
	return counts;
}

describe('DeviceOrientationControls lifecycle', () => {
	it('removes every window listener on dispose', () => {
		const counts = countWindowListeners();
		const controls = new DeviceOrientationControls({ renderer: {} } as any);
		expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);

		controls.dispose();

		for (const [type, delta] of Object.entries(counts)) {
			expect(delta, type).toBe(0);
		}
		vi.restoreAllMocks();
	});
});
