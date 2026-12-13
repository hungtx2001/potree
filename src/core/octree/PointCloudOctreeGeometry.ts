import * as THREE from 'three';
import { PointCloudTreeNode } from './PointCloudTree.js';
import { Utils } from '../utils/Utils.js';
import { nextNodeId } from '../utils/NodeId.js';
import { runtime } from '../runtime/runtime.js';

export class PointCloudOctreeGeometry {
	public url: string | null = null;
	public octreeDir: string | null = null;
	public spacing: number = 0;
	public boundingBox: THREE.Box3 | null = null;
	public tightBoundingBox: THREE.Box3 | null = null;
	public boundingSphere: THREE.Sphere | null = null;
	public tightBoundingSphere: THREE.Sphere | null = null;
	public root: PointCloudOctreeGeometryNode | null = null;
	public nodes: Record<string, PointCloudOctreeGeometryNode> | null = null;
	public pointAttributes: any = null;
	public hierarchyStepSize: number = -1;
	public loader: any = null;
	public projection: any = null;
	public offset: THREE.Vector3 = new THREE.Vector3(0, 0, 0);

	constructor() {
		this.url = null;
		this.octreeDir = null;
		this.spacing = 0;
		this.boundingBox = null;
		this.root = null;
		this.nodes = null;
		this.pointAttributes = null;
		this.hierarchyStepSize = -1;
		this.loader = null;
	}
}

export class PointCloudOctreeGeometryNode extends PointCloudTreeNode {

	public id: number;
	public name: string;
	public index: number;
	public pcoGeometry: PointCloudOctreeGeometry;
	public geometry: any = null;
	public boundingBox: THREE.Box3;
	public boundingSphere: THREE.Sphere;
	public children: Record<number, PointCloudOctreeGeometryNode> = {};
	public numPoints: number = 0;
	public level: number = 0;
	public loaded: boolean = false;
	public loading: boolean = false;
	public oneTimeDisposeHandlers: (() => void)[] = [];
	public parent: PointCloudOctreeGeometryNode | null = null;
	public spacing: number = 0;
	public hasChildren: boolean = false;
	public byteOffset?: number;
	public byteSize?: number;
	/** Set once the node (or its whole tree) has been disposed; late loads must not upload. */
	public disposed: boolean = false;
	/** Monotonic attempt id: a reload invalidates callbacks from the previous attempt. */
	public loadRequest: number = 0;
	private hierarchyAbort: AbortController | null = null;

	constructor(name: string, pcoGeometry: PointCloudOctreeGeometry, boundingBox: THREE.Box3) {
		super();

		this.id = nextNodeId();
		this.name = name;
		this.index = parseInt(name.charAt(name.length - 1), 10) || 0;
		this.pcoGeometry = pcoGeometry;
		this.geometry = null;
		this.boundingBox = boundingBox;
		this.boundingSphere = boundingBox.getBoundingSphere(new THREE.Sphere());
		this.children = {};
		this.numPoints = 0;
		this.level = 0;
		this.loaded = false;
		this.oneTimeDisposeHandlers = [];
	}

	public isGeometryNode(): boolean {
		return true;
	}

	public getLevel(): number {
		return this.level;
	}

	public isTreeNode(): boolean {
		return false;
	}

	public isLoaded(): boolean {
		return this.loaded;
	}

	public getBoundingSphere(): THREE.Sphere {
		return this.boundingSphere;
	}

	public getBoundingBox(): THREE.Box3 {
		return this.boundingBox;
	}

	/** Fill an optional caller-owned array to avoid per-frame allocation in visibility traversal. */
	public getChildren(target: PointCloudOctreeGeometryNode[] = []): PointCloudOctreeGeometryNode[] {
		target.length = 0;
		for (let i = 0; i < 8; i++) {
			if (this.children[i]) {
				target.push(this.children[i]);
			}
		}
		return target;
	}

	public getURL(): string {
		let url = '';
		const version = this.pcoGeometry.loader.version;

		if (version.equalOrHigher('1.5')) {
			url = `${this.pcoGeometry.octreeDir}/${this.getHierarchyPath()}/${this.name}`;
		} else if (version.equalOrHigher('1.4')) {
			url = `${this.pcoGeometry.octreeDir}/${this.name}`;
		} else if (version.upTo('1.3')) {
			url = `${this.pcoGeometry.octreeDir}/${this.name}`;
		}

		return url;
	}

	public getHierarchyPath(): string {
		let path = 'r/';
		const hierarchyStepSize = this.pcoGeometry.hierarchyStepSize;
		const indices = this.name.substring(1);

		const numParts = Math.floor(indices.length / hierarchyStepSize);
		for (let i = 0; i < numParts; i++) {
			path += `${indices.substring(i * hierarchyStepSize, (i + 1) * hierarchyStepSize)}/`;
		}

		path = path.slice(0, -1);
		return path;
	}

	public addChild(child: PointCloudOctreeGeometryNode): void {
		this.children[child.index] = child;
		child.parent = this;
	}

	public load(): void {
		if (this.disposed || this.loading === true || this.loaded === true || runtime.numNodesLoading >= runtime.maxNodesLoading) {
			return;
		}

		this.loadRequest++;
		this.loading = true;
		runtime.numNodesLoading++;

		if (this.pcoGeometry.loader.version.equalOrHigher('1.5')) {
			if ((this.level % this.pcoGeometry.hierarchyStepSize) === 0 && this.hasChildren) {
				this.loadHierachyThenPoints();
			} else {
				this.loadPoints();
			}
		} else {
			this.loadPoints();
		}
	}

