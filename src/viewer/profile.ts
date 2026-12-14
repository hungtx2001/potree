
import * as THREE from 'three';

import { Utils } from "../core/utils/Utils.js";
import { Points } from "../core/octree/Points.js";
import { PointCloudTree } from "../core/octree/PointCloudTree.js";
import { EventDispatcher } from "../core/EventDispatcher.js";
import { Renderer } from "../core/rendering/PotreeRenderer.js";
import { PointCloudMaterial } from "../core/materials/PointCloudMaterial.js";
import { PointSizeType } from "../core/types.js";
import { Exporters } from "../core/tools/Exporters.js";
import type { ExportablePoint } from "../core/tools/Exporters.js";


class ProfileScale {
	[key: string]: any;
	_domain: any;
	_range: any;

	constructor(domain = [0, 1], range = [0, 1]) {
		this._domain = domain;
		this._range = range;
	}

	domain(d) {
		if (d === undefined) return this._domain;
		this._domain = d;
		return this;
	}

	range(r) {
		if (r === undefined) return this._range;
		this._range = r;
		return this;
	}

	apply(val) {
		const [d0, d1] = this._domain;
		const [r0, r1] = this._range;
		if (d1 === d0) return r0;
		return ((val - d0) / (d1 - d0)) * (r1 - r0) + r0;
	}

	invert(pixel) {
		const [d0, d1] = this._domain;
		const [r0, r1] = this._range;
		if (r1 === r0) return d0;
		return ((pixel - r0) / (r1 - r0)) * (d1 - d0) + d0;
	}

	ticks(count = 10) {
		const [d0, d1] = this._domain;
		const span = d1 - d0;
		if (span === 0) return [d0];
		const rawStep = span / Math.max(1, count);
		const mag = Math.pow(10, Math.floor(Math.log10(Math.abs(rawStep)) || 0));
		let step = mag;
		if (rawStep / mag >= 5) step = 5 * mag;
		else if (rawStep / mag >= 2) step = 2 * mag;

		const start = Math.ceil(d0 / step) * step;
		const ticks: number[] = [];
		for (let val = start; val <= d1 + step * 0.001; val += step) {
			ticks.push(Number(val.toFixed(2)));
		}
		return ticks;
	}
}

function copyMaterial(source, target){

	for(let name of Object.keys(target.uniforms)){
		target.uniforms[name].value = source.uniforms[name].value;
	}

	target.gradientTexture = source.gradientTexture;
	target.visibleNodesTexture = source.visibleNodesTexture;
	target.classificationTexture = source.classificationTexture;
	target.matcapTexture = source.matcapTexture;

	target.activeAttributeName = source.activeAttributeName;
	target.ranges = source.ranges;

	//target.updateShaderSource();
}


class Batch{
	[key: string]: any;
	geometry: any;
	material: any;
	sceneNode: any;
	geometryNode: any;

	constructor(geometry: any, material: any){
		this.geometry = geometry;
		this.material = material;

		this.sceneNode = new THREE.Points(geometry, material);

		this.geometryNode = {
			estimatedSpacing: 1.0,
			geometry: geometry,
		};
	}

	getLevel(){
		return 0;
	}

}

class ProfileFakeOctree extends PointCloudTree{
	[key: string]: any;
	trueOctree: any;
	pcoGeometry: any;
	points: any[];
	visibleNodes: any[];
	material: any;
	batchSize: number;
	currentBatch: any;

	constructor(octree: any){
		super();

		this.trueOctree = octree;
		this.pcoGeometry = octree.pcoGeometry;
		this.points = [];
		this.visibleNodes = [];
		
		//this.material = this.trueOctree.material;
		this.material = new PointCloudMaterial();
		//this.material.copy(this.trueOctree.material);
		copyMaterial(this.trueOctree.material, this.material);
		this.material.pointSizeType = PointSizeType.FIXED;

		this.batchSize = 100 * 1000;
		this.currentBatch = null
	}

	/**
	 * three.js removed `BufferAttribute.updateRange`; keep both old and new APIs
	 * working so profile batches are uploaded instead of throwing.
	 */
	setAttributeUpdateRange(attribute, offset, count){
		if(attribute.updateRange){
			attribute.updateRange.offset = offset;
			attribute.updateRange.count = count;
		}else if(typeof attribute.addUpdateRange === 'function'){
			attribute.clearUpdateRanges?.();
			if(count > 0){
				attribute.addUpdateRange(offset, count);
			}
		}
		attribute.needsUpdate = true;
	}

	getAttribute(name){
		return this.trueOctree.getAttribute(name);
	}

	dispose(){
		for(let node of this.visibleNodes){
			node.geometry.dispose();
		}

		this.visibleNodes = [];
		this.currentBatch = null;
		this.points = [];
	}

	addPoints(data){
		// since each call to addPoints can deliver very very few points,
		// we're going to batch them into larger buffers for efficiency.

		if(this.currentBatch === null){
			this.currentBatch = this.createNewBatch(data);
		}

		this.points.push(data);


		let updateRange = {
			start: this.currentBatch.geometry.drawRange.count,
			count: 0
		};
		let projectedBox = new THREE.Box3();

		let truePos = new THREE.Vector3();

		for(let i = 0; i < data.numPoints; i++){

			if(updateRange.start + updateRange.count >= this.batchSize){
				// current batch full, start new batch

				for(let key of Object.keys(this.currentBatch.geometry.attributes)){
					this.setAttributeUpdateRange(this.currentBatch.geometry.attributes[key], updateRange.start, updateRange.count);
				}

				this.currentBatch.geometry.computeBoundingBox();
				this.currentBatch.geometry.computeBoundingSphere();

				this.currentBatch = this.createNewBatch(data);
				updateRange = {
					start: 0,
					count: 0
				};
			}

			truePos.set(
				data.data.position[3 * i + 0] + this.trueOctree.position.x,
				data.data.position[3 * i + 1] + this.trueOctree.position.y,
				data.data.position[3 * i + 2] + this.trueOctree.position.z,
			);

			let x = data.data.mileage[i];
			let y = 0;
			let z = truePos.z;

			projectedBox.expandByPoint(new THREE.Vector3(x, y, z));

			let index = updateRange.start + updateRange.count;
			let geometry = this.currentBatch.geometry;

			for(let attributeName of Object.keys(data.data)){
				let source = data.data[attributeName];
				let target = geometry.attributes[attributeName];
				let numElements = target.itemSize;
				
				for(let item = 0; item < numElements; item++){
					target.array[numElements * index + item] = source[numElements * i + item];
				}
			}

			{
				let position = geometry.attributes.position;

				position.array[3 * index + 0] = x;
				position.array[3 * index + 1] = y;
				position.array[3 * index + 2] = z;
			}

			updateRange.count++;
			this.currentBatch.geometry.drawRange.count++;
		}

		for(let key of Object.keys(this.currentBatch.geometry.attributes)){
			this.setAttributeUpdateRange(this.currentBatch.geometry.attributes[key], updateRange.start, updateRange.count);
		}

		data.projectedBox = projectedBox;

		this.projectedBox = this.points.reduce( (a, i) => a.union(i.projectedBox), new THREE.Box3());
	}

