import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Measure } from '../../src/core/tools/Measure.js';
import { MeasurementEngine } from '../../src/core/tools/MeasurementEngine.js';
import { BoxVolume, SphereVolume } from '../../src/core/tools/Volume.js';
import { Utils } from '../../src/core/utils/Utils.js';

const vec = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function measureOf(points: [number, number, number][], closed = false): Measure {
	const measure = new Measure();
	for (const [x, y, z] of points) measure.addMarker(new THREE.Vector3(x, y, z));
	measure.closed = closed;
	return measure;
}

describe('Measure numeric parity with origin/feature/webodm-sync src/utils/Measure.js', () => {
	// Reference: `getTotalDistance()` sums `position.distanceTo` between consecutive points and,
	// when closed, adds the closing segment.
	it.each([
		{
			name: 'two points (3-4-0 triangle)',
			points: [[0, 0, 0], [3, 4, 0]],
			closed: false,
			expected: 5,
		},
		{
			name: 'open square side 10',
			points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]],
			closed: false,
			expected: 30,
		},
		{
			name: 'closed square side 10',
			points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]],
			closed: true,
			expected: 40,
		},
	])('getTotalDistance: $name', ({ points, closed, expected }) => {
		const measure = measureOf(points as [number, number, number][], closed);
		expect(measure.getTotalDistance()).toBeCloseTo(expected, 12);
	});

	// Reference: `getAngleBetweenLines()` uses `Vector3.angleTo` after guarding a zero denominator.
	it.each([
		{ a: [1, 0, 0], corner: [0, 0, 0], c: [0, 1, 0], expected: Math.PI / 2 },
		{ a: [1, 0, 0], corner: [0, 0, 0], c: [-1, 0, 0], expected: Math.PI },
		{ a: [0, 1, 0], corner: [0, 0, 0], c: [0, 1, 0], expected: 0 },
	])('getAngle: $a -> $corner -> $c', ({ a, corner, c, expected }) => {
		const measure = new Measure();
		measure.addMarker(vec(a[0], a[1], a[2]));
		measure.addMarker(vec(corner[0], corner[1], corner[2]));
		measure.addMarker(vec(c[0], c[1], c[2]));

		expect(measure.getAngle(1)).toBeCloseTo(expected, 12);
	});

	it('getAngle returns 0 for fewer than three points', () => {
		const measure = measureOf([[0, 0, 0], [1, 0, 0]]);
		expect(measure.getAngle(0)).toBe(0);
	});

	// Reference: `getArea()` sums cross products of the triangle fan around points[0] (3D, not the
	// x/y projection). The non-planar case below differs from a naive shoelace-on-xy implementation.
	it.each([
		{
			name: 'flat 10x10 square',
			points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]],
			expected: 100,
		},
		{
			name: 'parallelogram on the y=z plane',
			points: [[0, 0, 0], [10, 0, 0], [10, 10, 10], [0, 10, 10]],
			// |AB x AD| = |(10,0,0) x (0,10,10)| = sqrt(0 + 100^2 + 100^2)
			expected: 100 * Math.SQRT2,
		},
		{
			name: 'non-planar quad',
			points: [[0, 0, 0], [10, 0, 0], [10, 10, 5], [0, 10, 5]],
			// Fan sum = 2 x area -> area = sqrt(12500) for this twisted quad.
			expected: Math.sqrt(12500),
		},
	])('getArea: $name', ({ points, expected }) => {
		const measure = measureOf(points as [number, number, number][], true);
		expect(measure.getArea()).toBeCloseTo(expected, 10);
	});

	it('getArea returns 0 for fewer than three points', () => {
		expect(measureOf([[0, 0, 0], [1, 0, 0]]).getArea()).toBe(0);
	});

	// Reference: `getPerpendicularDistance()` = |(points[1] - points[0]) · normal|.
	it.each([
		{ normal: [0, 0, 1], expected: 5 },
		{ normal: [0, 0, -1], expected: 5 },
		{ normal: [Math.SQRT1_2, Math.SQRT1_2, 0], expected: 7 * Math.SQRT1_2 },
	])('getPerpendicularDistance with normal $normal', ({ normal, expected }) => {
		const measure = measureOf([[0, 0, 0], [3, 4, 5]]);
		expect(measure.getPerpendicularDistance()).toBe(0);
		measure.setNormal(vec(normal[0], normal[1], normal[2]));
		expect(measure.getPerpendicularDistance()).toBeCloseTo(expected, 12);
		expect(measure.normalAt?.equals(vec(0, 0, 0))).toBe(true);
	});

	it('updates marker spheres so point picking can hit them', () => {
		const measure = measureOf([[0, 0, 0], [0, 0, 5]]);

		expect(measure.spheres[0].position.toArray()).toEqual([0, 0, 0]);
		expect(measure.spheres[1].position.toArray()).toEqual([0, 0, 5]);

		// three raycasts against matrixWorld, which the render loop normally refreshes.
		measure.updateMatrixWorld(true);

		const raycaster = new THREE.Raycaster(vec(0, 0, 10), vec(0, 0, -1));
		const intersects: THREE.Intersection[] = [];
		measure.raycast(raycaster, intersects);

		expect(intersects.length).toBe(2);
		expect(intersects[0].distance).toBeLessThan(intersects[1].distance);
		// Measure.raycast() recomputes distances from the hit point (reference behaviour).
		for (const hit of intersects) {
			expect(hit.distance).toBeCloseTo(raycaster.ray.origin.distanceTo(hit.point), 12);
		}
		expect(intersects[0].point.z).toBeGreaterThan(4);
		expect(intersects[1].point.z).toBeLessThan(1);
	});

	// Reference: `update()` formats the coordinate label with toFixed(3), scaling only Z.
	it('formats coordinate labels with 3 decimals', () => {
		const measure = measureOf([[1.23456, 2.34567, 3.45678]]);
		measure.showCoordinates = true;

		const label = measure.coordinateLabels[0];
		expect(label.visible).toBe(true);
		expect(label.text).toContain('1.235');
		expect(label.text).toContain('2.346');
		expect(label.text).toContain('3.457');
	});
});

