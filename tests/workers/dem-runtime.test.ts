import { describe, expect, it } from 'vitest';
import { computeDem } from '../../src/workers/dem/computeDem.js';
import { runtime } from '../../src/core/runtime/runtime.js';

describe('DEM worker math', () => {
	it('rasterizes points into a 64x64 float grid at the last write per cell', () => {
		const position = new Float32Array([1, 1, 5, 0.5, 0.5, 1]);
		const { dem } = computeDem({ boundingBox: { min: [0, 0, 0], max: [2, 2, 2] }, position });

		expect(dem.width).toBe(64);
		expect(dem.height).toBe(64);
		const data = new Float32Array(dem.data);
		expect(data[2080]).toBe(5); // ix=32, iy=32
		expect(data[1040]).toBe(1); // ix=16, iy=16
		expect(data[0]).toBe(-Infinity);
	});
});

describe('runtime worker registry', () => {
	it('is import-safe in Node and fails explicitly for unregistered workers', () => {
		expect(runtime.resourcePath.endsWith('/resources')).toBe(true);
		expect(runtime.resourcePath).not.toMatch(/\/dist\/resources$/);
		expect(() => runtime.workerPool.getWorker('EptBinaryDecoderWorker')).toThrow(
			/not registered.*registerWorkerFactory/,
		);
	});
});
