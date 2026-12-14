import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ProfileData, ProfileRequest } from '../../src/core/tools/ProfileRequest.js';
import { Points } from '../../src/core/octree/Points.js';

interface ProfileLike {
	points: { x: number; y: number; z: number }[];
	width: number;
}

interface PointcloudStub {
	position: THREE.Vector3;
	matrixWorld: THREE.Matrix4;
	pcoGeometry: { root: null };
	profileRequests: ProfileRequest[];
}

function pointcloudStub(): PointcloudStub {
	return {
		position: new THREE.Vector3(0, 0, 0),
		matrixWorld: new THREE.Matrix4(),
		pcoGeometry: { root: null },
		profileRequests: [],
	};
}

function profile(points: [number, number, number][], width = 2): ProfileLike {
	return { points: points.map(([x, y, z]) => ({ x, y, z })), width };
}

function drain<T>(generator: Generator<T, void, unknown>): T[] {
	const results: T[] = [];
	for (const value of generator) results.push(value);
	return results;
}

describe('ProfileData / ProfileRequest parity (origin/feature/webodm-sync src/ProfileRequest.js)', () => {
	it('builds one segment per span with ground length and a vertical cut plane', () => {
		const data = new ProfileData(profile([[0, 0, 10], [10, 0, 10], [10, 10, 10]]));

		expect(data.segments).toHaveLength(2);
		expect(data.segments[0].length).toBeCloseTo(10, 12);
		expect(data.segments[1].length).toBeCloseTo(10, 12);
		expect(data.size()).toBe(0);

		// For the first segment side = +X, up = +Z, so the cut plane normal is -Y.
		const normal = data.segments[0].cutPlane.normal;
		expect(normal.x).toBeCloseTo(0, 12);
		expect(normal.y).toBeCloseTo(-1, 12);
		expect(normal.z).toBeCloseTo(0, 12);

		// Points above/below the segment are symmetric around the cut plane.
		expect(data.segments[0].cutPlane.distanceToPoint(new THREE.Vector3(5, 1, 0))).toBeCloseTo(-1, 12);
		expect(data.segments[0].cutPlane.distanceToPoint(new THREE.Vector3(5, -1, 0))).toBeCloseTo(1, 12);
	});

	it('accepts only points inside the profile width and segment span, writing mileage', () => {
		const request = new ProfileRequest(pointcloudStub(), profile([[0, 0, 0], [10, 0, 0]], 2), Infinity, {
			onProgress: () => {},
			onFinish: () => {},
		});
		const data = new ProfileData(request.profile);
		const segment = data.segments[0];
		const segmentDir = new THREE.Vector3(1, 0, 0);

		const localPositions = new Float32Array([
			3, 0.5, 0, // inside (mileage 3), 0.5 < width/2
			5, 1.5, 0, // outside the width (1.5 > 1)
			12, 0, 0, // outside the segment half-length (7 > 5)
			8, -0.5, 0, // inside (mileage 8)
		]);
		const node = {
			geometry: { attributes: { position: { array: localPositions } } },
		};

		const results = drain(
			request.getAccepted(4, node, new THREE.Matrix4(), segment, segmentDir, data.segments[0].points, 5)
		);
		const result = results[results.length - 1] as [Uint32Array, Float64Array, Float32Array];

		const [accepted, mileage, acceptedPositions] = result;
		expect(Array.from(accepted)).toEqual([0, 3]);
		expect(Array.from(mileage)).toEqual([8, 13]);
		expect(Array.from(acceptedPositions)).toEqual([3, 0.5, 0, 8, -0.5, 0]);
	});

	it('accumulates segment mileage and copies every attribute in getPointsInsideProfile', () => {
		const request = new ProfileRequest(pointcloudStub(), profile([[0, 0, 0], [10, 0, 0], [10, 10, 0]], 2), Infinity, {
			onProgress: () => {},
			onFinish: () => {},
		});
		const target = new ProfileData(request.profile);

		const boundingBox = new THREE.Box3(new THREE.Vector3(0, -1, 0), new THREE.Vector3(10, 1, 0));
		const node = {
			numPoints: 2,
			boundingBox,
			geometry: {
				attributes: {
					position: { array: new Float32Array([2, 1.5, 0, 9, 2.5, 0]), itemSize: 3 },
					intensity: { array: new Uint16Array([11, 22]), itemSize: 1 },
				},
			},
		};

		drain(request.getPointsInsideProfile([node], target));

		const segmentPoints: Points = target.segments[0].points;
		expect(segmentPoints.numPoints).toBe(1);
		expect(Array.from(segmentPoints.data.mileage as Float64Array)).toEqual([2]);
		expect(Array.from(segmentPoints.data.position as Float32Array)).toEqual([2, 0.5, 0]);
		// Only the accepted point's attribute value survives.
		expect(Array.from(segmentPoints.data.intensity as Uint16Array)).toEqual([11]);
	});
});
