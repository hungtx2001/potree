import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Measure } from '../../src/core/tools/Measure.js';
import { MeasurementEngine } from '../../src/core/tools/MeasurementEngine.js';
import { Profile } from '../../src/core/tools/Profile.js';
import { ProfileData, ProfileRequest } from '../../src/core/tools/ProfileRequest.js';
import { BoxVolume } from '../../src/core/tools/Volume.js';
import { ClipVolume } from '../../src/core/tools/ClipVolume.js';
import { PolygonClipVolume } from '../../src/core/tools/PolygonClipVolume.js';
import { Utils } from '../../src/core/utils/Utils.js';
import { PointCloudOctree, PointCloudOctreeNode } from '../../src/core/octree/PointCloudOctree.js';
import { computeDem } from '../../src/workers/dem/computeDem.js';
import { LASDecoder } from '../../src/core/loader/LasLazLoader.js';
import { decodeLasPoints } from '../../src/workers/las/decodeLas.js';
import { POCLoader } from '../../src/core/loader/POCLoader.js';
import { BinaryLoader } from '../../src/core/loader/BinaryLoader.js';
import { PointCloudCopcGeometry } from '../../src/core/octree/PointCloudEptGeometry.js';

const vec = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function measureOf(points: [number, number, number][], closed = false): Measure {
	const measure = new Measure();
	for (const [x, y, z] of points) measure.addMarker(vec(x, y, z));
	measure.closed = closed;
	return measure;
}

describe('measurement readouts (height, circle, area, units)', () => {
	it('reports the vertical extent of the highest and lowest markers', () => {
		const measure = measureOf([[0, 0, 0], [10, 10, 20], [5, 5, 10]]);
		measure.showHeight = true;

		expect(measure.heightEdge.visible).toBe(true);
		expect(measure.heightLabel.visible).toBe(true);
		expect(measure.heightLabel.text).toBe('20.00 ');
	});

	it('reports the circumcircle radius of three points', () => {
		const measure = measureOf([[0, 0, 0], [10, 0, 0], [0, 10, 0]]);
		measure.showCircle = true;

		// Right triangle with legs 10 -> hypotenuse 10*sqrt(2), circumradius half of it.
		expect(measure.circleRadiusLabel.visible).toBe(true);
		expect(measure.circleRadiusLabel.text).toBe('7.071');
		expect(measure.circleCenter.position.distanceTo(vec(5, 5, 0))).toBeLessThan(1e-12);
	});

	it('converts distances and areas into the display unit', () => {
		const measure = measureOf([[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]], true);
		measure.lengthUnit = { unitspermeter: 1 };
		measure.lengthUnitDisplay = { unitspermeter: 3.280839895, code: 'ft' };
		measure.showDistances = true;
		measure.showArea = true;

		expect(measure.edgeLabels[0].text).toBe('32.81 ft');
		expect(measure.areaLabel.text).toContain('1,076.4');
		expect(measure.areaLabel.text).toContain('ft\u00B2');
	});

	it('treats a zero-length angle ray as 0 instead of 90 degrees', () => {
		const angle = MeasurementEngine.computeAngle(
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 0, z: 0 },
			{ x: 1, y: 0, z: 0 }
		);
		expect(angle.degrees).toBe(0);
		expect(angle.radians).toBe(0);
	});
});

