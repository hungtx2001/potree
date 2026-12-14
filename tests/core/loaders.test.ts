import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Las } from 'copc';
import { PointCloudEptGeometry } from '../../src/core/octree/PointCloudEptGeometry.js';
import { attributesFromEptSchema } from '../../src/core/loader/attributeMapping.js';
import { lasLazAttributes } from '../../src/core/loader/LasLazLoader.js';
import { ensureLasAttributes } from '../../src/core/loader/attributeMapping.js';
import { applyDecodedAttributes } from '../../src/core/loader/applyDecodedAttributes.js';
import { filterDefines, normalizationUniforms, normalizeFilterRange } from '../../src/core/rendering/attributeCapabilities.js';
import { decodeEpt } from '../../src/workers/ept/decodeEpt.js';
import { decodeEptLazChunk } from '../../src/workers/ept/decodeEptLaz.js';

const ROOT = new URL('../../pointclouds/', import.meta.url);

interface BufferWithPotree {
	potree?: { offset: number; scale: number; range: [number, number] };
}

interface EptJson {
	bounds: number[];
	schema: Array<{ name: string; type: 'signed' | 'unsigned' | 'float'; size: number; scale?: number; offset?: number }>;
	dataType: string;
	span: number;
	boundsConforming: number[];
}

function readJson(url: URL): EptJson {
	return JSON.parse(readFileSync(url, 'utf8')) as EptJson;
}

function readFixture(...parts: string[]): ArrayBuffer {
	const buffer = readFileSync(new URL(parts.join('/'), ROOT));
	const copy = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
	if (!(copy instanceof ArrayBuffer)) throw new Error('fixture is not a plain ArrayBuffer');
	return copy;
}

async function decodeFullLaz(dir: string, mojsMin: number[]) {
	const compressed = readFixture(dir, 'ept-data/0-0-0-0.laz');
	const header = Las.Header.parse(new Uint8Array(compressed));
	const get = async (begin: number, end: number) => new Uint8Array(compressed, begin, end - begin);
	const vlrs = await Las.Vlr.walk(get, header);
	const ebVlr = Las.Vlr.find(vlrs, 'LASF_Spec', 4);
	const eb = ebVlr ? Las.ExtraBytes.parse(await Las.Vlr.fetch(get, ebVlr)) : [];
	const decoded = await decodeEptLazChunk({
		isFullFile: true,
		compressed,
		header,
		eb,
		pointCount: header.pointCount,
		nodemin: mojsMin,
	});
	return { ...decoded, header, eb };
}

describe('EPT geometry attribute table', () => {
	it('is derived from the real ept.json schema', () => {
		const ept = readJson(new URL('lion_takanawa_ept_bin/ept.json', ROOT));
		const geometry = new PointCloudEptGeometry('base', ept);
		const names = geometry.pointAttributes.attributes.map((attribute) => attribute.name);

		expect(names).toContain('classification');
		expect(names).toContain('OriginId');
		expect(names).toContain('ScanAngleRank');
		expect(names).not.toContain('gps-time');
		expect(geometry.pointAttributes.byteSize).toBeGreaterThan(0);
	});
});

