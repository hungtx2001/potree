import { describe, expect, it } from 'vitest';
import { cleanupInsertions, startTool } from '../../src/react/FloatingToolbar.js';

function fakeMeasure(points: unknown[], options: Record<string, unknown> = {}) {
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
	it('keeps a completed measurement and clears its insertion listener', () => {
		const measure = fakeMeasure([{}, {}], { maxMarkers: Infinity, closed: false });
		const removed: unknown[] = [];
		const viewer = {
			renderer: { domElement: new EventTarget() },
			scene: {
				measurements: [],
				profiles: [],
				removeMeasurement: (item: unknown) => removed.push(item),
				removeProfile: () => {},
			},
			measuringTool: { startInsertion: () => measure },
			dispatchEvent: () => {},
		};

		startTool(viewer, 'distance');
		measure.dispatchEvent(new Event('insertion_ended'));
		cleanupInsertions(viewer);

		expect(removed).toEqual([]);
	});

	it('removes an insertion that ends without enough markers', () => {
		const measure = fakeMeasure([{}], { maxMarkers: Infinity, closed: false });
		const removed: unknown[] = [];
		const viewer = {
			renderer: { domElement: new EventTarget() },
			scene: {
				measurements: [],
				profiles: [],
				removeMeasurement: (item: unknown) => removed.push(item),
				removeProfile: () => {},
			},
			measuringTool: { startInsertion: () => measure },
			dispatchEvent: () => {},
		};

		startTool(viewer, 'distance');
		measure.dispatchEvent(new Event('insertion_ended'));
		cleanupInsertions(viewer);

		expect(removed).toEqual([measure]);
	});

	it('removes an unfinished profile on its end event and keeps a finished one', () => {
		const profile = Object.assign(new EventTarget(), { points: [] as unknown[] });
		const removed: unknown[] = [];
		const viewer = {
			renderer: { domElement: new EventTarget() },
			scene: {
				measurements: [],
				profiles: [profile],
				removeMeasurement: () => {},
				removeProfile: (item: unknown) => removed.push(item),
			},
			profileTool: { startInsertion: () => profile },
			store: { setState: () => {} },
			dispatchEvent: () => {},
		};

		startTool(viewer, 'profile');
		profile.dispatchEvent(new Event('insertion_ended'));
		expect(removed).toEqual([profile]);

		const finished = Object.assign(new EventTarget(), { points: [{}, {}] });
		removed.length = 0;
		viewer.profileTool = { startInsertion: () => finished };
		viewer.scene.profiles = [finished];
		startTool(viewer, 'profile');
		finished.dispatchEvent(new Event('insertion_ended'));
		expect(removed).toEqual([]);
	});

	it('cleans the insertion from the scene that owns it after a scene change', () => {
		const measure = fakeMeasure([{}], { maxMarkers: Infinity, closed: false });
		const firstRemoved: unknown[] = [];
		const secondRemoved: unknown[] = [];
		const firstScene = {
			measurements: [],
			profiles: [],
			removeMeasurement: (item: unknown) => firstRemoved.push(item),
			removeProfile: () => {},
		};
		const viewer = {
			renderer: { domElement: new EventTarget() },
			scene: firstScene,
			measuringTool: { startInsertion: () => measure },
			dispatchEvent: () => {},
		};

		startTool(viewer, 'distance');
		viewer.scene = {
			measurements: [],
			profiles: [],
			removeMeasurement: (item: unknown) => secondRemoved.push(item),
			removeProfile: () => {},
		};
		cleanupInsertions(viewer);

		expect(firstRemoved).toEqual([measure]);
		expect(secondRemoved).toEqual([]);
	});

	it('drops the previous insertion when another tool starts', () => {
		const first = fakeMeasure([{}], { maxMarkers: Infinity, closed: false });
		const second = fakeMeasure([{}], { maxMarkers: Infinity, closed: false });
		const removed: unknown[] = [];
		const queue = [first, second];
		const viewer = {
			renderer: { domElement: new EventTarget() },
			scene: {
				measurements: [],
				profiles: [],
				removeMeasurement: (item: unknown) => removed.push(item),
				removeProfile: () => {},
			},
			measuringTool: { startInsertion: () => queue.shift() },
			dispatchEvent: () => {},
		};

		startTool(viewer, 'distance');
		startTool(viewer, 'area');
		cleanupInsertions(viewer);

		expect(removed).toEqual([first, second]);
	});

	it('uses the insertion scene when an end event arrives after a scene change', () => {
		const profile = Object.assign(new EventTarget(), { points: [] as unknown[] });
		const firstRemoved: unknown[] = [];
		const secondRemoved: unknown[] = [];
		const firstScene = {
			measurements: [],
			profiles: [profile],
			removeMeasurement: () => {},
			removeProfile: (item: unknown) => firstRemoved.push(item),
		};
		const viewer = {
			renderer: { domElement: new EventTarget() },
			scene: firstScene,
			profileTool: { startInsertion: () => profile },
			store: { setState: () => {} },
			dispatchEvent: () => {},
		};

		startTool(viewer, 'profile');
		viewer.scene = {
			measurements: [],
			profiles: [],
			removeMeasurement: () => {},
			removeProfile: (item: unknown) => secondRemoved.push(item),
		};
		profile.dispatchEvent(new Event('insertion_ended'));

		expect(firstRemoved).toEqual([profile]);
		expect(secondRemoved).toEqual([]);
	});

});