describe('MeasurementEngine parity', () => {
	it.each([
		{
			name: '3D polyline',
			points: [
				{ x: 0, y: 0, z: 0 },
				{ x: 3, y: 4, z: 0 },
				{ x: 3, y: 4, z: 12 },
			],
			total: 17,
			segments: [5, 12],
			horizontal: 5,
			vertical: 12,
		},
		{
			name: 'single point',
			points: [{ x: 5, y: 6, z: 7 }],
			total: 0,
			segments: [],
			horizontal: 0,
			vertical: 0,
		},
	])('computeDistance: $name', ({ points, total, segments, horizontal, vertical }) => {
		const result = MeasurementEngine.computeDistance(points);
		expect(result.total).toBeCloseTo(total, 12);
		expect(result.segments).toEqual(segments);
		expect(result.horizontal).toBeCloseTo(horizontal, 12);
		expect(result.vertical).toBeCloseTo(vertical, 12);
	});

	it('computeArea matches the reference fan area for a flat square', () => {
		const result = MeasurementEngine.computeArea([
			{ x: 0, y: 0, z: 0 },
			{ x: 10, y: 0, z: 0 },
			{ x: 10, y: 10, z: 0 },
			{ x: 0, y: 10, z: 0 },
		]);
		expect(result.area).toBeCloseTo(100, 10);
		expect(result.perimeter).toBeCloseTo(40, 12);
	});

	it.each([
		{ a: { x: 1, y: 0, z: 0 }, b: { x: 0, y: 0, z: 0 }, c: { x: 0, y: 1, z: 0 }, degrees: 90 },
		{ a: { x: 1, y: 0, z: 0 }, b: { x: 0, y: 0, z: 0 }, c: { x: -1, y: 0, z: 0 }, degrees: 180 },
	])('computeAngle: $degrees degrees', ({ a, b, c, degrees }) => {
		expect(MeasurementEngine.computeAngle(a, b, c).degrees).toBeCloseTo(degrees, 10);
	});

	it('box and sphere volume measurements match the reference formulas', () => {
		const box = new BoxVolume();
		box.scale.set(2, 3, 4);
		expect(box.getVolume()).toBeCloseTo(24, 12);

		box.scale.set(-2, 3, -4);
		expect(box.getVolume()).toBeCloseTo(24, 12);

		const sphere = new SphereVolume();
		sphere.scale.set(1, 2, 3);
		// (4/3) pi * a * b * c
		expect(sphere.getVolume()).toBeCloseTo((4 / 3) * Math.PI * 6, 12);
	});

	it('computeBoxVolume multiplies absolute extents', () => {
		const result = MeasurementEngine.computeBoxVolume(new THREE.Vector3(2, -3, 4));
		expect(result).toEqual({ volume: 24, box: { width: 2, height: 3, depth: 4 } });
	});

	it.each([
		{ normal: { x: 0, y: 0, z: 1 }, expected: 5 },
		{ normal: { x: Math.SQRT1_2, y: Math.SQRT1_2, z: 0 }, expected: 7 * Math.SQRT1_2 },
	])('computePerpendicularDistance with normal $normal', ({ normal, expected }) => {
		const distance = MeasurementEngine.computePerpendicularDistance({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 5 }, normal);
		expect(distance).toBeCloseTo(expected, 12);
	});
});

