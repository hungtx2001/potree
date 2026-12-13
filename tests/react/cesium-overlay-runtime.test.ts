// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	connectCesiumFrameLoop,
	getCesiumPostRender,
	loadOverlayPointClouds,
} from '../../src/react/cesiumOverlayRuntime.js';

function makeCesiumViewer() {
	const handlers: Array<() => void> = [];
	const postRender = {
		addEventListener: vi.fn((handler: () => void) => handlers.push(handler)),
		removeEventListener: vi.fn((handler: () => void) => {
			const index = handlers.indexOf(handler);
			if (index >= 0) handlers.splice(index, 1);
		}),
	};
	return { viewer: { scene: { postRender }, camera: {} }, handlers, postRender };
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('connectCesiumFrameLoop', () => {
	it('subscribes to scene.postRender, ticks, and disposes idempotently', () => {
		const { viewer, handlers, postRender } = makeCesiumViewer();
		const tick = vi.fn();
		const disconnect = connectCesiumFrameLoop(viewer, tick);

		expect(handlers).toHaveLength(1);
		expect(tick).not.toHaveBeenCalled();

		handlers[0]();
		expect(tick).toHaveBeenCalledTimes(1);

		disconnect();
		expect(postRender.removeEventListener).toHaveBeenCalledTimes(1);

		// A callback that was already queued must not tick after disposal.
		handlers[0]?.();
		expect(tick).toHaveBeenCalledTimes(1);

		disconnect();
		expect(postRender.removeEventListener).toHaveBeenCalledTimes(1);
	});

	it('falls back to requestAnimationFrame when postRender is absent', () => {
		let scheduled: FrameRequestCallback | null = null;
		const cancel = vi.fn();
		vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
			scheduled = callback;
			return 7;
		});
		vi.stubGlobal('cancelAnimationFrame', cancel);

		const tick = vi.fn();
		const disconnect = connectCesiumFrameLoop({ scene: {} }, tick);
		expect(scheduled).not.toBeNull();

		const first = scheduled!;
		scheduled = null;
		first(0);
		expect(tick).toHaveBeenCalledTimes(1);
		expect(scheduled).not.toBeNull();

		disconnect();
		expect(cancel).toHaveBeenCalled();

		const late = scheduled!;
		scheduled = null;
		late(0);
		expect(tick).toHaveBeenCalledTimes(1);
	});

	it('returns a no-op when neither postRender nor RAF is available', () => {
		vi.stubGlobal('requestAnimationFrame', undefined);
		const disconnect = connectCesiumFrameLoop({ scene: {} }, vi.fn());
		expect(() => disconnect()).not.toThrow();
	});
});

describe('getCesiumPostRender', () => {
	it('rejects malformed viewer/event shapes', () => {
		expect(getCesiumPostRender(null)).toBeNull();
		expect(getCesiumPostRender({})).toBeNull();
		expect(getCesiumPostRender({ scene: {} })).toBeNull();
		expect(getCesiumPostRender({ scene: { postRender: {} } })).toBeNull();
		expect(
			getCesiumPostRender({ scene: { postRender: { addEventListener() {} } } })
		).toBeNull();
	});
});

describe('loadOverlayPointClouds', () => {
	function makeViewer() {
		return {
			scene: {
				addPointCloud: vi.fn(),
				removePointCloud: vi.fn(),
			},
			fitToScreen: vi.fn(),
		};
	}

	it('does not add a superseded load after cancellation', async () => {
		const viewer = makeViewer();
		const { promise, resolve } = Promise.withResolvers<{ pointcloud?: unknown }>();
		let cancelled = false;
		const dispose = vi.fn();

		const loading = loadOverlayPointClouds({
			viewer,
			urls: ['a/cloud.js'],
			loader: () => promise,
			isCancelled: () => cancelled,
		});

		cancelled = true;
		resolve({ pointcloud: { name: 'stale', dispose } });
		await loading;

		expect(viewer.scene.addPointCloud).not.toHaveBeenCalled();
		expect(viewer.fitToScreen).not.toHaveBeenCalled();
		expect(dispose).toHaveBeenCalledTimes(1);
	});

	it('adds a current load, derives the name from the URL and fits the screen', async () => {
		const viewer = makeViewer();
		const loader = vi.fn(async () => ({ pointcloud: { name: 'fresh' } }));
		const onLoaded = vi.fn();

		await loadOverlayPointClouds({
			viewer,
			urls: ['/data/fresh/cloud.js'],
			loader,
			isCancelled: () => false,
			onLoaded,
		});

		expect(loader).toHaveBeenCalledWith('/data/fresh/cloud.js', 'cloud.js');
		expect(viewer.scene.addPointCloud).toHaveBeenCalledWith({ name: 'fresh' });
		expect(onLoaded).toHaveBeenCalledWith({ name: 'fresh' });
		expect(viewer.fitToScreen).toHaveBeenCalledTimes(1);
	});

	it('reports errors for current loads only', async () => {
		const viewer = makeViewer();
		const onError = vi.fn();
		const failure = new Error('network');

		await loadOverlayPointClouds({
			viewer,
			urls: ['bad'],
			loader: async () => {
				throw failure;
			},
			isCancelled: () => false,
			onError,
		});
		expect(onError).toHaveBeenCalledWith(failure, 'bad');

		onError.mockClear();
		await loadOverlayPointClouds({
			viewer,
			urls: ['bad'],
			loader: async () => {
				throw failure;
			},
			isCancelled: () => true,
			onError,
		});
		expect(onError).not.toHaveBeenCalled();
	});
});
