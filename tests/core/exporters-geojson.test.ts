import { describe, expect, it } from 'vitest';
import { Exporters, type GeoJSONOptions } from '../../src/core/tools/Exporters.js';

function assertPosition(position: number[], label: string): void {
	expect(Array.isArray(position), `${label} must be an array`).toBe(true);
	expect(position.length === 2 || position.length === 3, `${label} must have 2 or 3 elements`).toBe(true);
	const [lon, lat] = position;
	expect(lon, `${label} longitude`).toBeGreaterThanOrEqual(-180);
	expect(lon, `${label} longitude`).toBeLessThanOrEqual(180);
	expect(lat, `${label} latitude`).toBeGreaterThanOrEqual(-90);
	expect(lat, `${label} latitude`).toBeLessThanOrEqual(90);
}

/** Independent RFC 7946 grammar check: FeatureCollection of Point, LineString and Polygon. */
function validateGeoJSON(raw: string): { type: string; features: any[] } {
	const parsed = JSON.parse(raw);

	expect(parsed.type).toBe('FeatureCollection');
	expect(Array.isArray(parsed.features)).toBe(true);
	expect(parsed.crs, 'RFC 7946 removed the crs member').toBeUndefined();

	for (const [index, feature] of parsed.features.entries()) {
		expect(feature.type).toBe('Feature');
		expect(feature.geometry).toBeDefined();
		const geometry = feature.geometry;

		if (geometry.type === 'Point') {
			assertPosition(geometry.coordinates, `feature ${index} point`);
		} else if (geometry.type === 'LineString') {
			expect(geometry.coordinates.length).toBeGreaterThanOrEqual(2);
			geometry.coordinates.forEach((p: number[], i: number) => assertPosition(p, `feature ${index} line[${i}]`));
		} else if (geometry.type === 'Polygon') {
			expect(Array.isArray(geometry.coordinates)).toBe(true);
			for (const ring of geometry.coordinates) {
				expect(ring.length).toBeGreaterThanOrEqual(4);
				for (const position of ring) assertPosition(position, `feature ${index} ring`);
				const first = ring[0];
				const last = ring[ring.length - 1];
				expect(first[0]).toBe(last[0]);
				expect(first[1]).toBe(last[1]);
			}
		} else {
			throw new Error(`unexpected geometry type ${geometry.type}`);
		}
	}

	return parsed;
}

function ringSignedArea(ring: number[][]): number {
	let area = 0;
	for (let i = 0; i < ring.length - 1; i++) {
		area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
	}
	return area / 2;
}

const identityTransform = (x: number, y: number, z: number): readonly [number, number, number] => [x, y, z];