describe('profile geometry and extraction', () => {
	it('aligns each strip with its segment and puts width perpendicular to it', () => {
		const profile = new Profile();
		profile.addMarker(vec(0, 0, 5));
		profile.addMarker(vec(10, 0, 5));
		profile.setWidth(2);

		const [matrix] = profile.getSegmentMatrices();
		const direction = new THREE.Vector3(1, 0, 0).transformDirection(matrix);
		const across = new THREE.Vector3(0, 0, 1).transformDirection(matrix);
		const center = new THREE.Vector3().setFromMatrixPosition(matrix);

		expect(center.toArray()).toEqual([5, 0, 5]);
		expect(direction.x).toBeCloseTo(1, 12);
		expect(direction.y).toBeCloseTo(0, 12);
		// A segment along +X has its width along -Y; local +X stays the segment direction.
		expect(across.x).toBeCloseTo(0, 12);
		expect(across.y).toBeCloseTo(-1, 12);
	});

	it('uses cumulative ground mileage across polyline segments and a cut plane through the segment', () => {
		const profile = { points: [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 10, z: 0 }], width: 2 };
		const data = new ProfileData(profile);

		expect(data.segments[0].length).toBeCloseTo(10, 12);
		expect(data.segments[1].length).toBeCloseTo(10, 12);
		expect(data.segments[1].cutPlane.distanceToPoint(vec(11, 5, 1))).toBeCloseTo(1, 12);
		expect(data.segments[1].cutPlane.distanceToPoint(vec(9, 5, 1))).toBeCloseTo(-1, 12);

		const request = new ProfileRequest(
			{
				position: vec(0, 0, 0),
				matrixWorld: new THREE.Matrix4(),
				pcoGeometry: { root: null },
				profileRequests: [],
			},
			profile,
			Infinity,
			{ onProgress: () => {}, onFinish: () => {} }
		);
		const node = { geometry: { attributes: { position: { array: new Float32Array([10.5, 5, 1]) } } } };
		const results: unknown[] = [];
		for (const value of request.getAccepted(
			1,
			node,
			new THREE.Matrix4(),
			data.segments[1],
			new THREE.Vector3(0, 1, 0),
			data.segments[1].points,
			10
		)) {
			results.push(value);
		}
		const [, mileage] = results[results.length - 1] as [Uint32Array, Float64Array, Float32Array];
		expect(Array.from(mileage)).toEqual([15]);
	});
});

describe('volumes, clipping geometry and bounding boxes', () => {
	it('raycasts a scaled, translated box volume', () => {
		const volume = new BoxVolume();
		volume.position.set(5, 0, 0);
		volume.scale.set(2, 2, 2);
		volume.updateMatrixWorld(true);

		const hits: THREE.Intersection[] = [];
		volume.raycast(new THREE.Raycaster(vec(5, -10, 0), vec(0, 1, 0)), hits);

		expect(hits).toHaveLength(1);
		expect(hits[0].distance).toBeCloseTo(9, 12);
		expect(hits[0].point.toArray()).toEqual([5, -1, 0]);
		expect(volume.getVolume()).toBe(8);
	});

	it('moves and rotates clip volumes in local or global axes', () => {
		const clip = new ClipVolume();
		clip.updateMatrixWorld(true);
		clip.rotate({ cs: 'local', axis: 'z', dir: 90 });

		expect(clip.localX.x).toBeCloseTo(0, 12);
		expect(clip.localX.y).toBeCloseTo(1, 12);

		clip.offset({ cs: 'local', axis: 'x', dir: 1 });
		expect(clip.position.x).toBeCloseTo(0, 12);
		expect(clip.position.y).toBeCloseTo(0.001, 12);

		clip.offset({ cs: 'global', axis: 'x', dir: 1 });
		expect(clip.position.x).toBeCloseTo(0.001, 12);
	});

	it('captures the clipping camera view and projection matrices', () => {
		const camera = new THREE.PerspectiveCamera(60, 1.5, 0.1, 1000);
		camera.position.set(1, 2, 3);
		camera.lookAt(0, 0, 0);
		camera.updateMatrixWorld(true);
		camera.updateProjectionMatrix();

		const clip = new PolygonClipVolume(camera);
		const expectedView = camera.matrixWorld.clone().invert();
		clip.viewMatrix.elements.forEach((value, index) => {
			expect(value).toBeCloseTo(expectedView.elements[index], 12);
		});
		expect(clip.projMatrix.elements).toEqual(camera.projectionMatrix.elements);
		expect(clip.camera.matrixWorldInverse.elements).toEqual(clip.viewMatrix.elements);
	});

	it('splits an AABB into eight non-overlapping octants that fill the parent', () => {
		const parent = new THREE.Box3(vec(0, 0, 0), vec(4, 6, 8));
		let volume = 0;
		for (let index = 0; index < 8; index++) {
			const child = Utils.createChildAABB(parent, index);
			expect(child.min.x).toBeGreaterThanOrEqual(parent.min.x);
			expect(child.max.x).toBeLessThanOrEqual(parent.max.x);
			expect(child.min.y).toBeGreaterThanOrEqual(parent.min.y);
			expect(child.max.y).toBeLessThanOrEqual(parent.max.y);
			const size = child.getSize(new THREE.Vector3());
			expect(size.x).toBeCloseTo(2, 12);
			expect(size.y).toBeCloseTo(3, 12);
			expect(size.z).toBeCloseTo(4, 12);
			volume += size.x * size.y * size.z;
		}
		const parentSize = parent.getSize(new THREE.Vector3());
		expect(volume).toBeCloseTo(parentSize.x * parentSize.y * parentSize.z, 12);
	});

	it('transforms a bounding box by rotating its corners, not its extents', () => {
		const box = new THREE.Box3(vec(0, 0, 0), vec(1, 1, 1));
		const transform = new THREE.Matrix4()
			.makeTranslation(10, 20, 0)
			.multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2));

		const transformed = Utils.computeTransformedBoundingBox(box, transform);
		expect(transformed.min.toArray()).toEqual([9, 20, 0]);
		expect(transformed.max.toArray()).toEqual([10, 21, 1]);
	});
});