describe('degenerate geometry guards', () => {
	it('computeCircleCenter rejects collinear and duplicate points', () => {
		expect(Utils.computeCircleCenter(vec(0, 0, 0), vec(1, 0, 0), vec(2, 0, 0))).toBeNull();
		expect(Utils.computeCircleCenter(vec(1, 1, 1), vec(1, 1, 1), vec(2, 2, 2))).toBeNull();
		expect(Utils.computeCircleCenter(vec(0, 0, 0), vec(1, 1e-12, 0), vec(2, 0, 0))).toBeNull();
		const center = Utils.computeCircleCenter(vec(0, 0, 0), vec(4, 0, 0), vec(0, 3, 0));
		expect(center).not.toBeNull();
		expect(center!.x).toBeCloseTo(2, 10);
		expect(center!.y).toBeCloseTo(1.5, 10);
		expect(center!.z).toBeCloseTo(0, 10);
	});

	it('Measure hides circle geometry instead of emitting NaN for a degenerate circle', () => {
		const measure = measureOf([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
		measure.showCircle = true;
		measure.update();
		expect(measure.circleLine.visible).toBe(false);
		expect(measure.circleCenter.visible).toBe(false);
		expect(Number.isFinite(measure.circleCenter.position.x)).toBe(true);
		expect(measure.circleRadiusLabel.visible).toBe(false);
	});

	it('computeAzimuth returns NaN for a zero-length direction and keeps quadrants', () => {
		expect(Number.isNaN(Utils.computeAzimuth(vec(1, 1, 1), vec(1, 1, 1)))).toBe(true);
		expect(Utils.computeAzimuth(vec(0, 0, 0), vec(0, 1, 0))).toBeCloseTo(0, 12);
		expect(Utils.computeAzimuth(vec(0, 0, 0), vec(1, 0, 0))).toBeCloseTo(Math.PI / 2, 12);
		expect(Utils.computeAzimuth(vec(0, 0, 0), vec(0, -1, 0))).toBeCloseTo(Math.PI, 12);
		expect(Utils.computeAzimuth(vec(0, 0, 0), vec(-1, 0, 0))).toBeCloseTo(-Math.PI / 2, 12);
	});
});

describe('legacy POC attribute names', () => {
	it('normalises uppercase return/source/normal attributes', async () => {
		const { parseAttributes } = await import('../../src/core/loader/POCLoader.js');
		const attributes = parseAttributes({
			version: '1.7',
			pointAttributes: [
				'POSITION_CARTESIAN',
				'COLOR_PACKED',
				'RETURN_NUMBER',
				'NUMBER_OF_RETURNS',
				'SOURCE_ID',
				'NORMAL_FLOATS',
			],
		});
		const names = attributes.attributes.map((attribute) => attribute.name);
		expect(names).toContain('return number');
		expect(names).toContain('number of returns');
		expect(names).toContain('source id');
		expect(names).toContain('NORMAL');
		expect(names).not.toContain('RETURN_NUMBER');
	});
});

describe('legacy NORMAL_FLOATS decoding', () => {
	it('decodes NORMAL as three floats, not one scalar', async () => {
		const { decodeBinaryPoints } = await import('../../src/workers/potree/decodeBinaryPoints.js');
		const values = [1, 2, 3, 0, 1, 0];
		const buffer = new ArrayBuffer(values.length * 4);
		const view = new DataView(buffer);
		values.forEach((value, index) => view.setFloat32(index * 4, value, true));
		const result = decodeBinaryPoints({
			buffer,
			version: '1.7',
			offset: [0, 0, 0],
			scale: 1,
			pointAttributes: {
				byteSize: 24,
				attributes: [
					{ name: 'POSITION_CARTESIAN', type: { name: 'float', size: 4 }, byteSize: 12 },
					{ name: 'NORMAL', type: { name: 'float', size: 4 }, byteSize: 12 },
				],
				vectors: [],
			},
		});
		const normal = result.message.attributeBuffers.NORMAL;
		expect(normal.buffer.byteLength).toBe(12);
		expect(Array.from(new Float32Array(normal.buffer))).toEqual([0, 1, 0]);
	});
});