describe('Exporters.toGeoJSON (D-10)', () => {
	it('rejects projected scene coordinates when no transform is supplied', () => {
		const measurement = {
			type: 'Line',
			name: 'section',
			points: [
				{ x: 500000, y: 5000000, z: 120 },
				{ x: 500010, y: 5000000, z: 121 },
			],
		};

		expect(() => Exporters.toGeoJSON([measurement])).toThrow(/projected|transform/i);
		expect(() => Exporters.toGeoJSON([measurement], {} as GeoJSONOptions)).toThrow(/transform/i);
	});

	it('emits [longitude, latitude, height] through the injected transform', () => {
		// Fake proj4-compatible converter: UTM-like easting/northing (metres) -> degrees.
		const fakeProj4 = (from: string, to: string) => {
			expect(from).toBe('EPSG:32632');
			expect(to).toBe('WGS84');
			return {
				forward: (coords: number[]) => [coords[0] * 1e-5 + 10, coords[1] * 1e-5 + 45],
			};
		};

		const transform = Exporters.createGeoJSONTransform(fakeProj4, { from: 'EPSG:32632' });
		const geojson = validateGeoJSON(
			Exporters.toGeoJSON(
				[
					{
						type: 'Line',
						name: 'profile',
						points: [
							{ x: 0, y: 0, z: 100 },
							{ x: 100, y: 0, z: 110 },
						],
					},
				],
				{ transform, sourceCrs: 'EPSG:32632' }
			)
		);

		expect(geojson.features).toHaveLength(1);
		const geometry = geojson.features[0].geometry;
		expect(geometry.type).toBe('LineString');
		expect(geometry.coordinates).toEqual([
			[10, 45, 100],
			[10.001, 45, 110],
		]);
		expect(geojson.features[0].properties.sourceCrs).toBe('EPSG:32632');
	});

	it('closes polygon rings and normalises them counter-clockwise', () => {
		// Clockwise in lon/lat order (viewed with north up).
		const clockwise = [
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 1, z: 0 },
			{ x: 1, y: 1, z: 0 },
			{ x: 1, y: 0, z: 0 },
		];

		const geojson = validateGeoJSON(
			Exporters.toGeoJSON([{ type: 'Area', name: 'lot', points: clockwise, closed: true }], { transform: identityTransform })
		);
		const geometry = geojson.features[0].geometry;
		expect(geometry.type).toBe('Polygon');

		const ring: number[][] = geometry.coordinates[0];
		expect(ring).toHaveLength(5);
		expect(ringSignedArea(ring)).toBeGreaterThan(0);
		expect(ring[0]).toEqual(ring[4]);
	});

	it('drops duplicate ring positions and closes explicitly closed measurements', () => {
		const points = [
			{ x: 0, y: 0, z: 0 },
			{ x: 2, y: 0, z: 0 },
			{ x: 2, y: 2, z: 0 },
			{ x: 2, y: 2, z: 0 },
			{ x: 0, y: 0, z: 0 },
		];

		const geojson = validateGeoJSON(
			Exporters.toGeoJSON([{ type: 'Polygon', name: 'square', points }], { transform: identityTransform })
		);
		const ring: number[][] = geojson.features[0].geometry.coordinates[0];
		expect(ring).toEqual([
			[0, 0, 0],
			[2, 0, 0],
			[2, 2, 0],
			[0, 0, 0],
		]);
	});

	it('rounds coordinates to the requested precision and includes ellipsoidal height', () => {
		const geojson = validateGeoJSON(
			Exporters.toGeoJSON(
				[
					{
						type: 'Point',
						name: 'p',
						points: [{ x: 1.123456789012, y: 2.987654321098, z: 33.123456 }],
					},
				],
				{ transform: identityTransform, precision: 7, heightPrecision: 3 }
			)
		);

		expect(geojson.features[0].geometry.coordinates).toEqual([1.1234568, 2.9876543, 33.123]);
	});

	it('rejects transforms that do not return WGS84 degrees', () => {
		const projectedTransform = (x: number, y: number, z: number): readonly [number, number, number] => [x, y, z];

		expect(() =>
			Exporters.toGeoJSON([{ type: 'Point', points: [{ x: 500000, y: 5000000, z: 0 }] }], {
				transform: projectedTransform,
			})
		).toThrow(/WGS84 bounds/);
	});

	it('supports already-geographic input via options.geographic', () => {
		const geojson = validateGeoJSON(
			Exporters.toGeoJSON([{ type: 'Point', name: 'a', points: [{ x: 8.5, y: 47.4, z: 410 }] }], { geographic: true })
		);
		expect(geojson.features[0].geometry.coordinates).toEqual([8.5, 47.4, 410]);
	});

	it('writes measurement labels as projected point features', () => {
		const geojson = validateGeoJSON(
			Exporters.toGeoJSON(
				[
					{
						type: 'Area',
						name: 'roof',
						points: [
							{ x: 0, y: 0, z: 0 },
							{ x: 4, y: 0, z: 0 },
							{ x: 4, y: 3, z: 0 },
						],
						showDistances: true,
						edgeLabels: [{ position: { x: 2, y: 0, z: 0 }, text: '2.00 m' }],
						showArea: true,
						areaLabel: { position: { x: 2, y: 1, z: 0 }, text: '6.0 m²' },
					},
				],
				{ transform: identityTransform }
			)
		);

		expect(geojson.features.map((f) => f.properties)).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ distance: '2.00 m', parent: 'roof' }),
				expect.objectContaining({ area: '6.0 m²', parent: 'roof' }),
			])
		);
	});
});