describe('applying decoded attributes', () => {
	it('uploads real EPT binary extras and records their range', () => {
		const ept = readJson(new URL('lion_takanawa_ept_bin/ept.json', ROOT));
		const decoded = decodeEpt({
			buffer: readFixture('lion_takanawa_ept_bin', 'ept-data/0-0-0-0.bin'),
			schema: ept.schema,
			mins: ept.bounds.slice(0, 3),
		});
		const geometryTable = new PointCloudEptGeometry('base', ept).pointAttributes;
		const geometry = new THREE.BufferGeometry();

		const applied = applyDecodedAttributes(geometry, decoded.message, geometryTable);
		expect(applied).toContain('OriginId');
		expect(applied).not.toContain('gps-time');

		const origin = geometry.attributes.OriginId as THREE.BufferAttribute;
		const source = new Float32Array(decoded.message.extras!.OriginId);
		expect(origin.count).toBe(decoded.message.numPoints);
		expect(origin.getX(0)).toBe(source[0]);
		const originWithMeta = origin as BufferWithPotree;
		expect(originWithMeta.potree?.range).toEqual(decoded.message.extraRanges!.OriginId);

		const declared = geometryTable.attributes.find((attribute) => attribute.name === 'OriginId')!;
		expect(declared.range).toEqual(decoded.message.extraRanges!.OriginId);
		// Only the extra buffer was applied here; no static filter attribute is bound.
		expect(filterDefines(geometry.attributes)).toEqual([]);
	});

	it('uploads real EPT laszip extras', async () => {
		const ept = readJson(new URL('lion_takanawa_ept_laz/ept.json', ROOT));
		const decoded = await decodeFullLaz('lion_takanawa_ept_laz', ept.bounds.slice(0, 3));
		const geometryTable = new PointCloudEptGeometry('base', ept).pointAttributes;
		const geometry = new THREE.BufferGeometry();

		applyDecodedAttributes(geometry, decoded.message, geometryTable);
		const origin = geometry.attributes.OriginId as THREE.BufferAttribute;
		expect(origin).toBeDefined();
		expect(origin.count).toBe(35091);
		expect(origin.getX(0)).toBe(new Float32Array(decoded.message.extras!.OriginId)[0]);
	});

	it('uploads GPS time declared only by the LAS header (zero-filled fixture)', async () => {
		const ept = readJson(new URL('lion_takanawa_ept_laz_14/ept.json', ROOT));
		const decoded = await decodeFullLaz('lion_takanawa_ept_laz_14', [0, 0, 0]);
		const geometryTable = new PointCloudEptGeometry('base', ept).pointAttributes;
		// LAS 1.4 format 7 carries GPS time although ept.json does not list it.
		ensureLasAttributes(geometryTable, decoded.header.pointDataRecordFormat);
		const geometry = new THREE.BufferGeometry();

		applyDecodedAttributes(geometry, decoded.message, geometryTable);
		const gps = geometry.attributes['gps-time'] as THREE.BufferAttribute;
		expect(gps).toBeDefined();
		const meta = (gps as BufferWithPotree).potree!;
		expect(meta.scale).toBe(1);
		expect(meta.offset).toBeCloseTo(decoded.message.gpsMeta!.offset, 6);

		const declared = geometryTable.attributes.find((attribute) => attribute.name === 'gps-time')!;
		expect(declared.range[0]).toBeCloseTo(decoded.message.gpsMeta!.offset, 6);
		expect(declared.initialRange).toBeDefined();

		expect(filterDefines(geometry.attributes)).toContain('#define clip_gps_enabled');
	});

	it('normalizes uploaded GPS values with known float64 source values', async () => {
		const gpsValues = [1234567890.123456, 1234567890.124456, 1234567890.125456];
		const schema = [
			{ name: 'X', type: 'signed' as const, size: 4 },
			{ name: 'Y', type: 'signed' as const, size: 4 },
			{ name: 'Z', type: 'signed' as const, size: 4 },
			{ name: 'GpsTime', type: 'float' as const, size: 8 },
		];
		const buffer = new ArrayBuffer(20 * gpsValues.length);
		const view = new DataView(buffer);
		gpsValues.forEach((gps, index) => {
			view.setFloat64(index * 20 + 12, gps, true);
		});
		const decoded = decodeEpt({ buffer, schema, mins: [0, 0, 0] });
		const attributes = attributesFromEptSchema(schema);
		const geometry = new THREE.BufferGeometry();
		applyDecodedAttributes(geometry, decoded.message, attributes);

		const gps = geometry.attributes['gps-time'] as THREE.BufferAttribute;
		const declared = attributes.attributes.find((attribute) => attribute.name === 'gps-time')!;
		const meta = (gps as BufferWithPotree).potree!;
		const uniforms = normalizationUniforms(meta, declared.range);
		const absolute = (index: number) => {
			const normalized = (gps.getX(index) + uniforms.offset) * uniforms.scale;
			return declared.range[0] + normalized * (declared.range[1] - declared.range[0]);
		};
		for (let i = 0; i < gpsValues.length; i++) {
			expect(absolute(i)).toBeCloseTo(gpsValues[i], 3);
		}
		expect(normalizeFilterRange([gpsValues[1], gpsValues[2]], declared.range).every(Number.isFinite)).toBe(true);
	});
});

describe('LAS attribute declaration', () => {
	it('does not declare GPS time before a format that carries it is known', () => {
		const attributes = lasLazAttributes();
		expect(attributes.attributes.map((attribute) => attribute.name)).not.toContain('gps-time');
		ensureLasAttributes(attributes, 2);
		expect(attributes.attributes.map((attribute) => attribute.name)).not.toContain('gps-time');
		ensureLasAttributes(attributes, 3);
		expect(attributes.attributes.map((attribute) => attribute.name)).toContain('gps-time');
	});
});
