import * as THREE from 'three';
import { PointCloudTree, PointCloudTreeNode } from './PointCloudTree.js';
import { PointCloudOctreeGeometryNode } from './PointCloudOctreeGeometry.js';
import { Utils } from '../utils/Utils.js';
import { PointCloudMaterial } from '../materials/PointCloudMaterial.js';
import { ProfileData, ProfileRequest } from '../tools/ProfileRequest.js';
import { Points } from './Points.js';
import { PointShape, ClipTask } from '../types.js';
import { runtime, lru } from '../runtime/runtime.js';
import { forgetPointcloud, markVisibilityDirty } from '../rendering/Potree_update_visibility.js';

export class PointCloudOctreeNode extends PointCloudTreeNode {
	public children: any[] = [];
	public sceneNode: THREE.Points | null = null;
	public octree: PointCloudOctree | null = null;
	public pointcloud: PointCloudOctree | null = null;
	public pcIndex?: number;

	constructor() {
		super();
		this.children = [];
		this.sceneNode = null;
		this.octree = null;
	}

	public getNumPoints(): number {
		return this.geometryNode.numPoints;
	}

	public isLoaded(): boolean {
		return true;
	}

	public isTreeNode(): boolean {
		return true;
	}

	public isGeometryNode(): boolean {
		return false;
	}

	public getLevel(): number {
		return this.geometryNode.level;
	}

	public getBoundingSphere(): THREE.Sphere {
		return this.geometryNode.boundingSphere;
	}

	public getBoundingBox(): THREE.Box3 {
		return this.geometryNode.boundingBox;
	}

	/** Fill an optional caller-owned array to avoid per-frame allocation in visibility traversal. */
	public getChildren(target: any[] = []): any[] {
		target.length = 0;
		for (let i = 0; i < 8; i++) {
			if (this.children[i]) {
				target.push(this.children[i]);
			}
		}
		return target;
	}

	public getPointsInBox(boxNode: THREE.Object3D): THREE.Vector3[] | null {
		if (!this.sceneNode) {
			return null;
		}

		const buffer = this.geometryNode.buffer;
		const posOffset = buffer.offset('position');
		const stride = buffer.stride;
		const view = new DataView(buffer.data);

		const worldToBox = boxNode.matrixWorld.clone().invert();
		const objectToBox = new THREE.Matrix4().multiplyMatrices(worldToBox, this.sceneNode.matrixWorld);

		const inBox: THREE.Vector3[] = [];
		const pos = new THREE.Vector4();

		for (let i = 0; i < buffer.numElements; i++) {
			const x = view.getFloat32(i * stride + posOffset + 0, true);
			const y = view.getFloat32(i * stride + posOffset + 4, true);
			const z = view.getFloat32(i * stride + posOffset + 8, true);

			pos.set(x, y, z, 1);
			pos.applyMatrix4(objectToBox);

			if (-0.5 < pos.x && pos.x < 0.5) {
				if (-0.5 < pos.y && pos.y < 0.5) {
					if (-0.5 < pos.z && pos.z < 0.5) {
						pos.set(x, y, z, 1).applyMatrix4(this.sceneNode.matrixWorld);
						inBox.push(new THREE.Vector3(pos.x, pos.y, pos.z));
					}
				}
			}
		}

		return inBox;
	}

	public get name(): string {
		return this.geometryNode ? this.geometryNode.name : '';
	}
}

export class PointCloudOctree extends PointCloudTree {
	public pointBudget: number = Infinity;
	public pcoGeometry: any;
	public boundingBox: THREE.Box3;
	public boundingSphere: THREE.Sphere;
	public material: PointCloudMaterial;
	public visiblePointsTarget: number = 2 * 1000 * 1000;
	public minimumNodePixelSize: number = 150;
	public level: number = 0;
	public showBoundingBox: boolean = false;
	public boundingBoxNodes: any[] = [];
	public loadQueue: any[] = [];
	public visibleBounds: THREE.Box3 = new THREE.Box3();
	// Written by updateVisibility()/updateVisibilityStructures(); public in the reference octree.
	public numVisibleNodes: number = 0;
	public numVisiblePoints: number = 0;
	public deepestVisibleLevel: number = 0;
	public visibleNodes: PointCloudOctreeNode[] = [];
	public visibleGeometry: any[] = [];
	public generateDEM: boolean = false;
	public profileRequests: any[] = [];
	public projection: any;
	public fallbackProjection: any;
	public visibleNodeTextureOffsets?: Map<any, number>;
	public pickState?: {
		renderTarget: THREE.WebGLRenderTarget;
		material: PointCloudMaterial;
		scene: THREE.Scene;
	};
	public signedDistanceField?: {
		resolution: number;
		field: Float32Array;
	};

	private _visible: boolean = true;

