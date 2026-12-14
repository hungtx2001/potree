import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import proj4 from 'proj4';
import { Utils } from '../../src/core/utils/Utils.js';
import { Exporters } from '../../src/core/tools/Exporters.js';
import {
	computeCesiumCameraFrame,
	flyToCameraHeight,
	headingPitchBetween,
	verticalFovDegrees,
	type CesiumEllipsoidLike,
	type CesiumProjection,
} from '../../src/core/navigation/CesiumControls.js';

const DEG = 180 / Math.PI;

// Reference values from an independent Snyder transverse-Mercator series (k0 = 0.9996,
// GRS80/WGS84 ellipsoid) evaluated at the zone-32 central meridian.
const UTM32_REFERENCES = [
	{ lon: 9, lat: 0, easting: 500000, northing: 0 },
	{ lon: 9, lat: 50, easting: 500000, northing: 5538630.703274095 },
	{ lon: 8.9, lat: 50, easting: 492833.29309618, northing: 5538635.494219085 },
	{ lon: 10.5, lat: 50, easting: 607498.493361471, northing: 5539708.757186151 },
];

describe('UTM/WGS84 CRS conversion (proj4)', () => {
	it.each(UTM32_REFERENCES)('WGS84 ($lon, $lat) -> EPSG:32632', ({ lon, lat, easting, northing }) => {
		const [x, y] = proj4('WGS84', 'EPSG:32632', [lon, lat]);
		// Proj4 uses the full series; the reference above truncates A^6. 2 mm covers that.
		expect(x).toBeCloseTo(easting, 2);
		expect(y).toBeCloseTo(northing, 2);
	});

	it('round-trips a UTM control point back to WGS84 within 1e-9 degrees', () => {
		const [lon, lat] = proj4('EPSG:32632', 'WGS84', [500000, 5538630.703274095]);
		expect(lon).toBeCloseTo(9, 9);
		expect(lat).toBeCloseTo(50, 8);
		// Round-trip through proj4 again is numerically identical to the source metres.
		const [x, y] = proj4('WGS84', 'EPSG:32632', [lon, lat]);
		expect(x).toBeCloseTo(500000, 6);
		expect(y).toBeCloseTo(5538630.703274095, 6);
	});

	it('converts scene metres to WGS84 through Exporters.createGeoJSONTransform', () => {
		const transform = Exporters.createGeoJSONTransform(proj4, { from: 'EPSG:32632' });
		const [lon, lat, height] = transform(500000, 5538630, 123.5);

		expect(lon).toBeCloseTo(9, 9);
		expect(lat).toBeCloseTo(50, 4);
		expect(height).toBe(123.5);

		const [x, y] = proj4('WGS84', 'EPSG:32632', [lon, lat]);
		expect(Math.hypot(x - 500000, y - 5538630)).toBeLessThan(0.001);
	});

	it('writes a GeoJSON point in RFC 7946 lon/lat/height order', () => {
		const transform = Exporters.createGeoJSONTransform(proj4, { from: 'EPSG:32632' });
		const parsed = JSON.parse(
			Exporters.toGeoJSON(
				[{ type: 'Point', name: 'control', points: [{ x: 500000, y: 5538630, z: 42 }] }],
				{ transform, precision: 9 }
			)
		);

		const coordinates = parsed.features[0].geometry.coordinates;
		expect(coordinates[0]).toBeCloseTo(9, 9);
		expect(coordinates[1]).toBeCloseTo(49.999993678, 8);
		expect(coordinates[2]).toBe(42);
	});

	it('computes true-north vectors and azimuths in a projected CRS', () => {
		const p1 = new THREE.Vector3(500000, 5538630, 100);
		const northVec = Utils.getNorthVec(p1, 100, 'EPSG:32632');

		expect(Math.abs(northVec.x)).toBeLessThan(0.01);
		expect(northVec.y).toBeCloseTo(100, 1);
		expect(northVec.z).toBe(0);

		expect(Utils.computeAzimuth(p1, p1.clone().add(northVec), 'EPSG:32632')).toBeCloseTo(0, 6);

		const gridEast = new THREE.Vector3(500100, 5538630, 100);
		// Grid east differs from true east by the meridian convergence at 50°N.
		expect(Utils.computeAzimuth(p1, gridEast, 'EPSG:32632') * DEG).toBeCloseTo(90.00034, 4);
	});
});

