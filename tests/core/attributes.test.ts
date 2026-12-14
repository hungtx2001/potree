import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Las } from 'copc';
import { getLazPerf } from '../../src/workers/las/lazPerf.js';
import {
	attributesFromEptSchema,
	attributesFromLasHeader,
	bufferMetadata,
	ensureLasAttributes,
	lasHasGpsTime,
	updateAttributeRange,
} from '../../src/core/loader/attributeMapping.js';
import {
	filterDefines,
	normalizationUniforms,
	normalizeFilterRange,
} from '../../src/core/rendering/attributeCapabilities.js';
import { decodeEpt } from '../../src/workers/ept/decodeEpt.js';
import { decodeEptLazChunk } from '../../src/workers/ept/decodeEptLaz.js';
import { decodeLasPoints } from '../../src/workers/las/decodeLas.js';
import { decodeBinaryPoints } from '../../src/workers/potree/decodeBinaryPoints.js';
import { parseAttributes } from '../../src/core/loader/POCLoader.js';
import { PointAttributes } from '../../src/core/loader/PointAttributes.js';

const ROOT = new URL('../../pointclouds/', import.meta.url);

interface EptJson {
	bounds: number[];
	schema: Array<{ name: string; type: 'signed' | 'unsigned' | 'float'; size: number; scale?: number; offset?: number }>;
	version?: string;
	scale?: number;
	pointAttributes?: string[];
}

function readJson(url: URL): EptJson {
	return JSON.parse(readFileSync(url, 'utf8')) as EptJson;
}

function arrayBuffer(buffer: Buffer): ArrayBuffer {
	const copy = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
	if (!(copy instanceof ArrayBuffer)) throw new Error('fixture buffer is not a plain ArrayBuffer');
	return copy;
}

function readFixture(...parts: string[]): ArrayBuffer {
	return arrayBuffer(readFileSync(new URL(parts.join('/'), ROOT)));
}

function lasViewFor(compressed: ArrayBuffer) {
	const bytes = new Uint8Array(compressed);
	const header = Las.Header.parse(bytes);
	const get = async (begin: number, end: number) => new Uint8Array(compressed, begin, end - begin);
	return { bytes, header, get };
}

describe('metadata to attribute table', () => {
	it('maps the real EPT binary schema, including extra dimensions', () => {
		const ept = readJson(new URL('lion_takanawa_ept_bin/ept.json', ROOT));
		const attributes = attributesFromEptSchema(ept.schema);
		const names = attributes.attributes.map((attribute) => attribute.name);

		expect(names).toContain('POSITION_CARTESIAN');
		expect(names).toContain('rgba');
		expect(names).toContain('classification');
		expect(names).toContain('return number');
		expect(names).toContain('number of returns');
		expect(names).toContain('source id');
		expect(names).toContain('OriginId');
		expect(names).toContain('ScanAngleRank');
		expect(names).not.toContain('gps-time');
		// Standard dimensions are not duplicated as extras.
		expect(names.filter((name) => name === 'classification')).toHaveLength(1);
	});

	it('derives LAS/COPC attributes from the record format and extra bytes', () => {
		const fmt7 = attributesFromLasHeader(7, [{ name: 'OriginId', type: 'unsigned', length: 4 }]);
		const fmt7Names = fmt7.attributes.map((attribute) => attribute.name);
		expect(fmt7Names).toContain('gps-time');
		expect(fmt7Names).toContain('rgba');
		expect(fmt7Names).toContain('OriginId');

		const fmt2 = attributesFromLasHeader(2, []);
		expect(fmt2.attributes.map((attribute) => attribute.name)).not.toContain('gps-time');
		expect(lasHasGpsTime(2)).toBe(false);
		expect(lasHasGpsTime(3)).toBe(true);
	});

	it('only adds GPS/color attributes a LAS payload actually carries', () => {
		const attributes = new PointAttributes();
		ensureLasAttributes(attributes, 2);
		// Format 2 carries color but no GPS time.
		expect(attributes.attributes.map((attribute) => attribute.name)).toEqual(['rgba']);

		ensureLasAttributes(attributes, 3);
		expect(attributes.attributes.map((attribute) => attribute.name)).toEqual(['rgba', 'gps-time']);
	});
});