	constructor(geometry: any, material?: PointCloudMaterial) {
		super();

		this.pointBudget = Infinity;
		this.pcoGeometry = geometry;
		this.boundingBox = this.pcoGeometry.boundingBox || new THREE.Box3();
		this.boundingSphere = this.boundingBox.getBoundingSphere(new THREE.Sphere());
		this.material = material || new PointCloudMaterial();
		this.visiblePointsTarget = 2 * 1000 * 1000;
		this.minimumNodePixelSize = 150;
		this.level = 0;
		if (geometry.offset) {
			this.position.copy(geometry.offset);
		}
		this.updateMatrix();

		if (this.pcoGeometry.pointAttributes?.attributes) {
			const priorityQueue = ['rgba', 'rgb', 'intensity', 'classification'];
			let selected = 'elevation';

			for (const attributeName of priorityQueue) {
				const attribute = this.pcoGeometry.pointAttributes.attributes.find((a: any) => a.name === attributeName);
				if (!attribute) continue;

				if (attribute.range) {
					const min = Array.isArray(attribute.range[0]) ? attribute.range[0] : [attribute.range[0]];
					const max = Array.isArray(attribute.range[1]) ? attribute.range[1] : [attribute.range[1]];
					const range_min = new THREE.Vector3(...min);
					const range_max = new THREE.Vector3(...max);
					const range = range_min.distanceTo(range_max);
					if (range === 0) continue;
				}

				selected = attributeName;
				break;
			}

			this.material.activeAttributeName = selected;
		}

		this.showBoundingBox = false;
		this.boundingBoxNodes = [];
		this.loadQueue = [];
		this.visibleBounds = new THREE.Box3();
		this.visibleNodes = [];
		this.visibleGeometry = [];
		this.generateDEM = false;
		this.profileRequests = [];
		this.name = '';
		this._visible = true;

		{
			let box = this.pcoGeometry.tightBoundingBox ?? this.boundingBox;

			if (box) {
				this.updateMatrixWorld(true);
				box = Utils.computeTransformedBoundingBox(box, this.matrixWorld);

				const bMin = box.min.z;
				const bMax = box.max.z;
				this.material.heightMin = bMin;
				this.material.heightMax = bMax;
			}
		}

		this.projection = geometry.projection;
		this.fallbackProjection = geometry.fallbackProjection;
		this.root = this.pcoGeometry.root;

		Object.defineProperty(this, 'visible', {
			get: () => this._visible,
			set: (value: boolean) => {
				if (value !== this._visible) {
					this._visible = value;
					// The cache is keyed by camera/cloud identity, not by per-cloud flags; a
					// hidden cloud must not replay its previous visibleNodes on the next pass.
					markVisibilityDirty();
					this.dispatchEvent({ type: 'visibility_changed', pointcloud: this });
				}
			},
			configurable: true,
			enumerable: true,
		});
	}

	public setName(name: string): void {
		if (this.name !== name) {
			this.name = name;
			this.dispatchEvent({ type: 'name_changed', name: name, pointcloud: this });
		}
	}

	public getName(): string {
		return this.name;
	}

	public getAttribute(name: string): any {
		if (!this.pcoGeometry?.pointAttributes?.attributes) return null;
		const attribute = this.pcoGeometry.pointAttributes.attributes.find((a: any) => a.name === name);
		return attribute || null;
	}

	public getAttributes(): any {
		return this.pcoGeometry.pointAttributes;
	}

	public toTreeNode(geometryNode: any, parent: any): PointCloudOctreeNode | null {
		// A node that finished loading after its tree was removed must never reach the GPU.
		if (this.disposed || geometryNode.disposed) {
			return null;
		}

		const node = new PointCloudOctreeNode();
		const sceneNode = new THREE.Points(geometryNode.geometry, this.material as any);
		sceneNode.name = geometryNode.name;
		sceneNode.position.copy(geometryNode.boundingBox.min);
		sceneNode.frustumCulled = false;
		sceneNode.onBeforeRender = (_this: any, _scene: any, _camera: any, _geometry: any, material: any) => {
			if (material.program) {
				_this.getContext().useProgram(material.program.program);

				if (material.program.getUniforms().map.level) {
					const level = geometryNode.getLevel();
					material.uniforms.level.value = level;
					material.program.getUniforms().map.level.setValue(_this.getContext(), level);
				}

				if (this.visibleNodeTextureOffsets && material.program.getUniforms().map.vnStart) {
					const vnStart = this.visibleNodeTextureOffsets.get(node);
					material.uniforms.vnStart.value = vnStart;
					material.program.getUniforms().map.vnStart.setValue(_this.getContext(), vnStart);
				}

				if (material.program.getUniforms().map.pcIndex) {
					const i = node.pcIndex !== undefined ? node.pcIndex : this.visibleNodes.indexOf(node);
					material.uniforms.pcIndex.value = i;
					material.program.getUniforms().map.pcIndex.setValue(_this.getContext(), i);
				}
			}
		};

		node.geometryNode = geometryNode;
		node.sceneNode = sceneNode;
		node.pointcloud = this;
		node.children = [];
		for (let i = 0; i < 8; i++) {
			node.children[i] = geometryNode.children[i];
		}

		if (!parent) {
			this.root = node;
			this.add(sceneNode);
		} else {
			const childIndex = parseInt(geometryNode.name[geometryNode.name.length - 1], 10);
			parent.sceneNode.add(sceneNode);
			parent.children[childIndex] = node;
		}

		sceneNode.updateMatrix();
		sceneNode.updateMatrixWorld(true);

		const disposeListener = () => {
			if (parent) {
				const childIndex = parseInt(geometryNode.name[geometryNode.name.length - 1], 10);
				if (parent.sceneNode) {
					parent.sceneNode.remove(node.sceneNode);
				}
				parent.children[childIndex] = geometryNode;
			} else {
				// Root eviction: fall back to the geometry node so the next visibility pass can
				// re-upload it instead of reusing a detached tree node.
				if (this.root === node) {
					this.root = geometryNode;
				}
				if (node.sceneNode) {
					this.remove(node.sceneNode);
				}
			}
		};
		geometryNode.oneTimeDisposeHandlers.push(disposeListener);

		return node;
	}