	createNewBatch(data){
		let geometry = new THREE.BufferGeometry();

		// create new batches with batch_size elements of the same type as the attribute
		for(let attributeName of Object.keys(data.data)){
			let buffer = data.data[attributeName];
			let numElements = buffer.length / data.numPoints; // 3 for pos, 4 for col, 1 for scalars
			let constructor = buffer.constructor;
			let normalized = false;
			
			if(this.trueOctree.root.sceneNode){
				if(this.trueOctree.root.sceneNode.geometry.attributes[attributeName]){
					normalized = this.trueOctree.root.sceneNode.geometry.attributes[attributeName].normalized;
				}
			}
			

			let batchBuffer = new constructor(numElements * this.batchSize);

			let bufferAttribute = new THREE.BufferAttribute(batchBuffer, numElements, normalized);
			(bufferAttribute as any).potree = {
				range: [0, 1],
			};

			geometry.setAttribute(attributeName, bufferAttribute);
		}

		geometry.drawRange.start = 0;
		geometry.drawRange.count = 0;

		let batch = new Batch(geometry, this.material);

		this.visibleNodes.push(batch);

		return batch;
	}
	
	computeVisibilityTextureData(){
		let data = new Uint8Array(this.visibleNodes.length * 4);
		let offsets = new Map();

		for(let i = 0; i < this.visibleNodes.length; i++){
			let node = this.visibleNodes[i];

			offsets[node] = i;
		}


		return {
			data: data,
			offsets: offsets,
		};
	}

}

/**
 * Build the ProfileWindow chrome. No ids from index.html are referenced: the
 * subtree is owned by the library and scoped under `.potree-profile-window`.
 */
function createProfileWindowRoot(doc: Document): HTMLElement {
	const root = doc.createElement('div');
	root.className = 'potree-profile-window';
	root.setAttribute('data-potree-profile', 'root');
	root.style.cssText = [
		'position:absolute',
		'inset:0',
		'display:none',
		'z-index:30',
		'background:rgba(9,13,22,0.94)',
		'color:#f8fafc',
		'font-family:Inter,system-ui,sans-serif',
	].join(';');

	const canvas = doc.createElement('div');
	canvas.className = 'potree-profile-canvas';
	canvas.setAttribute('data-potree-profile', 'canvas');
	canvas.style.cssText = 'position:absolute;inset:0 0 44px 0;overflow:hidden';

	const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
	svg.setAttribute('class', 'potree-profile-svg');
	svg.setAttribute('data-potree-profile', 'svg');
	svg.setAttribute('width', '100%');
	svg.setAttribute('height', '100%');
	svg.style.cssText = 'position:absolute;inset:0 0 44px 0;pointer-events:none;width:100%;height:100%';

	const actions = doc.createElement('div');
	actions.className = 'potree-profile-actions';
	actions.setAttribute('data-potree-profile', 'actions');
	actions.style.cssText = [
		'position:absolute',
		'left:0',
		'right:0',
		'bottom:0',
		'height:44px',
		'display:flex',
		'align-items:center',
		'gap:8px',
		'padding:0 12px',
		'background:rgba(2,6,23,0.92)',
		'border-top:1px solid rgba(148,163,184,0.25)',
	].join(';');

	const makeButton = (action: string, label: string): HTMLButtonElement => {
		const button = doc.createElement('button');
		button.type = 'button';
		button.className = 'potree-profile-action';
		button.setAttribute('data-potree-profile-action', action);
		button.style.cssText = [
			'background:rgba(148,163,184,0.12)',
			'border:1px solid rgba(148,163,184,0.3)',
			'color:inherit',
			'border-radius:6px',
			'padding:6px 10px',
			'font-size:12px',
			'cursor:pointer',
		].join(';');
		button.textContent = label;
		return button;
	};

	actions.appendChild(makeButton('close', 'Close'));
	actions.appendChild(makeButton('dxf2d', 'DXF 2D'));
	actions.appendChild(makeButton('dxf3d', 'DXF 3D'));
	actions.appendChild(makeButton('csv', 'CSV'));
	actions.appendChild(makeButton('las', 'LAS'));

	root.appendChild(canvas);
	root.appendChild(svg);
	root.appendChild(actions);
	return root;
}

export class ProfileWindow extends EventDispatcher {
	[key: string]: any;
	viewer: any;
	elRoot: HTMLElement | null;
	renderArea: HTMLElement | null;
	svg: any;
	mouseIsDown: boolean;
	projectedBox: THREE.Box3;
	pointclouds: Map<any, any>;
	numPoints: number;
	lastAddPointsTimestamp: any;
	mouse: THREE.Vector2;
	scale: THREE.Vector3;
	autoFitEnabled: boolean;
	autoFit: boolean;
	camera: any;
	scene: any;
	renderer: any;
	crossSize: any;

