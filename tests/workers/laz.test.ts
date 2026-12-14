import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Las } from 'copc';
import { LASFile } from '../../src/core/loader/LasLazLoader.js';
import {
	decompressLazFile,
	LazFileSession,
	parseLazHeader,
} from '../../src/workers/las/lazFile.js';

const LAZ_NODE = new URL('../../pointclouds/lion_takanawa_laz/data/r0.laz', import.meta.url);
const LAS_NODE = new URL('../../pointclouds/lion_takanawa_las/data/r0.las', import.meta.url);

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
	const arrayBuffer = buffer.buffer;
	if (!(arrayBuffer instanceof ArrayBuffer)) throw new Error('Expected a non-shared fixture buffer');
	return arrayBuffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

function readFixture(url: URL): ArrayBuffer {
	return toArrayBuffer(readFileSync(url));
}

describe('LAZ full-file protocol (copc Las API)', () => {
	it('parses the real LAZ fixture header', () => {
		const file = readFixture(LAZ_NODE);
		const header = parseLazHeader(new Uint8Array(file));

		expect(header.pointsCount).toBe(5020);
		expect(header.pointsFormatId).toBe(2);
		expect(header.pointsStructSize).toBe(26);
		expect(header.pointsOffset).toBe(327);
		expect(header.scale).toEqual([0.001, 0.001, 0.001]);
		expect(header.offset).toEqual([0, 0, 0]);
		expect(header.versionAsString).toBe('1.2');
	});

	it('decompresses the file and reproduces the first point coordinates', async () => {
		const file = readFixture(LAZ_NODE);
		const raw = await decompressLazFile(new Uint8Array(file));
		expect(raw.byteLength).toBe(5020 * 26);

		const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
		const header = parseLazHeader(new Uint8Array(file));
		const x = view.getInt32(0, true) * header.scale[0] + header.offset[0];
		const y = view.getInt32(4, true) * header.scale[1] + header.offset[1];
		const z = view.getInt32(8, true) * header.scale[2] + header.offset[2];

		expect(x).toBeCloseTo(-2.146, 3);
		expect(y).toBeCloseTo(2.182, 3);
		expect(z).toBeCloseTo(-2.862, 3);
	});

	it('implements open/header/read/close with a read cursor', async () => {
		const session = await LazFileSession.open(readFixture(LAZ_NODE));
		expect(session.getHeader().pointsCount).toBe(5020);

		const first = session.read(10);
		expect(first.count).toBe(10);
		expect(first.buffer.byteLength).toBe(10 * 26);
		expect(first.hasMoreData).toBe(true);

		const rest = session.read(5015);
		expect(rest.count).toBe(5010);
		expect(rest.hasMoreData).toBe(false);

		session.close();
		expect(() => session.read(1)).toThrow(/closed/);
	});

	it('supports strided reads (skip)', async () => {
		const session = await LazFileSession.open(readFixture(LAZ_NODE));
		const result = session.read(100, 10);
		// Legacy worker semantics: read count*skip records, keep every skip-th one.
		expect(result.count).toBe(100);
		expect(result.buffer.byteLength).toBe(100 * 26);
		expect(result.hasMoreData).toBe(true);
	});

	it('rejects unsupported LAS 1.4 point record formats with a clear error', () => {
		const file = new Uint8Array(readFixture(LAZ_NODE).slice(0));
		// pointDataRecordFormat lives at header offset 104.
		file[104] = 9;
		expect(() => Las.Header.parse(file)).not.toThrow();
		expect(() => parseLazHeader(file)).toThrow(/format 9 is not supported.*0-3 and 6-8/);
	});
});

describe('LASFile support boundary', () => {
	it('rejects LAS 1.4 with an actionable message', () => {
		const buffer = readFixture(LAS_NODE);
		new Uint8Array(buffer)[25] = 4; // minor version 1.2 -> 1.4

		expect(() => new LASFile(buffer)).toThrow(/LAS 1.4 is not supported by LASFile/);
	});
});