describe('point picking helpers', () => {
	it('selects only nodes whose world bounding sphere intersects the ray', () => {
		const tree = {
			matrixWorld: new THREE.Matrix4().makeTranslation(1000, 0, 0),
		};
		const hitNode = { getBoundingSphere: () => new THREE.Sphere(vec(0, 0, 0), 2) };
		const missNode = { getBoundingSphere: () => new THREE.Sphere(vec(0, 100, 0), 2) };

		const ray = new THREE.Ray(vec(1000, 0, 10), vec(0, 0, -1));
		const result = PointCloudOctree.prototype.nodesOnRay.call(tree, [hitNode, missNode], ray);
		expect(result).toEqual([hitNode]);
	});

	it('descends into the child that contains the picked point', () => {
		const child = new PointCloudOctreeNode();
		child.children = [];
		child.geometryNode = { boundingBox: new THREE.Box3(vec(0, 0, 0), vec(2, 2, 2)) };

		const root = new PointCloudOctreeNode();
		root.children = [child];
		root.geometryNode = { boundingBox: new THREE.Box3(vec(0, 0, 0), vec(4, 4, 4)) };

		const tree = Object.create(PointCloudOctree.prototype) as PointCloudOctree;
		tree.matrixWorld = new THREE.Matrix4();
		tree.root = root;

		expect(tree.deepestNodeAt(vec(1, 1, 1))).toBe(child);
		expect(tree.deepestNodeAt(vec(3, 3, 3))).toBe(root);
	});
});

