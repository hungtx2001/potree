import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Copc, Getter } from 'copc';
import { attributesFromEptSchema, attributesFromLasHeader } from '../../src/core/loader/attributeMapping.js';
import { hasNormalAttribute } from '../../src/core/loader/PointAttributes.js';
import type { PointAttributes } from '../../src/core/loader/PointAttributes.js';
import { parseAttributes } from '../../src/core/loader/POCLoader.js';
import { supportsDisplayAttribute } from '../../src/react/FloatingToolbar.js';

function viewerWith(attributes: string[]) {
	const set = new Set(attributes);
	return {
		scene: {
			pointclouds: [
				{
					getAttribute: (name: string) => (set.has(name) ? { name } : undefined),
				},
			],
		},
	};
}

describe('supportsDisplayAttribute', () => {
	it('accepts legacy uppercase attribute names', () => {
		expect(supportsDisplayAttribute(viewerWith(['CLASSIFICATION', 'COLOR_PACKED']), 'classification')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['INTENSITY']), 'intensity')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['RETURN_NUMBER']), 'return_number')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['NORMAL']), 'normal')).toBe(true);
	});

	it('accepts modern lowercase metadata names', () => {
		expect(supportsDisplayAttribute(viewerWith(['classification']), 'classification')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['intensity']), 'intensity')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['return number']), 'return_number')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['return_number']), 'return_number')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['rgba']), 'rgba')).toBe(true);
	});

	it('requires all three NormalX/Y/Z components', () => {
		expect(supportsDisplayAttribute(viewerWith(['NormalX', 'NormalY']), 'normal')).toBe(false);
		expect(supportsDisplayAttribute(viewerWith(['NormalX', 'NormalY', 'NormalZ']), 'normal')).toBe(true);
		expect(supportsDisplayAttribute(viewerWith(['NORMAL_SPHEREMAPPED']), 'normal')).toBe(true);
	});

	it('rejects missing attributes and requires every cloud to support them', () => {
		expect(supportsDisplayAttribute(viewerWith([]), 'classification')).toBe(false);
		const viewer = viewerWith(['classification']);
		viewer.scene.pointclouds.push({ getAttribute: () => undefined });
		expect(supportsDisplayAttribute(viewer, 'classification')).toBe(false);
	});
});

describe('normal capability from real schema/header outputs', () => {
	const ROOT = new URL('../../pointclouds/', import.meta.url);
	const cloudFrom = (attributes: PointAttributes) => ({ getAttributes: () => attributes });

	it('accepts the lowercase normal mapped from a normal-bearing EPT schema', () => {
		const ept = JSON.parse(readFileSync(new URL('lion_takanawa_ept_laz_14/ept.json', ROOT), 'utf8')) as {
			schema: Array<{ name: string; type: string; size: number }>;
		};
		const withoutNormals = attributesFromEptSchema(ept.schema);
		expect(withoutNormals.hasNormals()).toBe(false);
		expect(supportsDisplayAttribute({ scene: { pointclouds: [cloudFrom(withoutNormals)] } }, 'normal')).toBe(false);

		const withNormals = attributesFromEptSchema([
			...ept.schema,
			{ name: 'NormalX', type: 'float', size: 4 },
			{ name: 'NormalY', type: 'float', size: 4 },
			{ name: 'NormalZ', type: 'float', size: 4 },
		]);
		expect(withNormals.attributes.map((attribute) => attribute.name)).toContain('normal');
		expect(withNormals.hasNormals()).toBe(true);
		expect(supportsDisplayAttribute({ scene: { pointclouds: [cloudFrom(withNormals)] } }, 'normal')).toBe(true);
	});

	it('accepts NormalX/Y/Z extra bytes from a COPC header', async () => {
		const copc = await Copc.create(Getter.file(new URL('lion_takanawa.copc.laz', ROOT).pathname));
		const plain = attributesFromLasHeader(copc.header.pointDataRecordFormat, copc.eb ?? []);
		expect(plain.hasNormals()).toBe(false);
		expect(supportsDisplayAttribute({ scene: { pointclouds: [cloudFrom(plain)] } }, 'normal')).toBe(false);

		const normalBytes = [
			...(copc.eb ?? []),
			{ name: 'NormalX', type: 'float' },
			{ name: 'NormalY', type: 'float' },
			{ name: 'NormalZ', type: 'float' },
		];
		const withNormals = attributesFromLasHeader(copc.header.pointDataRecordFormat, normalBytes);
		expect(withNormals.attributes.map((attribute) => attribute.name)).toContain('normal');
		expect(supportsDisplayAttribute({ scene: { pointclouds: [cloudFrom(withNormals)] } }, 'normal')).toBe(true);
	});

	it('keeps the legacy Potree POC normal table working', () => {
		const cloudjs = JSON.parse(readFileSync(new URL('lion_takanawa_normals/cloud.js', ROOT), 'utf8'));
		const attributes = parseAttributes(cloudjs);
		expect(attributes.hasNormals()).toBe(true);
		expect(supportsDisplayAttribute({ scene: { pointclouds: [cloudFrom(attributes)] } }, 'normal')).toBe(true);
	});

	it('requires all three NormalX/Y/Z components', () => {
		expect(hasNormalAttribute(['NormalX', 'NormalY'])).toBe(false);
		expect(hasNormalAttribute(['NormalX', 'NormalY', 'NormalZ'])).toBe(true);
		expect(hasNormalAttribute(['normal'])).toBe(true);
		expect(hasNormalAttribute(['NORMAL_OCT16'])).toBe(true);
	});
});
