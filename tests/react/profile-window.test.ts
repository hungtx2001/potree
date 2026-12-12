// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as Three from 'three';
import { Box3 } from 'three';

vi.mock('three', async (importOriginal) => {
	const actual = await importOriginal<typeof Three>();
	const { FakeWebGLRenderer } = await import('./fake-three.js');
	return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

import { ProfileWindow } from '../../src/viewer/profile.js';

function blobText(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsText(blob);
	});
}

function blobBytes(blob: Blob): Promise<Uint8Array> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
		reader.onerror = () => reject(reader.error);
		reader.readAsArrayBuffer(blob);
	});
}

function makeViewer(container: HTMLElement) {
	return {
		renderArea: container,
		renderer: { domElement: document.createElement('canvas') },
		scene: null,
		addEventListener: () => {},
		removeEventListener: () => {},
		hasEventListener: () => false,
	};
}

function makeExportWindow() {
	const pointcloud = {
		position: { x: 10, y: 20, z: 30 },
		name: 'profile-cloud',
	};
	const pointSet = {
		numPoints: 2,
		boundingBox: new Box3(),
		data: {
			position: new Float64Array([1, 2, 3, 4, 5, 6]),
			mileage: new Float64Array([0, 10]),
			intensity: new Uint16Array([100, 200]),
			classification: new Uint8Array([2, 6]),
		},
	};
	const profile = Object.create(ProfileWindow.prototype) as InstanceType<typeof ProfileWindow>;
	profile.pointclouds = new Map([[pointcloud, { points: [pointSet] }]]);
	return { profile, pointcloud, pointSet };
}

afterEach(() => {
	document.body.replaceChildren();
});

describe('ProfileWindow DOM', () => {
	it('creates its own scoped subtree inside the viewer container when none is supplied', () => {
		const container = document.createElement('div');
		document.body.appendChild(container);
		const windowRc = new ProfileWindow(makeViewer(container) as never);

		const root = container.querySelector('.potree-profile-window');
		expect(root).not.toBeNull();
		expect(container.querySelector('.potree-profile-canvas')).not.toBeNull();
		expect(container.querySelector('.potree-profile-svg')).not.toBeNull();
		expect(container.querySelector('[data-potree-profile-action="close"]')).not.toBeNull();
		expect(container.querySelector('[data-potree-profile-action="dxf2d"]')).not.toBeNull();
		expect(container.querySelector('#profile_window')).toBeNull();

		windowRc.destroy();
		expect(container.querySelector('.potree-profile-window')).toBeNull();
		expect(container.querySelectorAll('canvas')).toHaveLength(0);
	});

	it('adopts a supplied container and only removes the nodes it injected', () => {
		const container = document.createElement('div');
		const supplied = document.createElement('div');
		supplied.className = 'consumer-profile';
		container.appendChild(supplied);
		document.body.appendChild(container);

		const windowRc = new ProfileWindow(makeViewer(container) as never, supplied);
		expect(supplied.querySelector('[data-potree-profile="canvas"]')).not.toBeNull();
		expect(supplied.querySelector('[data-potree-profile-action="close"]')).not.toBeNull();

		windowRc.destroy();
		expect(supplied.isConnected).toBe(true);
		expect(supplied.children.length).toBe(0);
	});

	it('toggles visibility through viewer state and removes listeners on destroy', () => {
		const container = document.createElement('div');
		document.body.appendChild(container);
		const windowRc = new ProfileWindow(makeViewer(container) as never);
		const root = container.querySelector('.potree-profile-window') as HTMLElement;

		expect(root.style.display).toBe('none');
		windowRc.show();
		expect(root.style.display).toBe('block');
		expect(windowRc.enabled).toBe(true);
		windowRc.hide();
		expect(root.style.display).toBe('none');
		expect(windowRc.enabled).toBe(false);

		const render = vi.spyOn(windowRc, 'render');
		windowRc.destroy();
		window.dispatchEvent(new Event('resize'));
		expect(render).not.toHaveBeenCalled();
		expect(() => windowRc.destroy()).not.toThrow();
	});
});

describe('ProfileWindow export data path', () => {
	it('exports profile points as DXF, CSV and LAS', async () => {
		const { profile } = makeExportWindow();

		const dxf3d = await blobText(profile.exportDXF(false));
		expect(dxf3d).toContain('0\nSECTION');
		expect(dxf3d).toContain('POINT');

		const dxf2d = await blobText(profile.exportDXF(true));
		// 2D mode writes chainage (mileage) as X.
		expect(dxf2d).toContain('10\n0.0000');
		expect(dxf2d).toContain('10\n10.0000');

		const csv = await blobText(profile.exportCSV());
		expect(csv.split('\r\n')[0]).toBe('Mileage,X,Y,Z,Intensity,Classification');
		expect(csv).toContain('11.000,22.000,33.000');

		const las = await blobBytes(profile.exportLAS());
		expect(String.fromCharCode(...las.slice(0, 4))).toBe('LASF');
	});

	it('keeps source coordinates for 3D export and offsets only when requested', () => {
		const { profile, pointcloud, pointSet } = makeExportWindow();

		const local = profile.toExportablePoints(profile.getProfilePoints(false));
		expect(local[0]).toMatchObject({ x: 1, y: 2, z: 33, mileage: 0, intensity: 100, classification: 2 });

		const world = profile.toExportablePoints(profile.getProfilePoints(true));
		expect(world[1].x).toBe(4 + pointcloud.position.x);
		expect(world[1].y).toBe(5 + pointcloud.position.y);
		expect(world[1].z).toBe(6 + pointcloud.position.z);
		expect(pointSet.data.position).toEqual(new Float64Array([1, 2, 3, 4, 5, 6]));
	});
});