	constructor (viewer: any, container?: any) {
		super();

		this.viewer = viewer;
		this._cleanups = [];
		this._timers = new Set();
		this._destroyed = false;
		this._ownsRoot = false;
		this._injectedNodes = [];
		this._viewerPickSphereHandler = null;

		const externalRoot: HTMLElement | null = container && container.nodeType === 1 ? container : null;
		const parent: HTMLElement | null = viewer?.renderArea?.nodeType === 1
			? viewer.renderArea
			: (typeof document !== 'undefined' ? document.body : null);

		let rootEl: HTMLElement | null = externalRoot;
		let built: HTMLElement | null = null;
		if (!rootEl) {
			built = createProfileWindowRoot(document);
			rootEl = built;
			this._ownsRoot = true;
			if (parent) parent.appendChild(rootEl);
		}

		// Reuse legacy markup when a consumer supplies its own container, otherwise
		// inject the library-owned chrome so the window is never inert.
		const chrome = built ?? createProfileWindowRoot(document);
		const adopt = (selector: string, selector2: string, builtSelector: string): HTMLElement | null => {
			const existing = rootEl?.querySelector(selector) || rootEl?.querySelector(selector2);
			if (existing) return existing as HTMLElement;
			const node = chrome.querySelector(builtSelector);
			if (node && rootEl) {
				rootEl.appendChild(node);
				if (!built) this._injectedNodes.push(node as HTMLElement);
				return node as HTMLElement;
			}
			return null;
		};

		this.elRoot = rootEl;
		this.renderArea = adopt('[data-potree-profile="canvas"]', '#profileCanvasContainer', '[data-potree-profile="canvas"]') || rootEl;
		this.svg = adopt('[data-potree-profile="svg"]', 'svg#profileSVG', '[data-potree-profile="svg"]');
		if (externalRoot) {
			adopt('[data-potree-profile="actions"]', '#profileToolbar', '[data-potree-profile="actions"]');
		}
		this.mouseIsDown = false;

		this.projectedBox = new THREE.Box3();
		this.pointclouds = new Map();
		this.numPoints = 0;
		this.lastAddPointsTimestamp = undefined;

		this.mouse = new THREE.Vector2(0, 0);
		this.scale = new THREE.Vector3(1, 1, 1);

		this.autoFitEnabled = true;
		this.autoFit = false;

		this.enabled = false;
		this.wireProfileActions();

		this.initTHREE();
		this.initSVG();
		this.initListeners();

		this.pRenderer = new Renderer(this.renderer);
	}

	/** Track a listener and return a disposer. */
	_on (target: any, type: string, handler: any, options?: any) {
		if (!target?.addEventListener) return () => {};
		target.addEventListener(type, handler, options);
		const cleanup = () => target.removeEventListener(type, handler, options);
		this._cleanups.push(cleanup);
		return cleanup;
	}

	_timer (callback: () => void, delay: number) {
		const id = setTimeout(() => {
			this._timers.delete(id);
			callback();
		}, delay);
		this._timers.add(id);
		return id;
	}

	wireProfileActions () {
		if (!this.elRoot) return;
		const root = this.elRoot as HTMLElement;
		const actions: Array<[string, () => void]> = [
			['close', () => this.hide()],
			['dxf2d', () => this.downloadFile(this.exportDXF(true), 'profile_2d.dxf')],
			['dxf3d', () => this.downloadFile(this.exportDXF(false), 'profile_3d.dxf')],
			['csv', () => this.downloadFile(this.exportCSV(), 'profile.csv')],
			['las', () => this.downloadFile(this.exportLAS(), 'profile.las')],
		];

		for (const [action, handler] of actions) {
			const button = root.querySelector(`[data-potree-profile-action="${action}"]`);
			if (button) this._on(button, 'click', handler);
		}
	}