	private _leafNodesScratch: PointCloudOctreeNode[] = [];
	private _octreeSizeX: number | null = null;

	public updateVisibleBounds(): void {
		const leafNodes = this._leafNodesScratch;
		leafNodes.length = 0;
		for (let i = 0; i < this.visibleNodes.length; i++) {
			const node = this.visibleNodes[i];
			let isLeaf = true;

			for (let j = 0; j < node.children.length; j++) {
				const child = node.children[j];
				if (child instanceof PointCloudOctreeNode) {
					isLeaf = isLeaf && !(child.sceneNode && child.sceneNode.visible);
				} else if (child instanceof PointCloudOctreeGeometryNode) {
					isLeaf = true;
				}
			}

			if (isLeaf) {
				leafNodes.push(node);
			}
		}

		this.visibleBounds.makeEmpty();
		for (let i = 0; i < leafNodes.length; i++) {
			const node = leafNodes[i];
			this.visibleBounds.expandByPoint(node.getBoundingBox().min);
			this.visibleBounds.expandByPoint(node.getBoundingBox().max);
		}
	}

	public updateMaterial(material: any, _visibleNodes: any, camera: any, renderer: any): void {
		material.fov = camera.fov * (Math.PI / 180);
		material.screenWidth = renderer.domElement.clientWidth;
		material.screenHeight = renderer.domElement.clientHeight;
		material.spacing = this.pcoGeometry.spacing;
		material.near = camera.near;
		material.far = camera.far;
		if (material.uniforms?.octreeSize && this.pcoGeometry?.boundingBox) {
			if (this._octreeSizeX === null) {
				const box = this.pcoGeometry.boundingBox;
				this._octreeSizeX = box.max.x - box.min.x;
			}
			material.uniforms.octreeSize.value = this._octreeSizeX;
		}
	}

	public computeVisibilityTextureData(nodes: PointCloudOctreeNode[], _camera?: any): { data: Uint8Array; offsets: Map<any, number> } {
		if (runtime.measureTimings) performance.mark('computeVisibilityTextureData-start');

		const data = new Uint8Array(nodes.length * 4);
		const visibleNodeTextureOffsets = new Map<any, number>();

		const sortedNodes = nodes.slice().sort((a, b) => {
			const na = a.geometryNode.name;
			const nb = b.geometryNode.name;
			if (na.length !== nb.length) return na.length - nb.length;
			if (na < nb) return -1;
			if (na > nb) return 1;
			return 0;
		});

		const nodeMap = new Map<string, PointCloudOctreeNode>();
		const offsetsToChild = Array(sortedNodes.length).fill(Infinity);

		for (let i = 0; i < sortedNodes.length; i++) {
			const node = sortedNodes[i];
			nodeMap.set(node.name, node);
			visibleNodeTextureOffsets.set(node, i);

			if (i > 0) {
				const index = parseInt(node.name.slice(-1), 10);
				const parentName = node.name.slice(0, -1);
				const parent = nodeMap.get(parentName);
				if (parent) {
					const parentOffset = visibleNodeTextureOffsets.get(parent)!;
					const parentOffsetToChild = i - parentOffset;

					offsetsToChild[parentOffset] = Math.min(offsetsToChild[parentOffset], parentOffsetToChild);
					data[parentOffset * 4 + 0] = data[parentOffset * 4 + 0] | (1 << index);
					data[parentOffset * 4 + 1] = (offsetsToChild[parentOffset] >> 8);
					data[parentOffset * 4 + 2] = (offsetsToChild[parentOffset] % 256);
				}
			}

			const density = node.geometryNode.density;
			if (typeof density === 'number' && !Number.isNaN(density)) {
				const lodOffset = Math.log2(density) / 2 - 1.5;
				const offsetUint8 = (lodOffset + 10) * 10;
				data[i * 4 + 3] = offsetUint8;
			} else {
				data[i * 4 + 3] = 100;
			}
		}

		if (runtime.measureTimings) {
			performance.mark('computeVisibilityTextureData-end');
			performance.measure('render.computeVisibilityTextureData', 'computeVisibilityTextureData-start', 'computeVisibilityTextureData-end');
		}

		return {
			data,
			offsets: visibleNodeTextureOffsets,
		};
	}

	public nodeIntersectsProfile(node: any, profile: any): boolean {
		const bbWorld = node.boundingBox.clone().applyMatrix4(this.matrixWorld);
		const bsWorld = bbWorld.getBoundingSphere(new THREE.Sphere());

		let intersects = false;
		for (let i = 0; i < profile.points.length - 1; i++) {
			const start = new THREE.Vector3(profile.points[i + 0].x, profile.points[i + 0].y, bsWorld.center.z);
			const end = new THREE.Vector3(profile.points[i + 1].x, profile.points[i + 1].y, bsWorld.center.z);

			const closest = new THREE.Line3(start, end).closestPointToPoint(bsWorld.center, true, new THREE.Vector3());
			const distance = closest.distanceTo(bsWorld.center);
			intersects = intersects || (distance < (bsWorld.radius + profile.width));
		}

		return intersects;
	}

