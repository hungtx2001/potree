import * as THREE from 'three';
import { BoxVolume } from './Volume.js';
import { Utils } from '../utils/Utils.js';
import { EventDispatcher } from '../EventDispatcher.js';


const tmpDirection = new THREE.Vector3();

/** World-space depth range of the visible clouds along the camera's view direction. */
function sceneDepthRange(viewer: any, camera: THREE.Camera): { min: number; max: number } | null {
	const box = new THREE.Box3();
	let found = false;
	for (const pointcloud of viewer?.scene?.pointclouds ?? []) {
		if (pointcloud.visible === false) continue;
		const worldBox = pointcloud.getBoundingBoxWorld?.() ??
			(pointcloud.boundingBox?.clone().applyMatrix4(pointcloud.matrixWorld));
		if (!worldBox) continue;
		box.union(worldBox);
		found = true;
	}
	if (!found) return null;

	camera.getWorldDirection(tmpDirection);
	let near = Infinity;
	let far = -Infinity;
	for (let i = 0; i < 8; i++) {
		const corner = new THREE.Vector3(
			(i & 1) ? box.max.x : box.min.x,
			(i & 2) ? box.max.y : box.min.y,
			(i & 4) ? box.max.z : box.min.z,
		).sub(camera.position).dot(tmpDirection);
		near = Math.min(near, corner);
		far = Math.max(far, corner);
	}
	const min = Math.max((camera as any).near ?? 0.01, near);
	return far > min ? { min, max: far } : null;
}

/** Visible world width/height of an NDC-sized rectangle at a given view depth. */
function worldSizeAtDepth(camera: any, depth: number, ndcWidth: number, ndcHeight: number): { width: number; height: number } {
	if (camera.isPerspectiveCamera) {
		const height = 2 * depth * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
		return { width: ndcWidth * height * camera.aspect, height: ndcHeight * height };
	}
	return {
		width: ndcWidth * (camera.right - camera.left),
		height: ndcHeight * (camera.top - camera.bottom),
	};
}

export class ScreenBoxSelectTool extends EventDispatcher {
	viewer: any;
	scene: THREE.Scene;
	importance: number;

	constructor(viewer: any) {
		super();

		this.viewer = viewer;
		this.scene = new THREE.Scene();
		this.importance = 0;

		viewer.addEventListener('update', this.update.bind(this));
		viewer.addEventListener('render.pass.perspective_overlay', this.render.bind(this));
		viewer.addEventListener('scene_changed', this.onSceneChange.bind(this));
	}

	onSceneChange(_scene: any): void {}

	startInsertion(): BoxVolume {
		const domElement = this.viewer.renderer.domElement;

		const volume = new BoxVolume();
		volume.position.set(12345, 12345, 12345);
		(volume as any).showVolumeLabel = false;
		volume.visible = false;
		volume.update();
		this.viewer.scene?.addVolume(volume);

		this.importance = 10;
		const controls = this.viewer.controls;
		const controlsEnabled = controls?.enabled ?? true;
		if (controls) controls.enabled = false;

		const selectionBox = document.createElement('div');
		selectionBox.style.cssText = 'position: absolute; border: 2px solid white; pointer-events: none; border-style: dashed; right: 10px; bottom: 10px;';
		if (domElement.parentElement) {
			domElement.parentElement.appendChild(selectionBox);
		}

		// Size the box in the camera plane at the cloud's mid-depth. A perspective
		// camera has no left/right/top/bottom frustum bounds, so use fov + aspect.
		const updateVolume = (e: any) => {
			const camera = e.viewer.scene.getActiveCamera();
			const size = e.viewer.renderer.getSize(new THREE.Vector2());
			const centroid = new THREE.Vector2().addVectors(e.drag.end, e.drag.start).multiplyScalar(0.5);
			const ray = Utils.mouseToRay(centroid, camera, size.width, size.height);
			const depthRange = sceneDepthRange(this.viewer, camera);
			const depth = depthRange ? (depthRange.min + depthRange.max) / 2 : 10;
			const ndcWidth = Math.abs(e.drag.end.x - e.drag.start.x) / size.x;
			const ndcHeight = Math.abs(e.drag.end.y - e.drag.start.y) / size.y;
			if (ndcWidth < 1e-4 || ndcHeight < 1e-4) return false;
			const world = worldSizeAtDepth(camera, depth, ndcWidth, ndcHeight);

			volume.position.copy(ray.origin).addScaledVector(ray.direction, depth);
			volume.up.copy(camera.up);
			volume.rotation.copy(camera.rotation);
			volume.scale.set(
				world.width,
				world.height,
				depthRange ? Math.max(0.01, (depthRange.max - depthRange.min) * 1.1) : 1000,
			);
			return true;
		};

		const drag = (e: any) => {
			const box2D = new THREE.Box2();
			box2D.expandByPoint(e.drag.start);
			box2D.expandByPoint(e.drag.end);

			selectionBox.style.left = `${box2D.min.x}px`;
			selectionBox.style.top = `${box2D.min.y}px`;
			selectionBox.style.width = `${box2D.max.x - box2D.min.x}px`;
			selectionBox.style.height = `${box2D.max.y - box2D.min.y}px`;

			volume.visible = updateVolume(e);
			e.consume();
		};

		const onMouseUp = (event: MouseEvent) => {
			// A click without a drag never fires a usable drop; visible is set by
			// updateVolume only when the selection has a non-zero area.
			if (event.button === 0 && !volume.visible) cancel();
		};

		const finish = () => {
			this.importance = 0;
			selectionBox.remove();
			this.removeEventListener('drag', drag);
			this.removeEventListener('drop', drop);
			this.viewer.removeEventListener('cancel_insertions', cancel);
			this.viewer.inputHandler?.removeInputListener(this);
			domElement.removeEventListener('mouseup', onMouseUp, true);
			if (controls) controls.enabled = controlsEnabled;
		};

		const cancel = () => {
			volume.visible = false;
			this.viewer.scene?.removeVolume(volume);
			finish();
		};

		const drop = (e: any) => {
			finish();
			if (!updateVolume(e)) {
				this.viewer.scene?.removeVolume(volume);
				return;
			}
			this.viewer.inputHandler?.deselectAll();
			this.viewer.inputHandler?.toggleSelection(volume);
			volume.clip = true;
		};

		this.addEventListener('drag', drag);
		this.addEventListener('drop', drop);
		this.viewer.addEventListener('cancel_insertions', cancel);
		domElement.addEventListener('mouseup', onMouseUp, true);
		this.viewer.inputHandler?.addInputListener(this);

		return volume;
	}

	update(_e?: any): void {}

	render(): void {
		if (this.scene.children.length === 0) return;
		this.viewer.renderer.render(this.scene, this.viewer.scene.getActiveCamera());
	}
}