	initListeners () {
		this._on(window, 'resize', () => {
			if (this.enabled) {
				this.render();
			}
		});

		const inputElement = this.renderer?.domElement ?? this.renderArea;
		if (inputElement) {
			this._on(inputElement, 'mousedown', () => {
				this.mouseIsDown = true;
			});

			this._on(inputElement, 'mouseup', () => {
				this.mouseIsDown = false;
			});
		}

		const viewerPickSphereSizeHandler = () => {
			if (this._destroyed) return;
			let camera = this.viewer.scene.getActiveCamera();
			let domElement = this.viewer.renderer.domElement;
			let distance = this.viewerPickSphere.position.distanceTo(camera.position);
			let pr = Utils.projectedRadius(1, camera, distance, domElement.clientWidth, domElement.clientHeight);
			let scale = (10 / pr);
			this.viewerPickSphere.scale.set(scale, scale, scale);
		};
		this._viewerPickSphereHandler = viewerPickSphereSizeHandler;

		const onMouseMove = (e) => {
			if (this._destroyed || this.pointclouds.size === 0) {
				return;
			}

			const renderEl = this.renderArea instanceof HTMLElement ? this.renderArea : null;
			if (!renderEl) return;

			let rect = renderEl.getBoundingClientRect();
			let x = e.clientX - rect.left;
			let y = e.clientY - rect.top;

			let newMouse = new THREE.Vector2(x, y);

			if (this.mouseIsDown) {
				// DRAG
				this.autoFit = false;
				this.lastDrag = new Date().getTime();

				let cPos = [this.scaleX.invert(this.mouse.x), this.scaleY.invert(this.mouse.y)];
				let ncPos = [this.scaleX.invert(newMouse.x), this.scaleY.invert(newMouse.y)];

				this.camera.position.x -= ncPos[0] - cPos[0];
				this.camera.position.z -= ncPos[1] - cPos[1];

				this.render();
			} else if (this.pointclouds.size > 0) {
				// FIND HOVERED POINT
				let radius = Math.abs(this.scaleX.invert(0) - this.scaleX.invert(40));
				let mileage = this.scaleX.invert(newMouse.x);
				let elevation = this.scaleY.invert(newMouse.y);

				let closest = this.selectPoint(mileage, elevation, radius);

				if (closest) {
					let point = closest.point;

					let position = new Float64Array([
						point.position[0] + closest.pointcloud.position.x,
						point.position[1] + closest.pointcloud.position.y,
						point.position[2] + closest.pointcloud.position.z
					]);

					this.pickSphere.visible = true;
					this.pickSphere.scale.set(0.5 * radius, 0.5 * radius, 0.5 * radius);
					this.pickSphere.position.set(point.mileage, 0, position[2]);

					this.viewerPickSphere.position.set(...position);

					if(!this.viewer.scene.scene.children.includes(this.viewerPickSphere)){
						this.viewer.scene.scene.add(this.viewerPickSphere);
						if(!this.viewer.hasEventListener("update", viewerPickSphereSizeHandler)){
							this.viewer.addEventListener("update", viewerPickSphereSizeHandler);
						}
					}

					const attributes = {};
					for (let attributeName of Object.keys(point)) {
						if (attributeName === 'normal') continue;
						let value = point[attributeName];
						let attribute = closest.pointcloud.getAttribute(attributeName);
						if (attribute && attribute.type.size > 4) {
							let range = attribute.initialRange;
							let scale = 1 / (range[1] - range[0]);
							let offset = range[0];
							value = value / scale + offset;
						}
						attributes[attributeName] = value;
					}

					this.selectedPoint = {
						point: point,
						position: [position[0], position[1], position[2]],
						mileage: point.mileage,
						elevation: position[2],
						rgba: point.rgba ? [...point.rgba] : null,
						classification: point.classification !== undefined ? point.classification : null,
						intensity: point.intensity !== undefined ? point.intensity : null,
						gpsTime: point.gpsTime !== undefined ? point.gpsTime : null,
						attributes: attributes,
						pointcloudName: closest.pointcloud.name || 'Point Cloud'
					};

					this.dispatchEvent({
						type: "point_selected",
						point: this.selectedPoint,
						closest: closest
					});
				} else {
					this.pickSphere.visible = false;
					this.selectedPoint = null;

					let index = this.viewer.scene.scene.children.indexOf(this.viewerPickSphere);
					if(index >= 0){
						this.viewer.scene.scene.children.splice(index, 1);
					}
					this.viewer.removeEventListener("update", viewerPickSphereSizeHandler);

					this.dispatchEvent({ type: "point_unselected" });
				}
				this.render();
			}

			this.mouse.copy(newMouse);
		};

		if (inputElement) {
			this._on(inputElement, 'mousemove', onMouseMove);
		}

		let onWheel = e => {
			if (this._destroyed) return;
			this.autoFit = false;

			let delta = 0;
			if (e.wheelDelta !== undefined) { // WebKit / Opera / Explorer 9
				delta = e.wheelDelta;
			} else if (e.detail !== undefined) { // Firefox
				delta = -e.detail;
			}

			let ndelta = Math.sign(delta);

			let cPos = [this.scaleX.invert(this.mouse.x), this.scaleY.invert(this.mouse.y)];

			if (ndelta > 0) {
				// + 10%
				this.scale.multiplyScalar(1.1);
			} else {
				// - 10%
				this.scale.multiplyScalar(100 / 110);
			}

			this.updateScales();
			let ncPos = [this.scaleX.invert(this.mouse.x), this.scaleY.invert(this.mouse.y)];

			this.camera.position.x -= ncPos[0] - cPos[0];
			this.camera.position.z -= ncPos[1] - cPos[1];

			this.render();
			this.updateScales();
		};
		if (inputElement) {
			this._on(inputElement, 'wheel', onWheel, { passive: false });
		}
	}

	/** Remove listeners, GPU resources and any DOM the window created. Idempotent. */
	destroy () {
		if (this._destroyed) return;
		this._destroyed = true;

		for (const cleanup of this._cleanups) {
			try { cleanup(); } catch { /* listener already gone */ }
		}
		this._cleanups = [];

		for (const id of this._timers) clearTimeout(id);
		this._timers.clear();

		this.removeEventListeners('on_reset_once');

		if (this._viewerPickSphereHandler && this.viewer?.hasEventListener?.('update', this._viewerPickSphereHandler)) {
			this.viewer.removeEventListener('update', this._viewerPickSphereHandler);
		}
		this._viewerPickSphereHandler = null;

		for (const entry of this.pointclouds.values()) {
			try { entry.dispose?.(); } catch { /* node already disposed */ }
		}
		this.pointclouds.clear();

		const scenes = [this.scene, this.profileScene].filter(Boolean);
		for (const scene of scenes) {
			scene.traverse?.((node: any) => {
				node.geometry?.dispose?.();
				const material = node.material;
				if (Array.isArray(material)) material.forEach((m: any) => m?.dispose?.());
				else material?.dispose?.();
			});
		}
		this.pickSphere?.geometry?.dispose?.();
		this.viewerPickSphere?.geometry?.dispose?.();
		this.pickSphere?.material?.dispose?.();
		this.viewerPickSphere?.material?.dispose?.();

		if (this.renderer?.domElement?.parentNode) {
			this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
		}
		this.renderer?.dispose?.();
		this.renderer?.forceContextLoss?.();

		if (this._ownsRoot) {
			this.elRoot?.remove?.();
		} else {
			for (const node of this._injectedNodes) node.remove?.();
			this._injectedNodes = [];
		}

		this.elRoot = null;
		this.renderArea = null;
		this.svg = null;
		this.scene = null;
		this.profileScene = null;
		this.renderer = null;
		this.pRenderer = null;
		this.camera = null;
		this.viewer = null;
	}

	getProfilePoints (truePosition) {
		let points = new Points();
		for(let [pointcloud, entry] of this.pointclouds){
			for(let pointSet of entry.points){
				let originPos = pointSet.data.position;
				let truePointPosition = new Float64Array(originPos);
				for(let i = 0; i < pointSet.numPoints; i++){
					if (truePosition === true) {
						truePointPosition[3 * i + 0] += pointcloud.position.x;
						truePointPosition[3 * i + 1] += pointcloud.position.y;
					}
					truePointPosition[3 * i + 2] += pointcloud.position.z;
				}
				pointSet.data.position = truePointPosition;
				points.add(pointSet);
				pointSet.data.position = originPos;
			}
		}
		return points;
	}