	public deepestNodeAt(position: THREE.Vector3): PointCloudOctreeNode | null {
		const toObjectSpace = this.matrixWorld.clone().invert();
		const objPos = position.clone().applyMatrix4(toObjectSpace);

		let current: any = this.root;
		while (current) {
			let containingChild: any = null;

			for (const child of current.children) {
				if (child !== undefined && child.getBoundingBox().containsPoint(objPos)) {
					containingChild = child;
				}
			}

			if (containingChild !== null && containingChild instanceof PointCloudOctreeNode) {
				current = containingChild;
			} else {
				break;
			}
		}

		return current;
	}

	public nodesOnRay(nodes: any[], ray: THREE.Ray): any[] {
		const result: any[] = [];
		const _ray = ray.clone();

		for (let i = 0; i < nodes.length; i++) {
			const node = nodes[i];
			const sphere = node.getBoundingSphere().clone().applyMatrix4(this.matrixWorld);
			if (_ray.intersectsSphere(sphere)) {
				result.push(node);
			}
		}

		return result;
	}

	public updateMatrixWorld(force?: boolean): void {
		if (this.matrixAutoUpdate) this.updateMatrix();

		if (this.matrixWorldNeedsUpdate || force) {
			if (!this.parent) {
				this.matrixWorld.copy(this.matrix);
			} else {
				this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix);
			}
			this.matrixWorldNeedsUpdate = false;
			force = true;
		}

