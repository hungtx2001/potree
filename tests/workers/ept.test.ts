import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Las } from 'copc';
import { decodeEpt } from '../../src/workers/ept/decodeEpt.js';
import { decompressZstd } from '../../src/workers/ept/decompressZstd.js';
import { decodeEptLazChunk, type LasExtraBytes } from '../../src/workers/ept/decodeEptLaz.js';

const BIN_DIR = new URL('../../pointclouds/lion_takanawa_ept_bin/', import.meta.url);
const ZST_DIR = new URL('../../pointclouds/lion_takanawa_ept_zst/', import.meta.url);
const LAZ_DIR = new URL('../../pointclouds/lion_takanawa_ept_laz/', import.meta.url);
const LAZ14_DIR = new URL('../../pointclouds/lion_takanawa_ept_laz_14/', import.meta.url);

interface EptJson {
	bounds: number[];
	schema: Array<{ name: string; type: 'signed' | 'unsigned' | 'float'; size: number; scale?: number; offset?: number }>;
}

function readJson(url: URL): EptJson {
	// Trusted in-repo fixture metadata; parsed once at the test boundary.
	return JSON.parse(readFileSync(url, 'utf8')) as EptJson;
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
	const arrayBuffer = buffer.buffer;
	if (!(arrayBuffer instanceof ArrayBuffer)) throw new Error('Expected a non-shared fixture buffer');
	return arrayBuffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
}

function readNode(dir: URL, name: string): ArrayBuffer {
	return toArrayBuffer(readFileSync(new URL(`ept-data/${name}`, dir)));
}

async function decodeFullLazNode(dir: URL, name: string, mins: number[]) {
	const compressed = readNode(dir, name);
	const bytes = new Uint8Array(compressed);
	const header = Las.Header.parse(bytes);
	const get = async (begin: number, end: number) => new Uint8Array(compressed, begin, end - begin);
	const vlrs = await Las.Vlr.walk(get, header);
	let eb: LasExtraBytes[] = [];
	const ebVlr = Las.Vlr.find(vlrs, 'LASF_Spec', 4);
	if (ebVlr) eb = Las.ExtraBytes.parse(await Las.Vlr.fetch(get, ebVlr));

	return decodeEptLazChunk({
		isFullFile: true,
		compressed,
		header,
		eb,
		pointCount: header.pointCount,
		nodemin: mins,
	});
}

describe('EPT binary decode', () => {
	it('decodes the real .bin root node with schema scale/offset', () => {
		const ept = readJson(new URL('ept.json', BIN_DIR));
		const mins = ept.bounds.slice(0, 3);
		const buffer = readNode(BIN_DIR, '0-0-0-0.bin');

		const { message, transferables } = decodeEpt({ buffer, schema: ept.schema, mins });

		expect(message.numPoints).toBe(35091);
		expect(message.position).toBeInstanceOf(ArrayBuffer);
		expect((message.position as ArrayBuffer).byteLength).toBe(35091 * 3 * 4);
		expect(transferables).toContain(message.position);

		const positions = new Float32Array(message.position as ArrayBuffer);
		expect(positions[0]).toBeCloseTo(4.466, 3);
		expect(positions[1]).toBeCloseTo(3.888, 3);
		expect(positions[2]).toBeCloseTo(6.878, 3);

		const colors = new Uint8Array(message.color as ArrayBuffer);
		expect(colors[0]).toBe(208); // 53248 / 256, 16-bit EPT colors normalized
		expect(colors[3]).toBe(255);

		const intensity = new Float32Array(message.intensity as ArrayBuffer);
		expect(intensity[0]).toBe(54227);
	});
});

describe('EPT zstandard decode', () => {
	it('decompresses the .zst root node and decodes it', async () => {
		const ept = readJson(new URL('ept.json', ZST_DIR));
		const mins = ept.bounds.slice(0, 3);
		const compressed = readNode(ZST_DIR, '0-0-0-0.zst');

		const decompressed = await decompressZstd(new Uint8Array(compressed));
		const pointSize = ept.schema.reduce((sum, dim) => sum + dim.size, 0);
		expect(decompressed.byteLength % pointSize).toBe(0);

		const { message } = decodeEpt({ buffer: decompressed, schema: ept.schema, mins });
		expect(message.numPoints).toBe(decompressed.byteLength / pointSize);
		expect(message.numPoints).toBeGreaterThan(30000);
		expect((message.position as ArrayBuffer).byteLength).toBe(message.numPoints * 12);
	});
});

describe('EPT laszip decode', () => {
	it('decodes the real .laz node (LAS 1.2)', async () => {
		const ept = readJson(new URL('ept.json', LAZ_DIR));
		const mins = ept.bounds.slice(0, 3);
		const { message } = await decodeFullLazNode(LAZ_DIR, '0-0-0-0.laz', mins);

		expect(message.tightBoundingBox.min.length).toBe(3);
		const positions = new Float32Array(message.position);
		expect(positions.length / 3).toBe(35091);
		expect(positions[0]).toBeCloseTo(3.423, 3);
		expect(positions[1]).toBeCloseTo(3.224, 3);
		expect(positions[2]).toBeCloseTo(3.083, 3);

		const colors = new Uint8Array(message.color);
		expect(colors[3]).toBe(255);
		// LAS 1.2 point format 2 has no GPS time dimension.
		const gps = new Float32Array(message.gpsTime);
		expect(gps[0]).toBe(0);
		expect(message.gpsMeta).toEqual({ offset: 0, range: 0 });
	});

	it('decodes the real .laz node written with LAS 1.4 point format 7', async () => {
		const ept = readJson(new URL('ept.json', LAZ14_DIR));
		const mins = ept.bounds.slice(0, 3);
		const header = Las.Header.parse(new Uint8Array(readNode(LAZ14_DIR, '0-0-0-0.laz')));
		expect(header.majorVersion).toBe(1);
		expect(header.minorVersion).toBe(4);
		expect(header.pointDataRecordFormat).toBe(7);

		const { message } = await decodeFullLazNode(LAZ14_DIR, '0-0-0-0.laz', mins);
		expect(message.tightBoundingBox.min.length).toBe(3);
		const positions = new Float32Array(message.position);
		expect(positions.length / 3).toBe(35091);
	});
});
