// @vitest-environment jsdom
import React, { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
	viewers: [] as any[],
	loads: [] as Array<{
		url: string;
		name?: string;
		signal?: AbortSignal;
		resolve: (v: any) => void;
		reject: (e: unknown) => void;
	}>,
}));

vi.mock('../../src/viewer/viewer.js', () => {
	class FakeViewer {
		container: HTMLElement;
		destroyed = false;
		destroyCalls = 0;
		scene: any;
		renderer: any;
		moveSpeed = 10;

		constructor(container: HTMLElement) {
			this.container = container;
			this.scene = {
				pointclouds: [] as any[],
				addPointCloud: vi.fn((pointcloud: any) => {
					this.scene.pointclouds.push(pointcloud);
				}),
				removePointCloud: vi.fn((pointcloud: any) => {
					const index = this.scene.pointclouds.indexOf(pointcloud);
					if (index >= 0) this.scene.pointclouds.splice(index, 1);
				}),
			};
			this.renderer = { domElement: document.createElement('canvas') };
			container.appendChild(this.renderer.domElement);
			mocks.viewers.push(this);
		}

		fitToScreen = vi.fn();
		setMoveSpeed(value: number) {
			this.moveSpeed = value;
		}

		destroy() {
			this.destroyed = true;
			this.destroyCalls += 1;
			this.renderer.domElement.remove();
		}
	}
	return { Viewer: FakeViewer };
});

vi.mock('../../src/core/index.js', () => ({
	loadPointCloud: (url: string, name?: string, _callback?: unknown, options?: { signal?: AbortSignal }) => {
		const { promise, resolve, reject } = Promise.withResolvers<any>();
		mocks.loads.push({ url, name, signal: options?.signal, resolve, reject });
		return promise;
	},
}));

import { usePotree } from '../../src/react/usePotree.js';

interface HookProps {
	url?: string;
	onPointcloudLoaded?: (p: any) => void;
	onViewerReady?: (v: any) => void;
}

function setup(initialUrl?: string) {
	const container = document.createElement('div');
	document.body.appendChild(container);
	const containerRef = { current: container };
	const hook = renderHook<ReturnType<typeof usePotree>, HookProps>(
		({ url, onPointcloudLoaded, onViewerReady }) =>
			usePotree(containerRef, { pointcloudUrl: url, onPointcloudLoaded, onViewerReady }),
		{
			initialProps: { url: initialUrl },
			wrapper: ({ children }: { children: React.ReactNode }) => <StrictMode>{children}</StrictMode>,
		}
	);
	return { container, containerRef, hook };
}

afterEach(() => {
	document.body.replaceChildren();
	mocks.viewers.length = 0;
	mocks.loads.length = 0;
});

describe('usePotree under React 19 StrictMode', () => {
	it('leaves exactly one live viewer and one canvas per container', () => {
		const { container, hook } = setup();
		const live = mocks.viewers.filter((viewer) => !viewer.destroyed);
		expect(live).toHaveLength(1);
		expect(container.querySelectorAll('canvas')).toHaveLength(1);
		expect(hook.result.current.viewer).toBe(live[0]);
		expect(hook.result.current.isReady).toBe(true);
	});

	it('honours pointcloudUrl changes without recreating the viewer', async () => {
		const loaded = vi.fn();
		const { hook } = setup('a/cloud.js');
		const viewerCount = mocks.viewers.length;
		const viewer = hook.result.current.viewer;

		await waitFor(() => expect(mocks.loads).toHaveLength(1));
		expect(mocks.loads[0].url).toBe('a/cloud.js');

		act(() => {
			mocks.loads[0].resolve({ pointcloud: { name: 'a' } });
		});
		await waitFor(() => expect(loaded).not.toHaveBeenCalled());
		expect(mocks.viewers.length).toBe(viewerCount);
		expect(hook.result.current.viewer).toBe(viewer);

		hook.rerender({ url: 'b/cloud.js', onPointcloudLoaded: loaded });
		await waitFor(() => expect(mocks.loads).toHaveLength(2));
		expect(mocks.loads[1].url).toBe('b/cloud.js');
		expect(mocks.viewers.length).toBe(viewerCount);
		expect(hook.result.current.viewer).toBe(viewer);

		act(() => {
			mocks.loads[1].resolve({ pointcloud: { name: 'b' } });
		});
		await waitFor(() => expect(loaded).toHaveBeenCalledTimes(1));
		expect(loaded.mock.calls[0][0]).toEqual({ name: 'b' });
		expect(hook.result.current.pointcloud).toEqual({ name: 'b' });
	});

	it('cancels a pending load on URL change and unmount', async () => {
		const first = vi.fn();
		const second = vi.fn();
		const staleDispose = vi.fn();
		const lateDispose = vi.fn();
		const { hook } = setup('a/cloud.js');
		hook.rerender({ url: 'a/cloud.js', onPointcloudLoaded: first });
		await waitFor(() => expect(mocks.loads).toHaveLength(1));

		hook.rerender({ url: 'b/cloud.js', onPointcloudLoaded: second });
		await waitFor(() => expect(mocks.loads).toHaveLength(2));
		expect(mocks.loads[0].signal?.aborted).toBe(true);
		expect(mocks.loads[1].signal?.aborted).toBe(false);

		await act(async () => {
			mocks.loads[0].resolve({ pointcloud: { name: 'stale', dispose: staleDispose } });
		});
		expect(first).not.toHaveBeenCalled();
		expect(staleDispose).toHaveBeenCalledTimes(1);

		hook.unmount();
		expect(mocks.loads[1].signal?.aborted).toBe(true);
		await act(async () => {
			mocks.loads[1].resolve({ pointcloud: { name: 'late', dispose: lateDispose } });
		});
		expect(second).not.toHaveBeenCalled();
		expect(lateDispose).toHaveBeenCalledTimes(1);
	});

	it('destroys the viewer on unmount and exposes a stable destroy', () => {
		const { hook } = setup();
		const viewer = hook.result.current.viewer!;
		const destroy = hook.result.current.destroy;

		hook.rerender({ url: 'x/cloud.js' });
		expect(hook.result.current.destroy).toBe(destroy);

		hook.unmount();
		expect(viewer.destroyed).toBe(true);
		expect(viewer.destroyCalls).toBe(1);
	});
});

describe('usePotreeStore', () => {
	it('reads a changed selector without resubscribing to a stale one', async () => {
		const { usePotreeStore } = await import('../../src/react/usePotree.js');
		const listeners = new Set<() => void>();
		let state = { a: 1, b: 2 };
		const store = {
			getState: () => state,
			subscribe: (listener: () => void) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
		};

		const { result, rerender } = renderHook(
			({ selector }) => usePotreeStore(store as never, selector),
			{ initialProps: { selector: (s: typeof state) => s.a } }
		);
		expect(result.current).toBe(1);

		state = { a: 3, b: 4 };
		act(() => listeners.forEach((listener) => listener()));
		await waitFor(() => expect(result.current).toBe(3));

		rerender({ selector: (s: typeof state) => s.b });
		expect(result.current).toBe(4);

		state = { a: 3, b: 5 };
		act(() => listeners.forEach((listener) => listener()));
		await waitFor(() => expect(result.current).toBe(5));
	});
});