	/** Flatten a `Points` batch into the exporter's structural point shape. */
	toExportablePoints (points: Points): ExportablePoint[] {
		const position = points.data.position;
		if (!position) return [];

		const mileage = points.data.mileage;
		const intensity = points.data.intensity;
		const classification = points.data.classification;
		const rgba = points.data.rgba;

		const result: ExportablePoint[] = [];
		for (let i = 0; i < points.numPoints; i++) {
			const point: ExportablePoint = {
				x: position[i * 3 + 0],
				y: position[i * 3 + 1],
				z: position[i * 3 + 2],
			};
			if (mileage) point.mileage = mileage[i];
			if (intensity) point.intensity = intensity[i];
			if (classification) point.classification = classification[i];
			if (rgba && rgba.length >= (i + 1) * 4) {
				point.color = [rgba[i * 4 + 0], rgba[i * 4 + 1], rgba[i * 4 + 2]];
			}
			result.push(point);
		}
		return result;
	}

	exportDXF (is2D = false) {
		const points = this.getProfilePoints(!is2D);
		const string = Exporters.toDXF(this.toExportablePoints(points), { mode: is2D ? '2d' : '3d' });
		return new Blob([string], { type: "text/plain" });
	}

	exportCSV () {
		const points = this.getProfilePoints(true);
		const string = Exporters.toCSV(this.toExportablePoints(points));
		return new Blob([string], { type: "text/csv" });
	}

	exportLAS () {
		const points = this.getProfilePoints(true);
		const buffer = Exporters.toLAS(this.toExportablePoints(points));
		return new Blob([buffer], { type: "application/octet-binary" });
	}

	downloadFile (blob, filename) {
		const link = document.createElement('a');
		link.href = URL.createObjectURL(blob);
		link.download = filename;
		link.click();
		this._timer(() => URL.revokeObjectURL(link.href), 10000);
	}

	selectPoint (mileage, elevation, radius) {
		let closest: any = {
			distance: Infinity,
			pointcloud: null,
			points: null,
			index: null
		};

		let pointBox = new THREE.Box2(
			new THREE.Vector2(mileage - radius, elevation - radius),
			new THREE.Vector2(mileage + radius, elevation + radius));

		let _numTested = 0;
		let _numSkipped = 0;
		let _numTestedPoints = 0;
		let _numSkippedPoints = 0;

		for (let [pointcloud, entry] of this.pointclouds) {
			for(let points of entry.points){

				let collisionBox = new THREE.Box2(
					new THREE.Vector2(points.projectedBox.min.x, points.projectedBox.min.z),
					new THREE.Vector2(points.projectedBox.max.x, points.projectedBox.max.z)
				);

				let intersects = collisionBox.intersectsBox(pointBox);

				if(!intersects){
					_numSkipped++;
					_numSkippedPoints += points.numPoints;
					continue;
				}

				_numTested++;
				_numTestedPoints += points.numPoints

				for (let i = 0; i < points.numPoints; i++) {

					let m = points.data.mileage[i] - mileage;
					let e = points.data.position[3 * i + 2] - elevation + pointcloud.position.z;
					let r = Math.sqrt(m * m + e * e);

					const withinDistance = r < radius && r < closest.distance;
					let unfilteredClass = true;

					if(points.data.classification){
						const classification = pointcloud.material.classification;

						const pointClassID = points.data.classification[i];
						const pointClassValue = classification[pointClassID];

						if(pointClassValue && (!pointClassValue.visible || pointClassValue.color.w === 0)){
							unfilteredClass = false;
						}
					}

					if (withinDistance && unfilteredClass) {
						closest = {
							distance: r,
							pointcloud: pointcloud,
							points: points,
							index: i
						};
					}
				}
			}
		}


		//console.log(`nodes: ${_numTested}, ${_numSkipped} || points: ${_numTestedPoints}, ${_numSkippedPoints}`);

		if (closest.distance < Infinity) {
			let points = closest.points;

			let point = {};

			let attributes = Object.keys(points.data);
			for (let attribute of attributes) {
				let attributeData = points.data[attribute];
				let itemSize = attributeData.length / points.numPoints;
				let value = attributeData.subarray(itemSize * closest.index, itemSize * closest.index + itemSize);

				if (value.length === 1) {
					point[attribute] = value[0];
				} else {
					point[attribute] = value;
				}
			}

			closest.point = point;

			return closest;
		} else {
			return null;
		}
	}

	initTHREE () {
		this.renderer = new THREE.WebGLRenderer({alpha: true, premultipliedAlpha: false});
		this.renderer.setClearColor(0x000000, 0);
		this.renderer.setSize(10, 10);
		this.renderer.autoClear = false;
		if (this.renderArea) {
			this.renderArea.appendChild(this.renderer.domElement);
		}
		this.renderer.domElement.tabIndex = '2222';
		this.renderer.domElement.style.width = '100%';
		this.renderer.domElement.style.height = '100%';


		{
			let gl = this.renderer.getContext();

			if(gl.createVertexArray == null){
				let extVAO = gl.getExtension('OES_vertex_array_object');

				if(!extVAO){
					throw new Error("OES_vertex_array_object extension not supported");
				}

				gl.createVertexArray = extVAO.createVertexArrayOES.bind(extVAO);
				gl.bindVertexArray = extVAO.bindVertexArrayOES.bind(extVAO);
			}
			
		}

		this.camera = new THREE.OrthographicCamera(-1000, 1000, 1000, -1000, -1000, 1000);
		this.camera.up.set(0, 0, 1);
		this.camera.rotation.order = "ZXY";
		this.camera.rotation.x = Math.PI / 2.0;
	

		this.scene = new THREE.Scene();
		this.profileScene = new THREE.Scene();

		let sg = new THREE.SphereGeometry(1, 16, 16);
		let sm = new THREE.MeshNormalMaterial();
		this.pickSphere = new THREE.Mesh(sg, sm);
		this.scene.add(this.pickSphere);

		this.viewerPickSphere = new THREE.Mesh(sg, sm);
	}

	initSVG () {
		let container = (this.renderArea && this.renderArea[0]) ? this.renderArea[0] : this.renderArea;
		if (!container) return;
		let width = container.clientWidth || 300;
		let height = container.clientHeight || 200;

		this.scaleX = new ProfileScale(
			[this.camera.left + this.camera.position.x, this.camera.right + this.camera.position.x],
			[0, width]
		);
		this.scaleY = new ProfileScale(
			[this.camera.bottom + this.camera.position.z, this.camera.top + this.camera.position.z],
			[height, 0]
		);

		this.renderAxes();
	}

