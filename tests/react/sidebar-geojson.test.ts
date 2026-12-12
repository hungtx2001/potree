import { describe, expect, it, vi } from 'vitest';
import proj4 from 'proj4';
import { Exporters } from '../../src/core/tools/Exporters.js';

const UTM32 = '+proj=utm +zone=32 +datum=WGS84 +units=m +no_defs';

describe('sidebar GeoJSON export', () => {
	it('uses an injected scene CRS transform and records sourceCrs', () => {
		const measurement = {
			type: 'Distance',
			name: 'edge',
			points: [
				{ x: 500000, y: 5000000, z: 100 },
				{ x: 500100, y: 5000000, z: 100 },
			],
		};

		const json = Exporters.toGeoJSON([measurement], {
			transform: Exporters.createGeoJSONTransform(proj4, { from: UTM32 }),
			sourceCrs: UTM32,
		});
		const geo = JSON.parse(json);
		expect(geo.type).toBe('FeatureCollection');
		const [lon, lat, height] = geo.features[0].geometry.coordinates[0];
		expect(lon).toBeCloseTo(9, 3);
		expect(lat).toBeCloseTo(45.1535, 3);
		expect(height).toBeCloseTo(100, 3);
		expect(geo.features[0].properties.sourceCrs).toBe(UTM32);
	});

	it('refuses projected coordinates without a transform', () => {
		const measurement = { type: 'Distance', points: [{ x: 500000, y: 5000000, z: 100 }] };
		expect(() => Exporters.toGeoJSON([measurement])).toThrow(/projected/);
	});

	it('passes the viewer CRS to proj4 unchanged (no hardcoded EPSG)', () => {
		const proj4Mock = vi.fn(() => ({ forward: (coords: number[]) => [coords[0], coords[1]] }));
		const transform = Exporters.createGeoJSONTransform(proj4Mock as never, {
			from: 'EPSG:32632',
		});
		transform(1, 2, 3);
		expect(proj4Mock).toHaveBeenCalledWith('EPSG:32632', 'WGS84');
	});
});
