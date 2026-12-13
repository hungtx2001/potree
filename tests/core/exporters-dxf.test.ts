import { describe, expect, it } from 'vitest';
import { Exporters } from '../../src/core/tools/Exporters.js';

interface DxfPair {
	code: number;
	value: string;
}

interface DxfEntity {
	type: string;
	pairs: DxfPair[];
}

function first(entity: DxfEntity, code: number): string | undefined {
	return entity.pairs.find((pair) => pair.code === code)?.value;
}

function all(entity: DxfEntity, code: number): string[] {
	return entity.pairs.filter((pair) => pair.code === code).map((pair) => pair.value);
}

/** Independent DXF group-code reader (code/value pairs, one per line). */
function parseDXF(text: string): { pairs: DxfPair[]; sections: Map<string, DxfPair[]>; entities: DxfEntity[] } {
	const lines = text.split('\n');
	if (lines[lines.length - 1] === '') lines.pop();
	expect(lines.length % 2, 'DXF must contain code/value line pairs').toBe(0);

	const pairs: DxfPair[] = [];
	for (let i = 0; i < lines.length; i += 2) {
		const code = Number(lines[i]);
		expect(Number.isInteger(code), `invalid group code '${lines[i]}'`).toBe(true);
		pairs.push({ code, value: lines[i + 1] });
	}

	const sections = new Map<string, DxfPair[]>();
	let currentSection: string | null = null;
	let currentPairs: DxfPair[] = [];
	for (let i = 0; i < pairs.length; i++) {
		const pair = pairs[i];
		if (pair.code === 0 && pair.value === 'SECTION') {
			const namePair = pairs[i + 1];
			expect(namePair.code, 'SECTION must be followed by group code 2').toBe(2);
			currentSection = namePair.value;
			currentPairs = [];
			i++;
			continue;
		}
		if (pair.code === 0 && pair.value === 'ENDSEC') {
			if (currentSection) sections.set(currentSection, currentPairs);
			currentSection = null;
			continue;
		}
		if (currentSection) currentPairs.push(pair);
	}

	const entities: DxfEntity[] = [];
	const entityPairs = sections.get('ENTITIES') ?? [];
	let active: DxfEntity | null = null;
	for (const pair of entityPairs) {
		if (pair.code === 0) {
			if (active) entities.push(active);
			active = { type: pair.value, pairs: [] };
		} else if (active) {
			active.pairs.push(pair);
		}
	}
	if (active) entities.push(active);

	return { pairs, sections, entities };
}

function headerValue(pairs: DxfPair[], variable: string): string | undefined {
	const index = pairs.findIndex((pair) => pair.code === 9 && pair.value === variable);
	if (index === -1) return undefined;
	return pairs[index + 1]?.value;
}

/** Reads the 10/20/30 coordinate triple that follows a header variable. */
function headerVector(pairs: DxfPair[], variable: string): string[] | undefined {
	const index = pairs.findIndex((pair) => pair.code === 9 && pair.value === variable);
	if (index === -1) return undefined;
	const result: string[] = [];
	for (let i = index + 1; i < pairs.length && pairs[i].code !== 9; i++) {
		if (pairs[i].code >= 10 && pairs[i].code <= 30) result.push(pairs[i].value);
	}
	return result;
}