	renderAxes() {
		let container = (this.renderArea && this.renderArea[0]) ? this.renderArea[0] : this.renderArea;
		const svgEl = this.svg instanceof Element ? this.svg : null;
		if (!container || !svgEl || !this.scaleX || !this.scaleY) return;

		let width = container.clientWidth || 300;
		let height = container.clientHeight || 200;
		let marginLeft = container.offsetLeft || 0;

		svgEl.innerHTML = '';

		const xTicks = this.scaleX.ticks(Math.max(2, Math.floor(width / 70)));
		const yTicks = this.scaleY.ticks(Math.max(2, Math.floor(height / 35)));
		const xmlns = 'http://www.w3.org/2000/svg';

		const gX = document.createElementNS(xmlns, 'g');
		gX.setAttribute('class', 'x axis');
		gX.setAttribute('transform', `translate(${marginLeft}, 0)`);

		for (const tick of xTicks) {
			const x = this.scaleX.apply(tick);
			const line = document.createElementNS(xmlns, 'line');
			line.setAttribute('x1', String(x));
			line.setAttribute('x2', String(x));
			line.setAttribute('y1', '0');
			line.setAttribute('y2', String(height));
			line.setAttribute('stroke', 'rgba(255, 255, 255, 0.15)');
			line.setAttribute('stroke-dasharray', '2,2');
			gX.appendChild(line);

			const text = document.createElementNS(xmlns, 'text');
			text.setAttribute('x', String(x));
			text.setAttribute('y', String(height - 4));
			text.setAttribute('text-anchor', 'middle');
			text.setAttribute('fill', '#aaa');
			text.setAttribute('font-size', '10px');
			text.textContent = tick.toFixed(1);
			gX.appendChild(text);
		}

		const gY = document.createElementNS(xmlns, 'g');
		gY.setAttribute('class', 'y axis');
		gY.setAttribute('transform', `translate(${marginLeft}, 0)`);

		for (const tick of yTicks) {
			const y = this.scaleY.apply(tick);
			const line = document.createElementNS(xmlns, 'line');
			line.setAttribute('x1', '0');
			line.setAttribute('x2', String(width));
			line.setAttribute('y1', String(y));
			line.setAttribute('y2', String(y));
			line.setAttribute('stroke', 'rgba(255, 255, 255, 0.15)');
			line.setAttribute('stroke-dasharray', '2,2');
			gY.appendChild(line);

			const text = document.createElementNS(xmlns, 'text');
			text.setAttribute('x', '4');
			text.setAttribute('y', String(y - 2));
			text.setAttribute('fill', '#aaa');
			text.setAttribute('font-size', '10px');
			text.textContent = tick.toFixed(1);
			gY.appendChild(text);
		}

		svgEl.appendChild(gX);
		svgEl.appendChild(gY);
	}

	/** Frame the sampled data in the current render area. */
	_fitToContents (): boolean {
		const box = this.projectedBox;
		if (!box || box.isEmpty()) return false;

		const width = this.renderArea ? (this.renderArea.clientWidth || 300) : 300;
		const height = this.renderArea ? (this.renderArea.clientHeight || 200) : 200;
		const size = box.getSize(new THREE.Vector3());
		if (!(size.x > 0) || !(size.z > 0)) return false;

		const scale = Math.min(width / size.x, height / size.z);
		if (!Number.isFinite(scale) || scale <= 0) return false;

		this.scale.set(scale, scale, 1);
		this.camera.position.copy(box.getCenter(new THREE.Vector3()));
		return true;
	}

	/** Public Fit View: reapply the framing now instead of waiting for new points. */
	fitToContents (): boolean {
		if (this._destroyed) return false;
		if (!this._fitToContents()) return false;
		this.updateScales();
		this.render();
		return true;
	}

	addPoints (pointcloud, points) {

		if(points.numPoints === 0){
			return;
		}

		let entry = this.pointclouds.get(pointcloud);
		if(!entry){
			entry = new ProfileFakeOctree(pointcloud);
			this.pointclouds.set(pointcloud, entry);
			this.profileScene.add(entry);

			let materialChanged = () => {
				this.render();
			};

			materialChanged();

			pointcloud.material.addEventListener('material_property_changed', materialChanged);
			this.addEventListener("on_reset_once", () => {
				pointcloud.material.removeEventListener('material_property_changed', materialChanged);
			});
		}

		entry.addPoints(points);
		this.projectedBox.union(entry.projectedBox);

		if (this.autoFit && this.autoFitEnabled) {
			this._fitToContents();
		}

		//console.log(entry);

		let numPoints = 0;
		for (let [_key, value] of this.pointclouds.entries()) {
			numPoints += value.points.reduce( (a, i) => a + i.numPoints, 0);
		}
		this.numPoints = numPoints;
		this.dispatchEvent({ type: "points_changed", numPoints: numPoints });

	}

	reset () {
		this.lastReset = new Date().getTime();

		this.dispatchEvent({type: "on_reset_once"});
		this.removeEventListeners("on_reset_once");

		this.autoFit = true;
		this.projectedBox = new THREE.Box3();

		for(let [_key, entry] of this.pointclouds){
			entry.dispose();
		}

		this.pointclouds.clear();
		this.mouseIsDown = false;
		this.mouse.set(0, 0);

		if(this.autoFitEnabled){
			this.scale.set(1, 1, 1);
		}
		this.pickSphere.visible = false;
		this.selectedPoint = null;
		this.dispatchEvent({ type: "point_unselected" });

		this.render();
	}

	show () {
		if (this._destroyed) return;
		if (this.elRoot) {
			this.elRoot.style.display = 'block';
		}
		this.enabled = true;
		this.dispatchEvent({ type: "visibility_changed", visible: true });
	}