	public loadPoints(): void {
		this.pcoGeometry.loader.load(this);
	}

	public loadHierachyThenPoints(): void {
		// oxlint-disable-next-line no-this-alias -- legacy hierarchy callback owns a stable node alias
		const node = this;

		const callback = (targetNode: PointCloudOctreeGeometryNode, hbuffer: ArrayBuffer) => {
			const view = new DataView(hbuffer);
			const stack: { children: number; numPoints: number; name: string }[] = [];
			const children = view.getUint8(0);
			const numPoints = view.getUint32(1, true);
			targetNode.numPoints = numPoints;
			stack.push({ children, numPoints, name: targetNode.name });

			const decoded: { children: number; numPoints: number; name: string }[] = [];
			let offset = 5;

			while (stack.length > 0) {
				const snode = stack.shift()!;
				let mask = 1;
				for (let i = 0; i < 8; i++) {
					if ((snode.children & mask) !== 0) {
						const childName = snode.name + i;
						const childChildren = view.getUint8(offset);
						const childNumPoints = view.getUint32(offset + 1, true);

						stack.push({ children: childChildren, numPoints: childNumPoints, name: childName });
						decoded.push({ children: childChildren, numPoints: childNumPoints, name: childName });

						offset += 5;
					}
					mask = mask * 2;
				}

				if (offset === hbuffer.byteLength) {
					break;
				}
			}

			const nodes: Record<string, PointCloudOctreeGeometryNode> = {};
			nodes[targetNode.name] = targetNode;
			const pco = targetNode.pcoGeometry;

			for (let i = 0; i < decoded.length; i++) {
				const name = decoded[i].name;
				const decodedNumPoints = decoded[i].numPoints;
				const index = parseInt(name.charAt(name.length - 1), 10);
				const parentName = name.substring(0, name.length - 1);
				const parentNode = nodes[parentName];
				const level = name.length - 1;
				const boundingBox = Utils.createChildAABB(parentNode.boundingBox, index);

				const currentNode = new PointCloudOctreeGeometryNode(name, pco, boundingBox);
				currentNode.level = level;
				currentNode.numPoints = decodedNumPoints;
				currentNode.hasChildren = decoded[i].children > 0;
				currentNode.spacing = pco.spacing / Math.pow(2, level);
				parentNode.addChild(currentNode);
				nodes[name] = currentNode;
			}

			targetNode.loadPoints();
		};

		if ((node.level % node.pcoGeometry.hierarchyStepSize) === 0) {
			const hurl = `${node.pcoGeometry.octreeDir}/${node.getHierarchyPath()}/${node.name}.hrc`;

			const request = node.loadRequest;
			const abort = new AbortController();
			node.hierarchyAbort = abort;

			fetch(hurl, { signal: abort.signal })
				.then(response => {
					if (!response.ok) {
						throw new Error(`Failed to load file! HTTP status: ${response.status}, file: ${hurl}`);
					}
					return response.arrayBuffer();
				})
				.then(hbuffer => {
					if (node.hierarchyAbort === abort) node.hierarchyAbort = null;
					// A reload after abort must own the response, not the previous attempt.
					if (node.disposed || node.loadRequest !== request) return;
					callback(node, hbuffer);
				})
				.catch((e: unknown) => {
					if (node.hierarchyAbort === abort) node.hierarchyAbort = null;
					if (node.disposed || node.loadRequest !== request) return;
					// `abortLoading()` may have released the slot already; only release it
					// here when this request still owns it.
					if (node.loading) {
						node.loading = false;
						runtime.numNodesLoading = Math.max(0, runtime.numNodesLoading - 1);
					}
					if (isAbortError(e)) {
						return;
					}
					console.log('Error loading point cloud hierarchy: ' + e);
				});
		}
	}

	public getNumPoints(): number {
		return this.numPoints;
	}

	/**
	 * Aborts every in-flight request owned by this node. The node stays reloadable, so this is
	 * also what an LRU eviction (see `dispose`) needs.
	 */
	public abortLoading(): void {
		this.hierarchyAbort?.abort();
		this.hierarchyAbort = null;
		// Release the global loading slot exactly once. A later worker response sees
		// `loading === false` and must not decrement it again.
		if (this.loading) {
			this.loading = false;
			runtime.numNodesLoading = Math.max(0, runtime.numNodesLoading - 1);
		}
	}

	/**
	 * Reloadable eviction (LRU `freeMemory` calls this): releases the GPU BufferGeometry and the
	 * scene-node teardown handlers, but keeps the node reloadable via `load()`.
	 */
	public dispose(): void {
		this.abortLoading();
		if (this.geometry) {
			this.geometry.dispose();
			this.geometry = null;
		}
		this.loaded = false;
		this.loading = false;

		this.dispatchEvent({ type: 'dispose' });

		for (let i = 0; i < this.oneTimeDisposeHandlers.length; i++) {
			const handler = this.oneTimeDisposeHandlers[i];
			handler();
		}
		this.oneTimeDisposeHandlers = [];
	}

	/**
	 * Terminal teardown (tree removal): after this the node never loads again and any late
	 * point-buffer response is rejected before GPU upload.
	 */
	public destroy(): void {
		this.disposed = true;
		this.abortLoading();
		this.dispose();
	}
}

function isAbortError(e: unknown): boolean {
	return typeof e === 'object' && e !== null && 'name' in e && e.name === 'AbortError';
}