describe('DEM rasterization and LAS quantization', () => {
	it('rasterizes into cell indices relative to the bounding-box minimum', () => {
		const { dem } = computeDem({
			boundingBox: { min: [10, 0, 0], max: [12, 2, 2] },
			position: new Float32Array([11, 1, 5, 9, -1, 9]),
		});
		const data = new Float32Array(dem.data);

		expect(data[32 + 64 * 32]).toBe(5); // (11 - 10) / 2 * 64 = 32
		// A point below the box minimum is not rasterized into a negative index.
		expect(data[0]).toBe(-Infinity);
		expect(data.filter((value) => value !== -Infinity)).toHaveLength(1);
	});

	it('rejects samples outside the DEM box without overwriting edge cells', () => {
		const { dem } = computeDem({
			boundingBox: { min: [10, 0, 0], max: [12, 2, 2] },
			position: new Float32Array([
				11, 1, 5, // centre
				10 - 0.005, 1, 99, // just below min: trunc() would give -0 and hit cell 0
				12.005, 1, 98, // above max: must not clamp onto the last column
				1, 11, 97, // far outside both axes
				12, 2, 7, // exactly on max: valid, last cell
			]),
		});
		const data = new Float32Array(dem.data);

		expect(data[32 + 64 * 32]).toBe(5);
		expect(data[0]).toBe(-Infinity);
		expect(data[63 + 64 * 32]).toBe(-Infinity);
		expect(data[63 + 64 * 63]).toBe(7);
		expect(data.filter((value) => value !== -Infinity)).toHaveLength(2);
	});

	it('reads LAS classification from byte 15, not scan angle from byte 16', () => {
		const buffer = new ArrayBuffer(26);
		const view = new DataView(buffer);
		view.setInt32(0, 1000, true);
		view.setInt32(4, 2000, true);
		view.setInt32(8, 3000, true);
		view.setUint16(12, 42, true);
		view.setUint8(14, 1 | (2 << 3));
		view.setUint8(15, 2); // classification: ground
		view.setUint8(16, 45); // scan angle rank
		view.setUint16(18, 7, true);

		const decoder = new LASDecoder(buffer, 2, 26, 1, [0.01, 0.01, 0.01], [0, 0, 0], [0, 0, 0], [0, 0, 0]);
		const point = decoder.getPoint(0);

		expect(point.classification).toBe(2);
		expect(point.intensity).toBe(42);
		expect(point.position).toEqual([1000, 2000, 3000]);
	});

	it('keeps float32 error bounded for a large-offset LAS node', () => {
		const buffer = new ArrayBuffer(26);
		const view = new DataView(buffer);
		view.setInt32(0, 12345, true);
		view.setInt32(4, 23456, true);
		view.setInt32(8, 34567, true);

		const { message } = decodeLasPoints({
			buffer,
			numPoints: 1,
			pointSize: 26,
			pointFormatID: 0,
			scale: [0.001, 0.001, 0.001],
			offset: [500000, 5000000, 100],
			mins: [500000, 5000000, 100],
		});
		const positions = new Float32Array(message.position);

		expect(positions[0]).toBeCloseTo(12.345, 5);
		expect(positions[1]).toBeCloseTo(23.456, 5);
		expect(positions[2]).toBeCloseTo(34.567, 5);
		// Reconstructing world coordinates adds the node minimum in float64.
		expect(positions[0] + 500000).toBeCloseTo(500012.345, 5);
	});

	it('documents that COPC/EPT keep absolute node bounds instead of a floating origin', () => {
		const cube = [500000, 5000000, 100, 500010, 5000020, 110];
		const geometry = new PointCloudCopcGeometry(null, {
			info: { cube, spacing: 0.01, rootHierarchyPage: {} },
			header: { min: cube.slice(0, 3), max: cube.slice(3) },
		});

		// POC subtracts its minimum into `offset`; COPC/EPT store absolute bounds and
		// leave offset at zero. Points are float32 relative to each node's minimum.
		expect(geometry.offset.toArray()).toEqual([0, 0, 0]);
		expect(geometry.boundingBox.min.toArray()).toEqual([500000, 5000000, 100]);
		expect(geometry.tightBoundingBox.max.toArray()).toEqual([500010, 5000020, 110]);
	});

	it('honours POC offsets so local node coordinates plus offset equal world coordinates', async () => {
		const cloudJs = {
			version: '1.4',
			octreeDir: 'data',
			spacing: 0.01,
			hierarchyStepSize: 1,
			boundingBox: { lx: 500000, ly: 5000000, lz: 100, ux: 500004, uy: 5000004, uz: 104 },
			pointAttributes: ['POSITION_CARTESIAN'],
			hierarchy: [['r', 100], ['r0', 50]],
			projection: 'EPSG:32632',
		};
		vi.spyOn(BinaryLoader.prototype, 'load').mockImplementation(() => {});
		vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => JSON.stringify(cloudJs) }));

		const { promise, resolve } = Promise.withResolvers<unknown>();
		POCLoader.load('http://example.test/cloud.js', resolve);
		const loaded = await promise;
		// The loader returns its concrete geometry; this test reads only the parsed fields.
		const pco = loaded as unknown as {
			offset: THREE.Vector3;
			boundingBox: THREE.Box3;
			projection: string;
			nodes: Record<string, { boundingBox: THREE.Box3 }>;
		};

		expect(pco).not.toBeNull();
		expect(pco.offset.toArray()).toEqual([500000, 5000000, 100]);
		expect(pco.boundingBox.min.toArray()).toEqual([0, 0, 0]);
		expect(pco.boundingBox.max.toArray()).toEqual([4, 4, 4]);
		expect(pco.projection).toBe('EPSG:32632');

		const child = pco.nodes['r0'];
		expect(child.boundingBox.min.toArray()).toEqual([0, 0, 0]);
		expect(child.boundingBox.max.toArray()).toEqual([2, 2, 2]);
		expect(pco.offset.x + child.boundingBox.min.x).toBe(500000);
		expect(pco.offset.y + child.boundingBox.max.y).toBe(5000002);
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});