describe('Exporters.toDXF', () => {
	it('writes a valid R12 header with units, extents and a layer table', () => {
		const { pairs, sections, entities } = parseDXF(
			Exporters.toDXF([{ x: 1, y: 2, z: 3 }], { mode: '3d', layerName: 'scan' })
		);

		expect(pairs[0]).toEqual({ code: 999, value: 'DXF created by Potree Universal Exporter' });
		expect(sections.has('HEADER')).toBe(true);
		expect(sections.has('TABLES')).toBe(true);
		expect(sections.has('ENTITIES')).toBe(true);

		const header = sections.get('HEADER')!;
		expect(headerValue(header, '$ACADVER')).toBe('AC1009');
		expect(headerValue(header, '$INSUNITS')).toBe('6');
		expect(headerVector(header, '$EXTMIN')).toEqual(['1.0000', '2.0000', '3.0000']);
		expect(headerVector(header, '$EXTMAX')).toEqual(['1.0000', '2.0000', '3.0000']);

		const tables = sections.get('TABLES')!;
		const layerIndex = tables.findIndex((pair) => pair.code === 0 && pair.value === 'LAYER');
		expect(tables[layerIndex + 1]).toEqual({ code: 2, value: 'SCAN' });
		expect(tables[layerIndex + 2]).toEqual({ code: 70, value: '0' });

		expect(entities).toHaveLength(1);
		expect(entities[0].type).toBe('POINT');
		expect(all(entities[0], 10)).toEqual(['1.0000']);
		expect(all(entities[0], 20)).toEqual(['2.0000']);
		expect(all(entities[0], 30)).toEqual(['3.0000']);
	});

	it('writes a closed 3D polyline with 3D vertex flags and Z elevation', () => {
		const { entities } = parseDXF(
			Exporters.toDXF([
				{
					type: 'Area',
					name: 'roof',
					closed: true,
					points: [
						{ x: 0, y: 0, z: 10 },
						{ x: 4, y: 0, z: 10 },
						{ x: 4, y: 3, z: 12 },
					],
				},
			])
		);

		const polyline = entities.find((entity) => entity.type === 'POLYLINE')!;
		expect(first(polyline, 66)).toBe('1');
		expect(first(polyline, 70)).toBe('9'); // 8 (3D polyline) + 1 (closed)

		const vertices = entities.filter((entity) => entity.type === 'VERTEX');
		expect(vertices).toHaveLength(3);
		for (const vertex of vertices) {
			expect(first(vertex, 8)).toBe('0');
			expect(first(vertex, 70)).toBe('32');
		}
		expect(vertices.map((v) => all(v, 30)[0])).toEqual(['10.0000', '10.0000', '12.0000']);
		expect(entities[entities.length - 1].type).toBe('SEQEND');
	});

	it('writes open polylines without the closed bit', () => {
		const { entities } = parseDXF(
			Exporters.toDXF([
				{
					type: 'Line',
					points: [
						{ x: 0, y: 0, z: 0 },
						{ x: 10, y: 0, z: 1 },
					],
				},
			])
		);
		const polyline = entities.find((entity) => entity.type === 'POLYLINE')!;
		expect(first(polyline, 70)).toBe('8');
	});

	it('maps cross sections to mileage/height in 2D mode with zero elevation', () => {
		const { pairs, sections, entities } = parseDXF(
			Exporters.toDXF(
				[
					{ x: 100, y: 200, z: 5, mileage: 12.5 },
					{ x: 999, y: 999, z: 7, mileage: 13.5 },
				],
				{ mode: '2d' }
			)
		);

		expect(all(entities[0], 10)).toEqual(['12.5000']);
		expect(all(entities[0], 20)).toEqual(['5.0000']);
		expect(all(entities[0], 30)).toEqual(['0.0000']);
		expect(all(entities[1], 10)).toEqual(['13.5000']);

		const header = sections.get('HEADER')!;
		expect(headerVector(header, '$EXTMIN')).toEqual(['12.5000', '5.0000', '0.0000']);
		expect(headerVector(header, '$EXTMAX')).toEqual(['13.5000', '7.0000', '0.0000']);
		expect(pairs.some((pair) => pair.code === 0 && pair.value === 'EOF')).toBe(true);
	});

	it('writes a closed 2D polyline using bit 1 only', () => {
		const { entities } = parseDXF(
			Exporters.toDXF(
				[
					{
						type: 'Area',
						closed: true,
						points: [
							{ x: 0, y: 0, z: 1 },
							{ x: 2, y: 0, z: 1 },
							{ x: 2, y: 0, z: 3 },
						],
					},
				],
				{ mode: '2d' }
			)
		);
		const polyline = entities.find((entity) => entity.type === 'POLYLINE')!;
		expect(first(polyline, 70)).toBe('1');
		// 2D polylines must not set the 3D-polyline vertex flag (32).
		for (const vertex of entities.filter((entity) => entity.type === 'VERTEX')) {
			expect(first(vertex, 70)).toBe('0');
		}
	});

	it('sanitises layer names to the DXF character set and length limit', () => {
		expect(Exporters.sanitizeLayerName('my layer!')).toBe('MY_LAYER_');
		expect(Exporters.sanitizeLayerName('')).toBe('POTREE_DATA');
		const longName = 'A'.repeat(40);
		expect(Exporters.sanitizeLayerName(longName)).toHaveLength(31);
	});

	it('produces a well-formed empty file', () => {
		const { pairs, sections } = parseDXF(Exporters.toDXF([]));
		expect(sections.has('HEADER')).toBe(true);
		expect(headerVector(sections.get('HEADER')!, '$EXTMIN')).toEqual(['0.0000', '0.0000', '0.0000']);
		expect(pairs[pairs.length - 1]).toEqual({ code: 0, value: 'EOF' });
	});

	it('rejects non-finite coordinates instead of writing them', () => {
		expect(() => Exporters.toDXF([{ x: Number.NaN, y: 0, z: 0 }])).toThrow(/non-finite/);
	});
});
