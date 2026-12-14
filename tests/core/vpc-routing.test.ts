import { describe, expect, it, vi } from 'vitest';

const arena = vi.hoisted(() => ({
	load: vi.fn(),
}));

vi.mock('../../src/core/arena4d/PointCloudArena4DGeometry.js', () => ({
	PointCloudArena4DGeometry: { load: arena.load },
}));

vi.mock('../../src/core/arena4d/PointCloudArena4D.js', () => ({
	PointCloudArena4D: class {
		name = '';
		material = { elevationRange: [0, 0] as [number, number] };
		constructor(public geometry: unknown) {}
	},
}));

import { loadPointCloud } from '../../src/core/index.js';

describe('loadPointCloud Arena4D routing', () => {
	it('loads a .vpc dataset through the Arena4D geometry loader', async () => {
		arena.load.mockImplementationOnce((_url: string, callback: (geometry: unknown) => void) => callback({}));

		const result = await loadPointCloud('https://example.test/scan.vpc', 'Arena');

		expect(arena.load).toHaveBeenCalledWith('https://example.test/scan.vpc', expect.any(Function));
		expect(result.type).toBe('pointcloud_loaded');
		expect(result.pointcloud?.name).toBe('Arena');
		// The Arena4D cloud must not be rewrapped as an octree point cloud.
		expect(result.pointcloud).toHaveProperty('geometry', {});
	});

	it('rejects when the Arena4D geometry cannot be loaded', async () => {
		arena.load.mockImplementationOnce((_url: string, callback: (geometry: unknown) => void) => callback(null));

		await expect(loadPointCloud('https://example.test/missing.vpc')).rejects.toThrow(/Failed to load point cloud/);
	});
});