describe('decoder attributes', () => {
	it('decodes real EPT binary extra bytes (OriginId)', () => {
		const ept = readJson(new URL('lion_takanawa_ept_bin/ept.json', ROOT));
		const buffer = readFixture('lion_takanawa_ept_bin', 'ept-data/0-0-0-0.bin');
		const decoded = decodeEpt({ buffer, schema: ept.schema, mins: ept.bounds.slice(0, 3) });

		expect(decoded.message.extras).toBeDefined();
		expect(decoded.message.extras!.OriginId).toBeInstanceOf(ArrayBuffer);
		const observed = new Float32Array(decoded.message.extras!.OriginId);
		expect(decoded.message.extraRanges!.OriginId[0]).toBeLessThanOrEqual(observed[0]);
		expect(observed.length).toBe(decoded.message.numPoints);

		// Independent read straight from the raw record layout.
		const pointSize = ept.schema.reduce((sum, dim) => sum + dim.size, 0);
		const originOffset = ept.schema
			.slice(0, ept.schema.findIndex((dim) => dim.name === 'OriginId'))
			.reduce((sum, dim) => sum + dim.size, 0);
		const view = new DataView(buffer);
		expect(observed[0]).toBe(view.getUint32(originOffset, true));
		expect(observed[1]).toBe(view.getUint32(pointSize + originOffset, true));
	});

	it('decodes real EPT laszip extra bytes (OriginId) with float64 precision', async () => {
		const compressed = readFixture('lion_takanawa_ept_laz', 'ept-data/0-0-0-0.laz');
		const ept = readJson(new URL('lion_takanawa_ept_laz/ept.json', ROOT));
		const { header, get } = lasViewFor(compressed);
		const vlrs = await Las.Vlr.walk(get, header);
		const ebVlr = Las.Vlr.find(vlrs, 'LASF_Spec', 4);
		const eb = ebVlr ? Las.ExtraBytes.parse(await Las.Vlr.fetch(get, ebVlr)) : [];
		expect(eb.map((entry) => entry.name)).toContain('OriginId');

		const { message } = await decodeEptLazChunk({
			isFullFile: true,
			compressed,
			header,
			eb,
			pointCount: header.pointCount,
			nodemin: ept.bounds.slice(0, 3),
		});

		expect(message.extras!.OriginId).toBeInstanceOf(ArrayBuffer);
		const decoded = new Float32Array(message.extras!.OriginId);
		const raw = await Las.PointData.decompressFile(new Uint8Array(compressed), await lazyLazPerf());
		const view = Las.View.create(raw, header, eb);
		expect(decoded[0]).toBe(view.getter('OriginId')(0));
		expect(message.extraRanges!.OriginId[0]).toBe(Math.min(...Array.from(decoded)));
	});

	it('exposes LAS 1.4 GpsTime from the header even when ept.json omits it', async () => {
		const compressed = readFixture('lion_takanawa_ept_laz_14', 'ept-data/0-0-0-0.laz');
		const { header, get } = lasViewFor(compressed);
		const vlrs = await Las.Vlr.walk(get, header);
		const ebVlr = Las.Vlr.find(vlrs, 'LASF_Spec', 4);
		const eb = ebVlr ? Las.ExtraBytes.parse(await Las.Vlr.fetch(get, ebVlr)) : [];
		expect(header.pointDataRecordFormat).toBe(7);

		const { message } = await decodeEptLazChunk({
			isFullFile: true,
			compressed,
			header,
			eb,
			pointCount: header.pointCount,
			nodemin: [0, 0, 0],
		});

		// The in-repo lion fixture stores a zero-filled GpsTime column, so the
		// decoder path is asserted here and the numeric precision separately.
		expect(message.gpsTime).toBeInstanceOf(ArrayBuffer);
		expect(message.gpsMeta).toEqual({ offset: 0, range: 0 });
		expect(new Float32Array(message.gpsTime).every((value) => value === 0)).toBe(true);
	});

	it('keeps float64 GPS precision in the EPT binary decode path', () => {
		const gpsValues = [1234567890.123456, 1234567890.124456, 1234567890.125456];
		const schema = [
			{ name: 'X', type: 'signed' as const, size: 4 },
			{ name: 'Y', type: 'signed' as const, size: 4 },
			{ name: 'Z', type: 'signed' as const, size: 4 },
			{ name: 'GpsTime', type: 'float' as const, size: 8 },
		];
		const pointSize = 20;
		const buffer = new ArrayBuffer(pointSize * gpsValues.length);
		const view = new DataView(buffer);
		gpsValues.forEach((gps, index) => {
			const base = index * pointSize;
			view.setInt32(base + 0, index * 10, true);
			view.setInt32(base + 4, index * 20, true);
			view.setInt32(base + 8, index * 30, true);
			view.setFloat64(base + 12, gps, true);
		});

		const { message } = decodeEpt({ buffer, schema, mins: [0, 0, 0] });
		expect(message.gpsMeta!.offset).toBeCloseTo(gpsValues[0], 6);
		expect(message.gpsMeta!.range).toBeCloseTo(0.002, 6);
		const decoded = new Float32Array(message.gpsTime!);
		expect(decoded[0]).toBe(0);
		expect(decoded[1] - decoded[0]).toBeCloseTo(0.001, 5);
		const absolute = (index: number) => message.gpsMeta!.offset + decoded[index];
		expect(Math.abs(absolute(1) - gpsValues[1])).toBeLessThan(1e-4);
	});
});

