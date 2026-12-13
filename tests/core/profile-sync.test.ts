import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { PointCloudOctree } from '../../src/core/octree/PointCloudOctree.js';
import { Points } from '../../src/core/octree/Points.js';

function fakeOctree(points: number[][], intensities: number[]) {
	const octree: any = Object.create(PointCloudOctree.prototype);
	octree.matrixWorld = new THREE.Matrix4();
	octree.position = new THREE.Vector3();
	octree.profileRequests = [];
	octree.nodeIntersectsProfile = () => true;

	const positionArray = new Float32Array(points.length * 3);
	const intensityArray = new Uint16Array(points.length);
	points.forEach((point, i) => {
		positionArray.set(point, i * 3);
		intensityArray[i] = intensities[i];
	});

	const node: any = {
		level: 0,
		loaded: true,
		numPoints: points.length,
		boundingBox: new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1)),
		geometry: {
			attributes: {
				position: { array: positionArray, itemSize: 3 },
				intensity: { array: intensityArray, itemSize: 1 },
			},
		},
		// Real geometry nodes keep a keyed object here, not an array.
		children: {} as Record<number, any>,
		getChildren(target: any[] = []) {
			target.length = 0;
			for (const key of Object.keys(this.children)) {
				target.push(this.children[Number(key)]);
			}
			return target;
		},
	};
	octree.pcoGeometry = { root: node };
	return { octree, node };
}

const profile = () => ({
	points: [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 10, 0)],
	width: 2,
});

describe('synchronous profile sampling', () => {
	it('keeps points inside the profile width and segment half-planes', () => {
		const { octree } = fakeOctree(
			[
				[0, 5, 0], // inside
				[2, 5, 0], // outside width (cut plane is x)
				[0, 11, 0], // past the segment end
				[0, 4, 2], // inside
			],
			[10, 20, 30, 40]
		);

		const data = octree.getProfile(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 10, 0), 2, 10);
		const segment = data.segments[0];

		expect(segment.points.numPoints).toBe(2);
		expect(new Uint16Array(segment.points.data.intensity)).toEqual(new Uint16Array([10, 40]));
		expect(segment.points.data.position.length).toBe(6);
		expect(segment.points.data.mileage.length).toBe(2);
		expect(data.boundingBox.isEmpty()).toBe(false);
	});

	it('returns profile segments with projections from getPointsInProfile without a callback', () => {
		const { octree } = fakeOctree([[5, 0, 0]], [7]);
		const alongX = {
			points: [new THREE.Vector3(0, 0, 0), new THREE.Vector3(10, 0, 0)],
			width: 2,
		};

		const data = octree.getPointsInProfile(alongX, 10);

		expect(data.segments).toHaveLength(1);
		expect(data.segments[0].points.numPoints).toBe(1);
		expect(data.segments[0].project).toBeTypeOf('function');
		expect(data.projectedBoundingBox.max.x).toBeCloseTo(10);
		const projected = data.segments[0].project(new THREE.Vector3(5, 0, 0));
		expect(projected.x).toBeCloseTo(5);
	});

	it('skips nodes that are not loaded instead of fabricating points', () => {
		const { octree, node } = fakeOctree([[0, 5, 0]], [1]);
		node.loaded = false;

		const data = octree.getProfile(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 10, 0), 2, 10);

		expect(data.segments[0].points.numPoints).toBe(0);
		expect(data.boundingBox.isEmpty()).toBe(true);
	});

	const childNode = (points: number[][], level: number) => {
		const positionArray = new Float32Array(points.length * 3);
		points.forEach((point, i) => positionArray.set(point, i * 3));
		return {
			level,
			loaded: true,
			numPoints: points.length,
			boundingBox: new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1)),
			geometry: { attributes: { position: { array: positionArray, itemSize: 3 } } },
			children: {} as Record<number, any>,
			getChildren(target: any[] = []) {
				target.length = 0;
				for (const key of Object.keys(this.children)) {
					target.push(this.children[Number(key)]);
				}
				return target;
			},
		};
	};

	it('traverses child nodes through getChildren instead of iterating the keyed children object', () => {
		const { octree, node } = fakeOctree([[5, 5, 5]], [1]);
		node.children[0] = childNode([[0, 5, 0]], 1);

		const data = octree.getProfile(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 10, 0), 2, 10);

		expect(data.segments[0].points.numPoints).toBe(1);
	});

	it('projects a northbound segment in the XY ground plane', () => {
		const { octree } = fakeOctree([[0, 5, 3]], [1]);

		const data = octree.getPointsInProfile(
			{ points: [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 10, 0)], width: 2 },
			10
		);
		const projected = data.segments[0].project(new THREE.Vector3(0, 5, 3));

		// Mileage follows the segment (north = +y), height is Z relative to the profile's min Z.
		expect(projected.x).toBeCloseTo(5);
		expect(projected.z).toBeCloseTo(0);
		expect(data.projectedBoundingBox.max.x).toBeCloseTo(10);
	});

	it('adds preceding segment lengths to mileage on later segments', () => {
		const { octree } = fakeOctree(
			[
				[0, 5, 0],
				[0, 15, 0],
			],
			[1, 2]
		);
		const chain = {
			points: [new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 10, 0), new THREE.Vector3(0, 20, 0)],
			width: 2,
		};

		const twoSegments = octree.getPointsInProfile(chain, 10);
		expect(twoSegments.segments).toHaveLength(2);
		const second = twoSegments.segments[1];
		expect(second.points.numPoints).toBe(1);
		expect(Array.from(second.points.data.mileage as Float64Array)[0]).toBeCloseTo(15);
	});

	it('uses a ProfileRequest only when a callback is supplied', () => {
		const { octree } = fakeOctree([[0, 5, 0]], [1]);
		const callback = { onProgress: () => {}, onFinish: () => {} };

		const request = octree.getProfile(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 10, 0), 2, 10, callback);

		expect(request.constructor.name).toBe('ProfileRequest');
		expect(octree.profileRequests).toHaveLength(1);
		expect(request.pointcloud).toBe(octree);
	});
});
