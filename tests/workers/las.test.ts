import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LASFile, LASLoader } from '../../src/core/loader/LasLazLoader.js';
import { decodeLasPoints } from '../../src/workers/las/decodeLas.js';

const LAS_NODE = new URL('../../pointclouds/lion_takanawa_las/data/r0.las', import.meta.url);

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
	const arrayBuffer = buffer.buffer;
	if (!(arrayBuffer instanceof ArrayBuffer)) throw new Error('Expected a non-shared fixture buffer');
	return arrayBuffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

describe('LAS loader + pure decoder', () => {
	it('reads the LAS header and slices point records', async () => {
		const file = toArrayBuffer(readFileSync(LAS_NODE));
		const loader = new LASLoader(file);
		await loader.open();
		const header = await loader.getHeader();

		expect(header.pointsCount).toBe(5020);
		expect(header.pointsStructSize).toBe(26);
		expect(header.pointsFormatId).toBe(2);
		expect(header.pointsOffset).toBe(227);

		const slice = await loader.readData(10);
		expect(slice.count).toBe(10);
		expect(slice.buffer.byteLength).toBe(10 * 26);
		expect(slice.hasMoreData).toBe(true);

		const { message } = decodeLasPoints({
			buffer: slice.buffer,
			numPoints: slice.count,
			pointSize: header.pointsStructSize,
			pointFormatID: header.pointsFormatId,
			scale: header.scale,
			offset: header.offset,
			mins: [0, 0, 0],
		});

		const positions = new Float32Array(message.position);
		expect(positions[0]).toBeCloseTo(-2.146, 3);
		expect(positions[1]).toBeCloseTo(2.182, 3);
		expect(positions[2]).toBeCloseTo(-2.862, 3);

		const colors = new Uint8Array(message.color);
		expect(colors[0]).toBe(180); // 46080 & 0xffff -> uint16 stored in uint8
		expect(colors[3]).toBe(255);

		const intensities = new Float32Array(message.intensity);
		expect(intensities[0]).toBe(46003);
		const classification = new Uint8Array(message.classification);
		expect(classification[0]).toBe(0);
		const returns = new Uint8Array(message.returnNumber);
		expect(returns[0]).toBe(1);
		const numbersOfReturns = new Uint8Array(message.numberOfReturns);
		expect(numbersOfReturns[0]).toBe(1);
		const sourceIds = new Uint16Array(message.pointSourceID);
		expect(sourceIds[0]).toBe(1);
		const indices = new Uint32Array(message.indices);
		expect(indices[0]).toBe(0);
		expect(indices[9]).toBe(9);

		expect(message.ranges.intensity[0]).toBeLessThanOrEqual(46003);
		expect(message.ranges.intensity[1]).toBeGreaterThanOrEqual(46003);
	});

	it('throws a clear error for LAS 1.4 point formats 6-10', () => {
		expect(() => decodeLasPoints({
			buffer: new ArrayBuffer(36),
			numPoints: 1,
			pointSize: 36,
			pointFormatID: 6,
			scale: [1, 1, 1],
			offset: [0, 0, 0],
			mins: [0, 0, 0],
		})).toThrow(/format 6 is not supported by LASDecoderWorker/);
	});
});