describe('Cesium camera synchronization math', () => {
	it.each([
		{ frustum: { fovy: Math.PI / 3 }, expected: 60 },
		{ frustum: { fov: Math.PI / 2, aspectRatio: 2 }, expected: 53.13010235415598 },
		// Portrait: Cesium defines `fov` as the vertical FOV when height exceeds width.
		{ frustum: { fov: Math.PI / 2, aspectRatio: 0.5 }, expected: 90 },
	])('verticalFovDegrees($frustum) = $expected°', ({ frustum, expected }) => {
		expect(verticalFovDegrees(frustum)).toBeCloseTo(expected, 9);
	});

	it('rejects degenerate vertical FOVs', () => {
		expect(verticalFovDegrees(null)).toBeNull();
		expect(verticalFovDegrees({})).toBeNull();
		expect(verticalFovDegrees({ fovy: 0 })).toBeNull();
		expect(verticalFovDegrees({ fovy: Math.PI })).toBeNull();
	});

	it('heading is clockwise from north and wraps across the antimeridian', () => {
		const north = headingPitchBetween([9, 50, 0], [9, 50.001, 0]);
		expect(north.heading).toBeCloseTo(0, 12);

		const east = headingPitchBetween([9, 50, 0], [9.001, 50, 0]);
		expect(east.heading).toBeCloseTo(Math.PI / 2, 12);

		const west = headingPitchBetween([9, 50, 0], [8.999, 50, 0]);
		expect(west.heading).toBeCloseTo(-Math.PI / 2, 12);

		const across = headingPitchBetween([179.9, 0, 0], [-179.9, 0, 0]);
		expect(across.heading).toBeCloseTo(Math.PI / 2, 12);
	});

	it('pitch uses metres for both horizontal and vertical offsets', () => {
		// 0.001° of latitude is ~111.2 m; 100 m of rise gives atan2(100, 111.2).
		const metresPerDegree = (Math.PI / 180) * 6378137;
		const { pitch } = headingPitchBetween([9, 50, 100], [9, 50.001, 200]);
		const expected = Math.atan2(100, 0.001 * metresPerDegree);
		expect(pitch).toBeCloseTo(expected, 10);
		expect(pitch * DEG).toBeGreaterThan(40);
		expect(pitch * DEG).toBeLessThan(45);
	});

	it('fits a horizontal extent to the vertical FOV', () => {
		expect(flyToCameraHeight(100, 60)).toBeCloseTo(50 / Math.tan(Math.PI / 6), 12);
		expect(flyToCameraHeight(100, 90)).toBeCloseTo(50, 12);
		// A non-positive FOV falls back to the 60° default.
		expect(flyToCameraHeight(100, 0)).toBeCloseTo(50 / Math.tan(Math.PI / 6), 12);
		expect(flyToCameraHeight(0, 60)).toBe(1);
	});

	it('projects a Cesium pose into scene coordinates without drift', () => {
		const ellipsoid = {
			cartesianToCartographic: (cartesian: { x: number; y: number; z: number }) => ({
				// The camera helper converts radians to degrees before calling toScene.
				longitude: ((cartesian.x / 1e5) * Math.PI) / 180,
				latitude: ((cartesian.y / 1e5) * Math.PI) / 180,
				height: cartesian.z,
			}),
		} satisfies CesiumEllipsoidLike;

		const projection = {
			toMap: { forward: ([lon, lat]: [number, number]) => [lon, lat] as [number, number] },
			toScene: { forward: ([lon, lat]: [number, number]) => [lon * 1e5, lat * 1e5] as [number, number] },
		} satisfies CesiumProjection;

		const frame = computeCesiumCameraFrame(
			{
				positionWC: { x: 100000, y: 200000, z: 500 },
				directionWC: { x: 1, y: 0, z: 0 },
				upWC: { x: 0, y: 0, z: 1 },
			},
			ellipsoid,
			projection,
			{ lookDistance: 100 }
		);

		expect(frame).not.toBeNull();
		expect(frame!.position).toEqual([100000, 200000, 500]);
		expect(frame!.target[0]).toBeCloseTo(100100, 9);
		expect(frame!.target[1]).toBeCloseTo(200000, 9);
		expect(frame!.target[2]).toBeCloseTo(500, 9);
		expect(frame!.up[2]).toBeCloseTo(600, 9);
		expect(frame!.yaw).toBeCloseTo(-Math.PI / 2, 12);
		expect(frame!.pitch).toBeCloseTo(0, 12);
		expect(frame!.radius).toBe(500);
	});

	it('returns null when the projection cannot convert a pose', () => {
		const ellipsoid = {
			cartesianToCartographic: () => ({ longitude: 0, latitude: 0, height: 0 }),
		} satisfies CesiumEllipsoidLike;
		const projection = {
			toMap: { forward: ([lon, lat]: [number, number]) => [lon, lat] as [number, number] },
			toScene: { forward: () => null },
		} satisfies CesiumProjection;

		const frame = computeCesiumCameraFrame(
			{
				positionWC: { x: 1, y: 2, z: 3 },
				directionWC: { x: 0, y: 1, z: 0 },
				upWC: { x: 0, y: 0, z: 1 },
			},
			ellipsoid,
			projection
		);
		expect(frame).toBeNull();
	});
});