	hide () {
		if (this._destroyed) return;
		if (this.elRoot) {
			this.elRoot.style.display = 'none';
		}
		this.enabled = false;
		this.dispatchEvent({ type: "visibility_changed", visible: false });
	}

	updateScales () {

		let width = this.renderArea ? (this.renderArea.clientWidth || 300) : 300;
		let height = this.renderArea ? (this.renderArea.clientHeight || 200) : 200;

		let left = (-width / 2) / this.scale.x;
		let right = (+width / 2) / this.scale.x;
		let top = (+height / 2) / this.scale.y;
		let bottom = (-height / 2) / this.scale.y;

		this.camera.left = left;
		this.camera.right = right;
		this.camera.top = top;
		this.camera.bottom = bottom;
		this.camera.updateProjectionMatrix();

		this.scaleX.domain([this.camera.left + this.camera.position.x, this.camera.right + this.camera.position.x])
			.range([0, width]);
		this.scaleY.domain([this.camera.bottom + this.camera.position.z, this.camera.top + this.camera.position.z])
			.range([height, 0]);

		this.renderAxes();
	}

	requestScaleUpdate(){
		if (this._destroyed) return;

		let threshold = 100;
		let allowUpdate = ((this.lastReset === undefined) || (this.lastScaleUpdate === undefined)) 
			|| ((new Date().getTime() - this.lastReset) > threshold && (new Date().getTime() - this.lastScaleUpdate) > threshold);

		if(allowUpdate){

			this.updateScales();

			this.lastScaleUpdate = new Date().getTime();

			

			this.scaleUpdatePending = false;
		}else if(!this.scaleUpdatePending) {
			this._timer(this.requestScaleUpdate.bind(this), 100);
			this.scaleUpdatePending = true;
		}
		
	}

	render () {
		if (this._destroyed || !this.renderer) return;
		let width = this.renderArea ? (this.renderArea.clientWidth || 300) : 300;
		let height = this.renderArea ? (this.renderArea.clientHeight || 200) : 200;

		let {renderer, pRenderer, camera, profileScene, scene} = this;
		let {scaleX, pickSphere} = this;

		renderer.setSize(width, height);

		renderer.setClearColor(0x000000, 0);
		renderer.clear(true, true, false);

		for(let pointcloud of this.pointclouds.keys()){
			let source = pointcloud.material;
			let target = this.pointclouds.get(pointcloud).material;
			
			copyMaterial(source, target);
			target.size = 2;
		}
		
		pRenderer.render(profileScene, camera, null);

		let radius = Math.abs(scaleX.invert(0) - scaleX.invert(5));

		if (radius === 0) {
			pickSphere.visible = false;
		} else {
			pickSphere.scale.set(radius, radius, radius);
			pickSphere.visible = true;
		}
		
		renderer.render(scene, camera);

		this.requestScaleUpdate();
	}
};

export class ProfileWindowController {
	[key: string]: any;
	viewer: any;
	profileWindow: any;
	profile: any;
	numPoints: number;
	threshold: number;
	rotateAmount: number;
	scheduledRecomputeTime: any;
	_recomputeTimer: NodeJS.Timeout | number | null;
	lastRecomputeTime: number;
	_generation: number;
	enabled: boolean;
	requests: any[];
	_recompute: () => void;
	_onProfileRemoved: (e: any) => void;
	rotate: any;
	moveForward: any;
	moveBackward: any;

	constructor (viewer: any) {
		this.viewer = viewer;
		this.profileWindow = viewer.profileWindow;
		this.profile = null;
		this.numPoints = 0;
		this.threshold = 60 * 1000;
		this.rotateAmount = 10;

		this.scheduledRecomputeTime = null;
		this._recomputeTimer = null;
		this.lastRecomputeTime = 0;
		this._generation = 0;

		this.enabled = true;

		this.requests = [];
		this._destroyed = false;

		this._recompute = () => { this.recompute(); };

		// A profile can be removed without the panel changing selection; detach its
		// listeners immediately instead of keeping a stale controller reference.
		this._onProfileRemoved = (e) => {
			if (e.profile !== this.profile) return;
			this._detachProfile();
			this.cancel();
			this.profileWindow?.reset?.();
			this.numPoints = 0;
		};

		this._onSceneChanged = (e) => {
			e.oldScene?.removeEventListener("pointcloud_added", this._recompute);
			e.oldScene?.removeEventListener("pointcloud_removed", this._recompute);
			e.oldScene?.removeEventListener("profile_removed", this._onProfileRemoved);
			e.scene?.addEventListener("pointcloud_added", this._recompute);
			e.scene?.addEventListener("pointcloud_removed", this._recompute);
			e.scene?.addEventListener("profile_removed", this._onProfileRemoved);
			if (this.profile && !(e.scene?.profiles ?? []).includes(this.profile)) {
				this.setProfile(null);
			} else {
				this.recompute();
			}
		};
		this.viewer.addEventListener("scene_changed", this._onSceneChanged);
		this.viewer.scene.addEventListener("pointcloud_added", this._recompute);
		this.viewer.scene.addEventListener("pointcloud_removed", this._recompute);
		this.viewer.scene.addEventListener("profile_removed", this._onProfileRemoved);

		const rotate = (radians) => {
			const profile = this.profile;
			if (!profile || !profile.points || profile.points.length < 2) return;
			const points = profile.points;
			const start = points[0];
			const end = points[points.length - 1];
			const center = start.clone().add(end).multiplyScalar(0.5);

			const mMoveOrigin = new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z);
			const mRotate = new THREE.Matrix4().makeRotationZ(radians);
			const mMoveBack = new THREE.Matrix4().makeTranslation(center.x, center.y, center.z);
			const transform = mMoveBack.multiply(mRotate).multiply(mMoveOrigin);

			const rotatedPoints = points.map( point => point.clone().applyMatrix4(transform) );

			this.profileWindow.autoFitEnabled = false;

			for(let i = 0; i < points.length; i++){
				profile.setPosition(i, rotatedPoints[i]);
			}
		};

		this.rotate = (degrees) => {
			rotate(THREE.MathUtils.degToRad(degrees));
		};