describe('LAS GPS decode', () => {
	function format3Record(gps: number, color = [1, 2, 3]): ArrayBuffer {
		const buffer = new ArrayBuffer(34);
		const view = new DataView(buffer);
		view.setInt32(0, 1000, true);
		view.setInt32(4, 2000, true);
		view.setInt32(8, 3000, true);
		view.setUint16(12, 42, true);
		view.setUint8(14, 0b00001001);
		view.setUint8(15, 2);
		view.setFloat64(20, gps, true);
		view.setUint16(28, color[0], true);
		view.setUint16(30, color[1], true);
		view.setUint16(32, color[2], true);
		return buffer;
	}

	it('reads legacy format 3 GPS doubles and preserves range', () => {
		const gpsValues = [1234567890.123456, 1234567890.124456];
		const buffers = [format3Record(gpsValues[0]), format3Record(gpsValues[1])];
		const combined = new Uint8Array(68);
		combined.set(new Uint8Array(buffers[0]), 0);
		combined.set(new Uint8Array(buffers[1]), 34);

		const { message } = decodeLasPoints({
			buffer: combined.buffer,
			numPoints: 2,
			pointSize: 34,
			pointFormatID: 3,
			scale: [0.001, 0.001, 0.001],
			offset: [0, 0, 0],
			mins: [0, 0, 0],
		});

		expect(message.gpsMeta!.offset).toBeCloseTo(gpsValues[0], 6);
		expect(message.gpsMeta!.range).toBeCloseTo(0.001, 6);
		expect(message.ranges['gps-time'][0]).toBeCloseTo(gpsValues[0], 6);
		const decoded = new Float32Array(message.gpsTime!);
		expect(decoded[0]).toBe(0);
		expect(decoded[1]).toBeCloseTo(0.001, 5);
		// Color was read from its own offset, not the GPS double.
		const colors = new Uint8Array(message.color);
		expect(Array.from(colors.slice(0, 4))).toEqual([1, 2, 3, 255]);
	});

	it('does not emit GPS time for a format without it', () => {
		const buffer = new ArrayBuffer(26);
		const { message } = decodeLasPoints({
			buffer,
			numPoints: 1,
			pointSize: 26,
			pointFormatID: 2,
			scale: [0.001, 0.001, 0.001],
			offset: [0, 0, 0],
			mins: [0, 0, 0],
		});
		expect(message.gpsTime).toBeUndefined();
		expect(message.ranges['gps-time']).toBeUndefined();
	});
});

