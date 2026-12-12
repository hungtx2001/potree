import { describe, expect, it } from 'vitest';
import { cleanupInsertions, startTool } from '../../src/react/FloatingToolbar.js';

function fakeMeasure(points: number[], options: Record<string, unknown> = {}) {
	const target = new EventTarget();
	return Object.assign(target, { points: points.map(() => ({})), ...options });
}

describe('cleanupInsertions', () => {
	it('removes only the active abandoned measurement and leaves pre-existing short ones', () => {
		const active = fakeMeasure([], { maxMarkers: 2, closed: false });
		const preExisting = fakeMeasure([], { maxMarkers: 2, closed: false });
		const removed: unknown[] = [];
		const viewer = {
			renderer: { domElement: new EventTarget() },
			scene: {
				measurements: [preExisting, active],
				profiles: [],
				removeMeasurement: (measure: unknown) => removed.push(measure),
				removeProfile: () => {},
			},
			measuringTool: { startInsertion: () => active },
			dispatchEvent: () => {},
		};

		startTool(viewer, 'distance');
		cleanupInsertions(viewer);

		expect(removed).toEqual([active]);
		expect(viewer.scene.measurements).toContain(preExisting);
	});

	it('does nothing when there is no active insertion', () => {
		const shortMeasure = fakeMeasure([], { maxMarkers: 2, closed: false });
		const shortProfile = { points: [] };
		const removed: unknown[] = [];
		const viewer = {
			scene: {
				measurements: [shortMeasure],
				profiles: [shortProfile],
				removeMeasurement: (measure: unknown) => removed.push(measure),
				removeProfile: (profile: unknown) => removed.push(profile),
			},
		};

		cleanupInsertions(viewer as any);
		expect(removed).toEqual([]);
	});
});
