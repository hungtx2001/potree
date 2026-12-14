import { describe, expect, it } from 'vitest';
import {
	buildEmbeddedBinaryDecoderSource,
	buildEmbeddedDecoderSource,
} from '../../src/workers/embeddedWorkers.js';

interface FakeWorkerScope {
	onmessage: ((event: { data: unknown }) => void) | null;
	postMessage(message: unknown, transfer?: Transferable[]): void;
}

function runEmbeddedWorker(source: string, input: unknown): unknown {
	const posted: unknown[] = [];
	const scope: FakeWorkerScope = {
		onmessage: null,
		postMessage(message) {
			posted.push(message);
		},
	};
	// new Function is the test seam for the string handed to the Blob constructor.
	const load = new Function('self', source) as (scope: FakeWorkerScope) => void;
	load(scope);
	expect(scope.onmessage).toBeTypeOf('function');
	scope.onmessage?.({ data: input });
	return posted[0];
}

describe('embedded Blob worker sources', () => {
	it('generates the Potree decoder from the shared module and decodes a point', () => {
		const source = buildEmbeddedDecoderSource();
		expect(source).toContain('function decodePotreePoints');

		const buffer = new ArrayBuffer(2 * 12);
		const ints = new Int32Array(buffer);
		ints.set([1, 2, 3, 4, 5, 6]);

		const result = runEmbeddedWorker(source, {
			buffer,
			pointAttributes: {
				attributes: [{ name: 'POSITION_CARTESIAN', type: { name: 'float', size: 4 }, byteSize: 12 }],
				vectors: [],
			},
			scale: { x: 1, y: 1, z: 1 },
			min: { x: 0, y: 0, z: 0 },
			max: { x: 10, y: 10, z: 10 },
			size: { x: 10, y: 10, z: 10 },
			offset: { x: 0, y: 0, z: 0 },
			numPoints: 2,
		}) as { attributeBuffers: Record<string, { buffer: ArrayBuffer }>; density: number };

		const positions = new Float32Array(result.attributeBuffers.POSITION_CARTESIAN.buffer);
		expect(Array.from(positions)).toEqual([1, 2, 3, 4, 5, 6]);
		expect(result.attributeBuffers.INDICES).toBeDefined();
	});

	it('generates the binary decoder from the shared module and decodes legacy floats', () => {
		const source = buildEmbeddedBinaryDecoderSource();
		expect(source).toContain('function decodeBinaryPoints');

		const buffer = new ArrayBuffer(2 * 12);
		new Float32Array(buffer).set([1, 2, 3, 4, 5, 6]);

		const result = runEmbeddedWorker(source, {
			buffer,
			pointAttributes: {
				byteSize: 12,
				attributes: [{ name: 'POSITION_CARTESIAN', type: { name: 'float', size: 4 }, byteSize: 12 }],
				vectors: [],
			},
			version: '1.2',
			offset: [0, 0, 0],
			scale: 1,
		}) as { attributeBuffers: Record<string, { buffer: ArrayBuffer }>; mean: number[] };

		const positions = new Float32Array(result.attributeBuffers.POSITION_CARTESIAN.buffer);
		expect(Array.from(positions)).toEqual([1, 2, 3, 4, 5, 6]);
		expect(result.mean[0]).toBe(2.5);
	});
});