describe('real Potree binary normals', () => {
	it('decodes the lion_takanawa_normals fixture to unit-length normals', () => {
		const cloud = readJson(new URL('lion_takanawa_normals/cloud.js', ROOT));
		const pointAttributes = parseAttributes(cloud);
		if (!cloud.version || cloud.scale === undefined) throw new Error('fixture metadata missing version/scale');
		const buffer = readFixture('lion_takanawa_normals', 'data/r/r.bin');

		expect(pointAttributes.hasNormals()).toBe(true);
		const decoded = decodeBinaryPoints({
			buffer,
			pointAttributes,
			version: cloud.version,
			offset: [0, 0, 0],
			scale: cloud.scale,
		});

		const normals = decoded.message.attributeBuffers.NORMAL_OCT16;
		expect(normals).toBeDefined();
		const values = new Float32Array(normals.buffer);
		const pointCount = decoded.message.attributeBuffers.POSITION_CARTESIAN.buffer.byteLength / 12;
		expect(values.length).toBe(pointCount * 3);
		let nonZero = 0;
		for (let i = 0; i < Math.min(values.length, 3000); i += 3) {
			const length = Math.hypot(values[i], values[i + 1], values[i + 2]);
			if (length > 0.5) nonZero++;
			expect(length).toBeCloseTo(1, 2);
		}
		expect(nonZero).toBeGreaterThan(900);
	});
});

describe('filter capabilities', () => {
	it('claims only the filters whose attribute is bound', () => {
		expect(filterDefines({})).toEqual([]);
		expect(filterDefines({ classification: {} })).toEqual(['#define has_classification']);

		const modern = filterDefines({
			classification: {},
			returnNumber: {},
			numberOfReturns: {},
			pointSourceId: {},
			'gps-time': {},
		});
		expect(modern).toContain('#define clip_return_number_enabled');
		expect(modern).toContain('#define clip_number_of_returns_enabled');
		expect(modern).toContain('#define clip_point_source_id_enabled');
		expect(modern).toContain('#define clip_gps_enabled');

		const legacy = filterDefines({ 'return number': {}, 'number of returns': {}, 'source id': {} });
		expect(legacy).toEqual([
			'#define clip_return_number_enabled',
			'#define clip_number_of_returns_enabled',
			'#define clip_point_source_id_enabled',
		]);
	});

	it('normalizes node-relative GPS values against the dataset range', () => {
		// buffer = absolute - 100, dataset 100..200
		const metadata = { offset: 100, scale: 1 };
		const uniforms = normalizationUniforms(metadata, [100, 200]);
		const value = (absolute: number) => (absolute - 100 + uniforms.offset) * uniforms.scale;
		expect(value(100)).toBeCloseTo(0, 6);
		expect(value(150)).toBeCloseTo(0.5, 6);
		expect(value(200)).toBeCloseTo(1, 6);

		expect(normalizeFilterRange([125, 175], [100, 200])).toEqual([0.25, 0.75]);
		expect(normalizeFilterRange([-Infinity, Infinity], [100, 200])).toEqual([-Infinity, Infinity]);
	});

	it('tracks range aggregation and keeps initialRange immutable', () => {
		const attributes = attributesFromEptSchema([
			{ name: 'X', type: 'signed', size: 4, scale: 0.001 },
			{ name: 'Y', type: 'signed', size: 4, scale: 0.001 },
			{ name: 'Z', type: 'signed', size: 4, scale: 0.001 },
			{ name: 'Intensity', type: 'unsigned', size: 2 },
		]);
		updateAttributeRange(attributes, 'intensity', [10, 20]);
		const initial = attributes.attributes.find((attribute) => attribute.name === 'intensity')!.initialRange;
		updateAttributeRange(attributes, 'intensity', [0, 40]);
		const attribute = attributes.attributes.find((candidate) => candidate.name === 'intensity')!;
		expect(attribute.range).toEqual([0, 40]);
		expect(attribute.initialRange).toEqual([10, 20]);
		expect(initial).toEqual([10, 20]);

		const metadata = bufferMetadata([0, 40], 0);
		expect(metadata.offset).toBe(0);
		expect(metadata.scale).toBeCloseTo(1 / 40, 8);
	});
});

function lazyLazPerf() {
	return getLazPerf();
}