		for (let i = 0; i < this.children.length; i++) {
			this.children[i].updateMatrixWorld(force);
		}
	}

	public hideDescendants(object: THREE.Object3D): void {
		const stack: THREE.Object3D[] = [];
		for (let i = 0; i < object.children.length; i++) {
			const child = object.children[i];
			if (child.visible) stack.push(child);
		}

		while (stack.length > 0) {
			const obj = stack.shift()!;
			obj.visible = false;
			for (let i = 0; i < obj.children.length; i++) {
				const child = obj.children[i];
				if (child.visible) stack.push(child);
			}
		}
	}

	public moveToOrigin(): void {
		this.position.set(0, 0, 0);
		this.updateMatrixWorld(true);
		const box = this.boundingBox;
		const transform = this.matrixWorld;
		const tBox = Utils.computeTransformedBoundingBox(box, transform);
		this.position.set(0, 0, 0).sub(tBox.getCenter(new THREE.Vector3()));
	}

	public moveToGroundPlane(): void {
		this.updateMatrixWorld(true);
		const box = this.boundingBox;
		const transform = this.matrixWorld;
		const tBox = Utils.computeTransformedBoundingBox(box, transform);
		this.position.y += -tBox.min.y;
	}

	public getBoundingBoxWorld(): THREE.Box3 {
		this.updateMatrixWorld(true);
		const box = this.boundingBox;
		const transform = this.matrixWorld;
		return Utils.computeTransformedBoundingBox(box, transform);
	}

	public getPointsInProfile(profile: any, maxDepth: number, callback?: (res: any) => void): any {
		if (callback) {
			const request = new ProfileRequest(this, profile, maxDepth, callback);
			this.profileRequests.push(request);
			return request;
		}

		return this.withProjections(this.sampleProfile(profile, maxDepth ?? Number.MAX_VALUE));
	}

	/**
	 * Add the legacy `project()` helpers and projected bounding box to sampled profile data.
	 * Potree scenes are Z-up: mileage runs along the ground XY plane and the profile is
	 * rotated about Z, matching viewer/profile.ts expectations.
	 */
	private withProjections(data: any): any {
		const mileage = new THREE.Vector3();
		data.projectedBoundingBox = new THREE.Box2();
		for (const segment of data.segments) {
			const start = segment.start;
			const end = segment.end;
			const startMileage = mileage.clone();
			const boundingBox = data.boundingBox.clone();
			const xAxis = new THREE.Vector3(1, 0, 0);
			const dir = new THREE.Vector3().subVectors(end, start);
			dir.z = 0;
			dir.normalize();
			let alpha = Math.acos(Math.min(1, Math.max(-1, xAxis.dot(dir))));
			// xAxis.dot(dir) = cos(φ); acos gives |φ|, so restore the sign for clockwise turns.
			if (dir.y < 0) alpha = -alpha;

			segment.project = (position: THREE.Vector3) => {
				const p = position.clone();
				p.applyMatrix4(new THREE.Matrix4().makeTranslation(-start.x, -start.y, -boundingBox.min.z));
				p.applyMatrix4(new THREE.Matrix4().makeRotationZ(-alpha));
				p.applyMatrix4(new THREE.Matrix4().makeTranslation(startMileage.x, 0, 0));
				return p;
			};

			mileage.x += new THREE.Vector3(start.x, start.y, 0).distanceTo(new THREE.Vector3(end.x, end.y, 0));
			mileage.y += end.z - start.z;
		}

		data.projectedBoundingBox.min.x = 0;
		data.projectedBoundingBox.min.y = data.boundingBox.min.y;
		data.projectedBoundingBox.max.x = mileage.x;
		data.projectedBoundingBox.max.y = data.boundingBox.max.y;
		return data;
	}

	/**
	 * Sample a profile synchronously from the nodes that are already loaded. Nodes that have
	 * not been streamed in yet contribute no points; use the callback form to stream them.
	 */
	private sampleProfile(profile: any, maxDepth: number): any {
		const data = new ProfileData(profile);
		const root = this.pcoGeometry?.root ?? (this as any).root;
		const stack: any[] = root ? [root] : [];
		const childrenScratch: any[] = [];
		const pos = new THREE.Vector3();
		const segmentOffsets: number[] = [];
		{
			let offset = 0;
			for (const segment of data.segments) {
				segmentOffsets.push(offset);
				offset += segment.length;
			}
		}

		while (stack.length > 0) {
			const node = stack.pop();
			if (!node || node.level > maxDepth) continue;
			if (!node.loaded || !node.geometry) continue;
			if (!this.nodeIntersectsProfile(node, profile)) continue;

			const numPoints = node.numPoints ?? node.geometry.attributes.position.count;
			const rowMatrix = new THREE.Matrix4().makeTranslation(
				node.boundingBox.min.x,
				node.boundingBox.min.y,
				node.boundingBox.min.z
			);
			const matrix = new THREE.Matrix4().multiplyMatrices(this.matrixWorld, rowMatrix);
			const positionArray = node.geometry.attributes.position.array;

			for (let segIndex = 0; segIndex < data.segments.length; segIndex++) {
				const segment = data.segments[segIndex];
				const segmentOffset = segmentOffsets[segIndex];
				const segmentDir = new THREE.Vector3().subVectors(segment.end, segment.start).setZ(0).normalize();
				const accepted: number[] = [];
				const positions = new Float32Array(numPoints * 3);
				const mileage = new Float64Array(numPoints);
				const points = new Points();

				for (let i = 0; i < numPoints; i++) {
					pos.set(positionArray[3 * i + 0], positionArray[3 * i + 1], positionArray[3 * i + 2]);
					pos.applyMatrix4(matrix);

					const distance = Math.abs(segment.cutPlane.distanceToPoint(pos));
					const centerDistance = Math.abs(segment.halfPlane.distanceToPoint(pos));
					if (distance >= profile.width / 2 || centerDistance >= segment.length / 2) continue;

					points.boundingBox.expandByPoint(pos);
					const svp = new THREE.Vector3().subVectors(pos, segment.start);
					mileage[accepted.length] = segmentDir.dot(svp) + segmentOffset;
					pos.sub(this.position);
					positions[3 * accepted.length + 0] = pos.x;
					positions[3 * accepted.length + 1] = pos.y;
					positions[3 * accepted.length + 2] = pos.z;
					accepted.push(i);
				}

				if (accepted.length === 0) continue;

				points.data.position = positions.subarray(0, accepted.length * 3);
				points.data.mileage = mileage.subarray(0, accepted.length);
				for (const attributeName of Object.keys(node.geometry.attributes)) {
					if (attributeName === 'position' || attributeName === 'indices') continue;
					const attribute = node.geometry.attributes[attributeName];
					const numElements = attribute.array.length / numPoints;
					const filtered = new (attribute.array.constructor as any)(numElements * accepted.length);
					for (let i = 0; i < accepted.length; i++) {
						const start = accepted[i] * numElements;
						filtered.set(attribute.array.subarray(start, start + numElements), i * numElements);
					}
					points.data[attributeName] = filtered;
				}
				points.numPoints = accepted.length;
				segment.points.add(points);
			}

			if (node.getChildren) {
				for (const child of node.getChildren(childrenScratch)) {
					if (child) stack.push(child);
				}
			}
		}

		for (const segment of data.segments) {
			data.boundingBox.union(segment.points.boundingBox);
		}
		return data;
	}

	public getProfile(start: any, end: any, width: number, depth: number, callback?: (res: any) => void): any {
		const profile = { points: [start, end], width };
		if (callback) {
			const request = new ProfileRequest(this, profile, depth, callback);
			this.profileRequests.push(request);
			return request;
		}

		return this.sampleProfile(profile, depth ?? Number.MAX_VALUE);
	}

	public getVisibleExtent(): THREE.Box3 {
		return this.visibleBounds.clone().applyMatrix4(this.matrixWorld);
	}

	public intersectsPoint(position: THREE.Vector3): boolean {
		const rootAvailable = this.pcoGeometry.root && this.pcoGeometry.root.geometry;
		if (!rootAvailable) return false;

		if (!this.signedDistanceField) {
			const resolution = 32;
			const field = new Float32Array(Math.pow(resolution, 3)).fill(Infinity);
			const positions = this.pcoGeometry.root.geometry.attributes.position;
			const boundingBox = this.boundingBox;
			const n = positions.count;

			for (let i = 0; i < n; i += 3) {
				const x = positions.array[3 * i + 0];
				const y = positions.array[3 * i + 1];
				const z = positions.array[3 * i + 2];

				const ix = parseInt(String(Math.min(resolution * (x / boundingBox.max.x), resolution - 1)), 10);
				const iy = parseInt(String(Math.min(resolution * (y / boundingBox.max.y), resolution - 1)), 10);
				const iz = parseInt(String(Math.min(resolution * (z / boundingBox.max.z), resolution - 1)), 10);

				const index = ix + iy * resolution + iz * resolution * resolution;
				field[index] = 0;
			}

			this.signedDistanceField = { resolution, field };
		}

		const sdf = this.signedDistanceField;
		const boundingBox = this.boundingBox;
		const toObjectSpace = this.matrixWorld.clone().invert();
		const objPos = position.clone().applyMatrix4(toObjectSpace);
		const resolution = sdf.resolution;

		const ix = parseInt(String(resolution * (objPos.x / boundingBox.max.x)), 10);
		const iy = parseInt(String(resolution * (objPos.y / boundingBox.max.y)), 10);
		const iz = parseInt(String(resolution * (objPos.z / boundingBox.max.z)), 10);

		if (ix < 0 || iy < 0 || iz < 0) return false;
		if (ix >= resolution || iy >= resolution || iz >= resolution) return false;

		const index = ix + iy * resolution + iz * resolution * resolution;
		return sdf.field[index] === 0;
	}

	public pick(viewer: any, camera: any, ray: THREE.Ray, params: any = {}): any {
		const renderer = viewer.renderer;
		const pRenderer = viewer.pRenderer;
		performance.mark('pick-start');

		const getVal = (a: any, b: any) => a !== undefined ? a : b;
		const pickWindowSize = getVal(params.pickWindowSize, 65);
		const size = renderer.getSize(new THREE.Vector2());

		const width = Math.ceil(getVal(params.width, size.width));
		const height = Math.ceil(getVal(params.height, size.height));
		const pointSizeType = getVal(params.pointSizeType, this.material.pointSizeType);
		const pointSize = getVal(params.pointSize, this.material.size);

		const nodes = this.nodesOnRay(this.visibleNodes, ray);
		if (nodes.length === 0) return null;

		if (!this.pickState) {
			const scene = new THREE.Scene();
			const material = new PointCloudMaterial();
			material.activeAttributeName = 'indices';
			const renderTarget = new THREE.WebGLRenderTarget(1, 1, {
				minFilter: THREE.LinearFilter,
				magFilter: THREE.NearestFilter,
				format: THREE.RGBAFormat,
			});

			this.pickState = { renderTarget, material, scene };
		}

		const pickState = this.pickState;
		const pickMaterial = pickState.material;

		pickMaterial.pointSizeType = pointSizeType;
		pickMaterial.shape = PointShape.PARABOLOID;
		pickMaterial.uniforms.uFilterReturnNumberRange.value = this.material.uniforms.uFilterReturnNumberRange.value;
		pickMaterial.uniforms.uFilterNumberOfReturnsRange.value = this.material.uniforms.uFilterNumberOfReturnsRange.value;
		pickMaterial.uniforms.uFilterGPSTimeClipRange.value = this.material.uniforms.uFilterGPSTimeClipRange.value;
		pickMaterial.uniforms.uFilterPointSourceIDClipRange.value = this.material.uniforms.uFilterPointSourceIDClipRange.value;
		pickMaterial.activeAttributeName = 'indices';
		pickMaterial.size = pointSize;
		pickMaterial.uniforms.minSize.value = this.material.uniforms.minSize.value;
		pickMaterial.uniforms.maxSize.value = this.material.uniforms.maxSize.value;
		pickMaterial.classification = this.material.classification;
		pickMaterial.recomputeClassification();

		if (params.pickClipped) {
			pickMaterial.clipBoxes = this.material.clipBoxes;
			pickMaterial.uniforms.clipBoxes = this.material.uniforms.clipBoxes;
			if (this.material.clipTask === ClipTask.HIGHLIGHT) {
				pickMaterial.clipTask = ClipTask.NONE;
			} else {
				pickMaterial.clipTask = this.material.clipTask;
			}
			pickMaterial.clipMethod = this.material.clipMethod;
		} else {
			pickMaterial.clipBoxes = [];
		}

		this.updateMaterial(pickMaterial, nodes, camera, renderer);
		pickState.renderTarget.setSize(width, height);

		const pixelPos = new THREE.Vector2(params.x, params.y);
		const gl = renderer.getContext();
		gl.enable(gl.SCISSOR_TEST);
		gl.scissor(
			parseInt(String(pixelPos.x - (pickWindowSize - 1) / 2), 10),
			parseInt(String(pixelPos.y - (pickWindowSize - 1) / 2), 10),
			parseInt(String(pickWindowSize), 10),
			parseInt(String(pickWindowSize), 10)
		);

		renderer.state.buffers.depth.setTest(pickMaterial.depthTest);
		renderer.state.buffers.depth.setMask(pickMaterial.depthWrite);
		renderer.state.setBlending(THREE.NoBlending);

		renderer.setRenderTarget(pickState.renderTarget);
		gl.clearColor(0, 0, 0, 0);
		renderer.clear(true, true, true);

		const tmp = this.material;
		this.material = pickMaterial;
		pRenderer.renderOctree(this, nodes, camera, pickState.renderTarget);
		this.material = tmp;

		const clamp = (number: number, min: number, max: number) => Math.min(Math.max(min, number), max);
		const x = parseInt(String(clamp(pixelPos.x - (pickWindowSize - 1) / 2, 0, width)), 10);
		const y = parseInt(String(clamp(pixelPos.y - (pickWindowSize - 1) / 2, 0, height)), 10);
		const w = parseInt(String(Math.min(x + pickWindowSize, width) - x), 10);
		const h = parseInt(String(Math.min(y + pickWindowSize, height) - y), 10);

		const pixelCount = w * h;
		const buffer = new Uint8Array(4 * pixelCount);
		gl.readPixels(x, y, pickWindowSize, pickWindowSize, gl.RGBA, gl.UNSIGNED_BYTE, buffer);

		renderer.setRenderTarget(null);
		renderer.state.reset();
		renderer.setScissorTest(false);
		gl.disable(gl.SCISSOR_TEST);

		const pixels = buffer;
		const ibuffer = new Uint32Array(buffer.buffer);
		const hits: any[] = [];

		for (let u = 0; u < pickWindowSize; u++) {
			for (let v = 0; v < pickWindowSize; v++) {
				const offset = (u + v * pickWindowSize);
				const distance = Math.pow(u - (pickWindowSize - 1) / 2, 2) + Math.pow(v - (pickWindowSize - 1) / 2, 2);

				const pcIndex = pixels[4 * offset + 3];
				pixels[4 * offset + 3] = 0;
				const pIndex = ibuffer[offset];

				if (!(pcIndex === 0 && pIndex === 0) && (pcIndex !== undefined) && (pIndex !== undefined)) {
					const hit = { pIndex, pcIndex, distanceToCenter: distance };
					if (params.all) {
						hits.push(hit);
					} else {
						if (hits.length > 0) {
							if (distance < hits[0].distanceToCenter) {
								hits[0] = hit;
							}
						} else {
							hits.push(hit);
						}
					}
				}
			}
		}

		for (const hit of hits) {
			const point: Record<string, any> = {};
			if (!nodes[hit.pcIndex]) return null;

			const node = nodes[hit.pcIndex];
			const pc = node.sceneNode;
			const geometry = node.geometryNode.geometry;

			for (const attributeName in geometry.attributes) {
				const attribute = geometry.attributes[attributeName];

				if (attributeName === 'position') {
					const px = attribute.array[3 * hit.pIndex + 0];
					const py = attribute.array[3 * hit.pIndex + 1];
					const pz = attribute.array[3 * hit.pIndex + 2];

					const position = new THREE.Vector3(px, py, pz);
					position.applyMatrix4(pc.matrixWorld);
					point[attributeName] = position;
				} else if (attributeName !== 'indices') {
					let values = attribute.array.slice(attribute.itemSize * hit.pIndex, attribute.itemSize * (hit.pIndex + 1));
					if (attribute.potree) {
						const { scale, offset } = attribute.potree;
						values = values.map((val: number) => val / scale + offset);
					}
					point[attributeName] = values;
				}
			}

			hit.point = point;
		}

		performance.mark('pick-end');
		performance.measure('pick', 'pick-start', 'pick-end');

		if (params.all) {
			return hits.map(hit => hit.point);
		} else {
			return hits.length === 0 ? null : hits[0].point;
		}
	}

	public * getFittedBoxGen(boxNode: THREE.Object3D): Generator<THREE.Object3D | void, void, unknown> {
		const shrinkedLocalBounds = new THREE.Box3();
		const worldToBox = boxNode.matrixWorld.clone().invert();

		for (const node of this.visibleNodes) {
			if (!node.sceneNode) continue;

			const buffer = node.geometryNode.buffer;
			const posOffset = buffer.offset('position');
			const stride = buffer.stride;
			const view = new DataView(buffer.data);
			const objectToBox = new THREE.Matrix4().multiplyMatrices(worldToBox, node.sceneNode.matrixWorld);

			const pos = new THREE.Vector4();
			for (let i = 0; i < buffer.numElements; i++) {
				const x = view.getFloat32(i * stride + posOffset + 0, true);
				const y = view.getFloat32(i * stride + posOffset + 4, true);
				const z = view.getFloat32(i * stride + posOffset + 8, true);

				pos.set(x, y, z, 1);
				pos.applyMatrix4(objectToBox);

				if (-0.5 < pos.x && pos.x < 0.5 && -0.5 < pos.y && pos.y < 0.5 && -0.5 < pos.z && pos.z < 0.5) {
					shrinkedLocalBounds.expandByPoint(pos as any);
				}
			}
			yield;
		}

		const fittedPosition = shrinkedLocalBounds.getCenter(new THREE.Vector3()).applyMatrix4(boxNode.matrixWorld);
		const fitted = new THREE.Object3D();
		fitted.position.copy(fittedPosition);
		fitted.scale.copy(boxNode.scale);
		fitted.rotation.copy(boxNode.rotation);

		const ds = new THREE.Vector3().subVectors(shrinkedLocalBounds.max, shrinkedLocalBounds.min);
		fitted.scale.multiply(ds);

		yield fitted;
	}

	public getFittedBox(boxNode: THREE.Object3D, maxLevel: number = Infinity): THREE.Object3D {
		const shrinkedLocalBounds = new THREE.Box3();
		const worldToBox = boxNode.matrixWorld.clone().invert();

		for (const node of this.visibleNodes) {
			if (!node.sceneNode || node.getLevel() > maxLevel) continue;

			const buffer = node.geometryNode.buffer;
			const posOffset = buffer.offset('position');
			const stride = buffer.stride;
			const view = new DataView(buffer.data);
			const objectToBox = new THREE.Matrix4().multiplyMatrices(worldToBox, node.sceneNode.matrixWorld);

			const pos = new THREE.Vector4();
			for (let i = 0; i < buffer.numElements; i++) {
				const x = view.getFloat32(i * stride + posOffset + 0, true);
				const y = view.getFloat32(i * stride + posOffset + 4, true);
				const z = view.getFloat32(i * stride + posOffset + 8, true);

				pos.set(x, y, z, 1);
				pos.applyMatrix4(objectToBox);

				if (-0.5 < pos.x && pos.x < 0.5 && -0.5 < pos.y && pos.y < 0.5 && -0.5 < pos.z && pos.z < 0.5) {
					shrinkedLocalBounds.expandByPoint(pos as any);
				}
			}
		}

		const fittedPosition = shrinkedLocalBounds.getCenter(new THREE.Vector3()).applyMatrix4(boxNode.matrixWorld);
		const fitted = new THREE.Object3D();
		fitted.position.copy(fittedPosition);
		fitted.scale.copy(boxNode.scale);
		fitted.rotation.copy(boxNode.rotation);

		const ds = new THREE.Vector3().subVectors(shrinkedLocalBounds.max, shrinkedLocalBounds.min);
		fitted.scale.multiply(ds);

		return fitted;
	}

	public get progress(): number {
		return this.visibleGeometry.length > 0 ? this.visibleNodes.length / this.visibleGeometry.length : 1;
	}

	public find(name: string): any {
		let node: any = null;
		for (const char of name) {
			if (char === 'r') {
				node = this.root;
			} else if (node && node.children) {
				node = node.children[char];
			}
		}
		return node;
	}

	/**
	 * Aborts every in-flight request belonging to this cloud (hierarchy fetches are abortable;
	 * point-buffer responses that arrive later are discarded by `toTreeNode`).
	 */
	public abortLoading(): void {
		const visited = new Set<unknown>();
		const stack: unknown[] = [this.pcoGeometry?.root, this.root];
		while (stack.length > 0) {
			const node = stack.pop();
			if (!node || visited.has(node) || typeof node !== 'object') continue;
			visited.add(node);
			if ('abortLoading' in node && typeof node.abortLoading === 'function') {
				node.abortLoading();
			}
			if ('children' in node) {
				const children = node.children;
				if (Array.isArray(children)) {
					for (const child of children) stack.push(child);
				} else if (children && typeof children === 'object') {
					for (const key of Object.keys(children)) {
						stack.push((children as Record<string, unknown>)[key]);
					}
				}
			}
			if ('geometryNode' in node && node.geometryNode) stack.push(node.geometryNode);
		}
	}

	/**
	 * Releases GPU resources, aborts in-flight requests and detaches every node.
	 * Safe to call repeatedly. After disposal the tree cannot be reused; load a new one.
	 */
	public dispose(): void {
		if (this.disposed) return;
		this.disposed = true;

		this.abortLoading();

		for (const request of this.profileRequests) {
			if (request && typeof request.cancel === 'function') {
				request.cancel();
			}
		}
		this.profileRequests = [];

		// Dispose every geometry node reachable from the geometry tree. `PointCloudOctreeGeometryNode.dispose`
		// clears the GPU BufferGeometry and runs the scene-node teardown handler registered by `toTreeNode`.
		const visited = new Set<unknown>();
		const stack: unknown[] = [this.pcoGeometry?.root];
		if (this.pcoGeometry?.nodes && typeof this.pcoGeometry.nodes === 'object') {
			for (const key of Object.keys(this.pcoGeometry.nodes)) {
				stack.push((this.pcoGeometry.nodes as Record<string, unknown>)[key]);
			}
		}
		while (stack.length > 0) {
			const node = stack.pop();
			if (!node || visited.has(node) || typeof node !== 'object') continue;
			visited.add(node);
			if ('children' in node) {
				const children = node.children;
				if (children && typeof children === 'object') {
					for (const key of Object.keys(children)) {
						stack.push((children as Record<string, unknown>)[key]);
					}
				}
			}
			// Terminal teardown: `destroy()` marks the node dead so late loads are rejected; fall back
			// to `dispose()` for node implementations that predate it (reloadable eviction).
			if ('destroy' in node && typeof node.destroy === 'function') {
				node.destroy();
			} else if ('dispose' in node && typeof node.dispose === 'function') {
				node.dispose();
			}
			lru.remove(node);
			// Some node implementations (e.g. the Potree 2.0 loader's root node) skip disposing their
			// own BufferGeometry; release it here so removal always frees GPU memory.
			if ('geometry' in node) {
				const geometry = node.geometry;
				if (typeof geometry === 'object' && geometry !== null && 'dispose' in geometry && typeof geometry.dispose === 'function') {
					geometry.dispose();
					node.geometry = null;
				}
			}
			if ('oneTimeDisposeHandlers' in node && Array.isArray(node.oneTimeDisposeHandlers)) {
				for (const handler of node.oneTimeDisposeHandlers) {
					if (typeof handler === 'function') handler();
				}
				node.oneTimeDisposeHandlers = [];
			}
		}

		// Remove any scene nodes that did not get a dispose handler (e.g. a root geometry node).
		while (this.children.length > 0) {
			this.remove(this.children[0]);
		}

		if (this.pickState) {
			this.pickState.renderTarget.dispose();
			this.pickState.material.dispose();
			this.pickState = undefined;
		}

		this.material.dispose();

		this.visibleNodeTextureOffsets = undefined;
		this.boundingBoxNodes = [];
		this.visibleNodes = [];
		this.visibleGeometry = [];
		this.loadQueue = [];
		this.signedDistanceField = undefined;
		forgetPointcloud(this);

		// `dispose` is a known Object3D event, so the extra payload is passed through a variable to
		// avoid the literal excess-property check.
		const disposeEvent = { type: 'dispose' as const, pointcloud: this };
		this.dispatchEvent(disposeEvent);

		super.dispose();
	}
}