		this.moveForward = () => {
			const profile = this.profile;
			if (!profile || !profile.points || profile.points.length < 2) return;
			const points = profile.points;
			const start = points[0];
			const end = points[points.length - 1];

			const dir = end.clone().sub(start).normalize();
			const up = new THREE.Vector3(0, 0, 1);
			const forward = up.cross(dir);
			const move = forward.clone().multiplyScalar(profile.width / 2);

			this.profileWindow.autoFitEnabled = false;

			for(let i = 0; i < points.length; i++){
				profile.setPosition(i, points[i].clone().add(move));
			}
		};

		this.moveBackward = () => {
			const profile = this.profile;
			if (!profile || !profile.points || profile.points.length < 2) return;
			const points = profile.points;
			const start = points[0];
			const end = points[points.length - 1];

			const dir = end.clone().sub(start).normalize();
			const up = new THREE.Vector3(0, 0, 1);
			const forward = up.cross(dir);
			const move = forward.clone().multiplyScalar(-profile.width / 2);

			this.profileWindow.autoFitEnabled = false;

			for(let i = 0; i < points.length; i++){
				profile.setPosition(i, points[i].clone().add(move));
			}
		};

		const rotateInput = document.getElementById('potree_profile_rotate_amount') as HTMLInputElement | null;
		if (rotateInput) {
			rotateInput.value = String(parseInt(String(this.rotateAmount)));
			rotateInput.addEventListener('input', () => {
				const val = parseFloat(rotateInput.value);
				if (!isNaN(val)) {
					this.rotateAmount = val;
					rotateInput.style.backgroundColor = '';
				} else {
					rotateInput.style.backgroundColor = '#ff9999';
				}
			});
		}

		const btnCw = document.getElementById('potree_profile_rotate_cw');
		if (btnCw) {
			btnCw.addEventListener('click', () => this.rotate(-this.rotateAmount));
		}

		const btnCcw = document.getElementById('potree_profile_rotate_ccw');
		if (btnCcw) {
			btnCcw.addEventListener('click', () => this.rotate(this.rotateAmount));
		}

		const btnFwd = document.getElementById('potree_profile_move_forward');
		if (btnFwd) {
			btnFwd.addEventListener('click', () => this.moveForward());
		}

		const btnBwd = document.getElementById('potree_profile_move_backward');
		if (btnBwd) {
			btnBwd.addEventListener('click', () => this.moveBackward());
		}
	}

	destroy () {
		if (this._destroyed) return;
		this._destroyed = true;

		this.viewer?.removeEventListener?.("scene_changed", this._onSceneChanged);
		this.viewer?.scene?.removeEventListener?.("pointcloud_added", this._recompute);
		this.viewer?.scene?.removeEventListener?.("pointcloud_removed", this._recompute);
		this.viewer?.scene?.removeEventListener?.("profile_removed", this._onProfileRemoved);

		this._detachProfile();

		for (const request of this.requests) {
			request.cancel?.();
		}
		this.requests = [];

		if (this.scheduledRecomputeTime) {
			clearTimeout(this.scheduledRecomputeTime);
			this.scheduledRecomputeTime = null;
		}
		if (this._recomputeTimer) {
			clearTimeout(this._recomputeTimer);
			this._recomputeTimer = null;
		}

		this.profileWindow = null;
	}

	_detachProfile () {
		if (!this.profile) return;
		this.profile.removeEventListener('marker_moved', this._recompute);
		this.profile.removeEventListener('marker_added', this._recompute);
		this.profile.removeEventListener('marker_removed', this._recompute);
		this.profile.removeEventListener('width_changed', this._recompute);
		this.profile = null;
	}

	setProfile (profile) {
		this._detachProfile();

		this.profile = profile ?? null;

		if (!this.profile) {
			this.cancel();
			this.profileWindow?.reset?.();
			this.numPoints = 0;
			return;
		}

		this.profile.addEventListener('marker_moved', this._recompute);
		this.profile.addEventListener('marker_added', this._recompute);
		this.profile.addEventListener('marker_removed', this._recompute);
		this.profile.addEventListener('width_changed', this._recompute);

		this.recompute();
	}

	reset () {
		this.profileWindow?.reset?.();

		this.numPoints = 0;
		this.cancel();
	}

	progressHandler (pointcloud, progress) {
		for (let segment of progress.segments) {
			this.profileWindow.addPoints(pointcloud, segment.points);
			this.numPoints += segment.points.numPoints;
		}
	}

	cancel () {
		for (let request of this.requests) {
			request.cancel?.();
		}

		this.requests = [];
	};

	finishLevelThenCancel(){
		for (let request of this.requests) {
			request.finishLevelThenCancel?.();
		}
	}

	recompute () {
		if (!this.profile || this._destroyed) {
			return;
		}

		// Coalesce marker-drag storms into one trailing recompute, but never drop the
		// final state (a width change must always reach the window and export data).
		if (this._recomputeTimer) {
			clearTimeout(this._recomputeTimer);
			this._recomputeTimer = null;
		}
		const now = Date.now();
		if (now - this.lastRecomputeTime < 100) {
			this._recomputeTimer = setTimeout(() => {
				this._recomputeTimer = null;
				this._applyRecompute();
			}, 100);
			return;
		}

		this._applyRecompute();
	}

	_applyRecompute () {
		if (!this.profile || this._destroyed) return;

		this.lastRecomputeTime = Date.now();
		this.reset();

		// Results from a superseded width/marker state must not re-enter the window.
		const generation = ++this._generation;

		for (let pointcloud of this.viewer.scene.pointclouds.filter(p => p.visible)) {
			let request = pointcloud.getPointsInProfile(this.profile, null, {
				'onProgress': (event) => {
					if (!this.enabled || this._destroyed || generation !== this._generation) {
						return;
					}

					this.progressHandler(pointcloud, event.points);

					if (this.numPoints > this.threshold) {
						this.finishLevelThenCancel();
					}
				},
				'onFinish': (_event) => {
					if (!this.enabled || this._destroyed || generation !== this._generation) {

					}
				},
				'onCancel': () => {
					if (!this.enabled || this._destroyed || generation !== this._generation) {

					}
				}
			});

			this.requests.push(request);
		}
	}
};
