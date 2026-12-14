/**
 * CesiumControls - Potree 2.0 navigation controller driven by a Cesium camera.
 *
 * The Cesium library is injected (constructor `cesiumLib`). There is deliberately
 * no `window.Cesium` fallback: packages must not read globals. Only a small
 * structural subset of Cesium is required (see `CesiumLibLike`); when it is not
 * supplied, camera-driven navigation still works from the viewer objects and
 * only `flyToPointCloud` / `syncToCesium` are unavailable.
 *
 * Coordinate flow:
 *   Cesium ECEF -> WGS84 lon/lat -> injected projection.toScene -> Potree scene
 *   Potree scene -> injected projection.toMap -> WGS84 lon/lat -> Cesium
 *
 * The projection is injectable so callers choose EPSG/datum/zone; nothing here
 * hardcodes a CRS. Scene coordinates are kept in the point cloud's own frame
 * (Potree stores point clouds with a local position offset), which avoids
 * accumulating float64 -> float32 error across frames.
 */

import * as THREE from 'three';
import { EventDispatcher } from '../EventDispatcher.js';
import type { Viewer } from '../../viewer/viewer.js';
import type { Scene } from '../Scene.js';

const DEG_PER_RAD = 180 / Math.PI;

export type LonLat = [number, number];
export type LonLatHeight = [number, number, number];

export interface Vec3Like {
	x: number;
	y: number;
	z: number;
}

export interface CesiumCartographic {
	longitude: number;
	latitude: number;
	height: number;
}

export interface CesiumEllipsoidLike {
	cartesianToCartographic(
		cartesian: Vec3Like,
		result?: CesiumCartographic
	): CesiumCartographic | null | undefined;
}

export interface CesiumFrustumLike {
	fovy?: number;
	fov?: number;
	aspectRatio?: number;
}

export interface CesiumCameraLike {
	positionWC: Vec3Like;
	directionWC: Vec3Like;
	upWC: Vec3Like;
	frustum?: CesiumFrustumLike;
	flyTo?: (options: any) => void;
	setView?: (options: any) => void;
}

export interface CesiumScreenSpaceCameraControllerLike {
	enableInputs: boolean;
}

export interface CesiumViewerLike {
	scene: {
		globe: { ellipsoid: CesiumEllipsoidLike };
		screenSpaceCameraController: CesiumScreenSpaceCameraControllerLike;
	};
	camera: CesiumCameraLike;
}

export interface CesiumLibLike {
	Cartesian3?: {
		fromDegrees?: (lon: number, lat: number, height?: number) => unknown;
	};
	Math?: {
		toDegrees?: (rad: number) => number;
		toRadians?: (deg: number) => number;
	};
}

export interface CesiumProjection {
	toMap: {
		forward: (coord: LonLat) => LonLat | null | undefined;
	};
	toScene: {
		forward: (coord: LonLat) => LonLat | null | undefined;
	};
}

export interface CesiumCameraFrame {
	/** Scene-space camera position [x, y, z]. */
	position: LonLatHeight;
	/** Scene-space look-at point [x, y, z]. */
	target: LonLatHeight;
	/** Scene-space up point [x, y, z] (not normalized). */
	up: LonLatHeight;
	/** Potree view yaw, `null` when the view direction is vertical. */
	yaw: number | null;
	pitch: number;
	/** C1 distance used as the Potree orbit radius. */
	radius: number;
}

export interface CesiumCameraFrameScratch {
	position: Vec3Like;
	target: Vec3Like;
	up: Vec3Like;
	cartPos: CesiumCartographic;
	cartTarget: CesiumCartographic;
	cartUp: CesiumCartographic;
	degPos: LonLat;
	degTarget: LonLat;
	degUp: LonLat;
}

export function createCameraFrame(): CesiumCameraFrame {
	return {
		position: [0, 0, 0],
		target: [0, 0, 0],
		up: [0, 0, 0],
		yaw: null,
		pitch: 0,
		radius: 1,
	};
}

export function createCameraFrameScratch(): CesiumCameraFrameScratch {
	return {
		position: { x: 0, y: 0, z: 0 },
		target: { x: 0, y: 0, z: 0 },
		up: { x: 0, y: 0, z: 0 },
		cartPos: { longitude: 0, latitude: 0, height: 0 },
		cartTarget: { longitude: 0, latitude: 0, height: 0 },
		cartUp: { longitude: 0, latitude: 0, height: 0 },
		degPos: [0, 0],
		degTarget: [0, 0],
		degUp: [0, 0],
	};
}

function projectToScene(
	projection: CesiumProjection,
	coord: LonLat
): LonLat | null {
	try {
		const result = projection.toScene.forward(coord);
		if (!result || result.length < 2) return null;
		if (!Number.isFinite(result[0]) || !Number.isFinite(result[1])) return null;
		return result;
	} catch {
		return null;
	}
}

/**
 * Pure projection of a Cesium camera pose into Potree scene coordinates.
 * All allocations are caller-provided (`options.out` / `options.scratch`) so the
 * per-frame path is garbage-free. Returns `null` for degenerate input.
 */
export function computeCesiumCameraFrame(
	pose: Pick<CesiumCameraLike, 'positionWC' | 'directionWC' | 'upWC'>,
	ellipsoid: CesiumEllipsoidLike,
	projection: CesiumProjection,
	options: { out?: CesiumCameraFrame; scratch?: CesiumCameraFrameScratch; lookDistance?: number } = {}
): CesiumCameraFrame | null {
	const out = options.out ?? createCameraFrame();
	const scratch = options.scratch ?? createCameraFrameScratch();
	const distance = options.lookDistance ?? 100;

	const pos = pose.positionWC;
	const dir = pose.directionWC;
	const up = pose.upWC;
	if (!pos || !dir || !up) return null;

	scratch.position.x = pos.x;
	scratch.position.y = pos.y;
	scratch.position.z = pos.z;

	scratch.target.x = pos.x + dir.x * distance;
	scratch.target.y = pos.y + dir.y * distance;
	scratch.target.z = pos.z + dir.z * distance;

	scratch.up.x = pos.x + up.x * distance;
	scratch.up.y = pos.y + up.y * distance;
	scratch.up.z = pos.z + up.z * distance;

	const cartPos = ellipsoid.cartesianToCartographic(scratch.position, scratch.cartPos);
	const cartTarget = ellipsoid.cartesianToCartographic(scratch.target, scratch.cartTarget);
	const cartUp = ellipsoid.cartesianToCartographic(scratch.up, scratch.cartUp);
	if (!cartPos || !cartTarget || !cartUp) return null;

	scratch.degPos[0] = cartPos.longitude * DEG_PER_RAD;
	scratch.degPos[1] = cartPos.latitude * DEG_PER_RAD;
	scratch.degTarget[0] = cartTarget.longitude * DEG_PER_RAD;
	scratch.degTarget[1] = cartTarget.latitude * DEG_PER_RAD;
	scratch.degUp[0] = cartUp.longitude * DEG_PER_RAD;
	scratch.degUp[1] = cartUp.latitude * DEG_PER_RAD;

	const utmPos = projectToScene(projection, scratch.degPos);
	const utmTarget = projectToScene(projection, scratch.degTarget);
	const utmUp = projectToScene(projection, scratch.degUp);
	if (!utmPos || !utmTarget || !utmUp) return null;

	out.position[0] = utmPos[0];
	out.position[1] = utmPos[1];
	out.position[2] = cartPos.height;

	out.target[0] = utmTarget[0];
	out.target[1] = utmTarget[1];
	out.target[2] = cartTarget.height;

	out.up[0] = utmUp[0];
	out.up[1] = utmUp[1];
	out.up[2] = cartUp.height;

	const dx = out.target[0] - out.position[0];
	const dy = out.target[1] - out.position[1];
	const dz = out.target[2] - out.position[2];
	const horizontal = Math.sqrt(dx * dx + dy * dy);

	out.yaw = horizontal > 1e-4 ? Math.atan2(dy, dx) - Math.PI / 2 : null;
	out.pitch = Math.atan2(dz, horizontal);
	out.radius = Math.max(1, cartPos.height);

	return out;
}

	/** Vertical FOV in degrees from a Cesium perspective frustum (aspect-corrected). */
export function verticalFovDegrees(frustum: CesiumFrustumLike | null | undefined): number | null {
	if (!frustum) return null;

	let vFov: number | undefined;
	if (frustum.fovy !== undefined) {
		vFov = frustum.fovy;
	} else if (frustum.fov !== undefined) {
		// Cesium's PerspectiveFrustum.fov is horizontal when width >= height, otherwise
		// vertical. Only derive a vertical FOV in the landscape case.
		const aspect = frustum.aspectRatio || 1;
		vFov = aspect >= 1
			? 2 * Math.atan(Math.tan(frustum.fov * 0.5) / aspect)
			: frustum.fov;
	}

	if (vFov === undefined) return null;
	const fovDeg = vFov * DEG_PER_RAD;
	return fovDeg > 1 && fovDeg < 179 ? fovDeg : null;
}

/**
 * Heading/pitch (radians) to look from `from` to `to`, both WGS84
 * [lon, lat, height]. Heading is clockwise from north; pitch is positive up.
 */
export function headingPitchBetween(
	from: LonLatHeight,
	to: LonLatHeight
): { heading: number; pitch: number } {
	const latRad = (from[1] * Math.PI) / 180;
	let dLon = to[0] - from[0];
	if (dLon > 180) dLon -= 360;
	else if (dLon < -180) dLon += 360;

	// Local equirectangular approximation, converted to metres so it is the same
	// unit as `vertical`. Without this conversion pitch is atan2(metres, degrees).
	const metresPerDegree = (Math.PI / 180) * 6378137;
	const east = dLon * Math.cos(latRad) * metresPerDegree;
	const north = (to[1] - from[1]) * metresPerDegree;
	const vertical = to[2] - from[2];
	const horizontal = Math.sqrt(east * east + north * north);

	const heading = horizontal > 1e-12 ? Math.atan2(east, north) : 0;
	const pitch = horizontal > 1e-12 ? Math.atan2(vertical, horizontal) : 0;
	return { heading, pitch };
}

/** Camera height that fits `horizontalExtent` in a view with `fovDeg`. */
export function flyToCameraHeight(horizontalExtent: number, fovDeg: number): number {
	const fovRad = ((fovDeg > 0 ? fovDeg : 60) * Math.PI) / 180;
	const halfFov = fovRad / 2;
	const tan = Math.tan(halfFov);
	if (!Number.isFinite(tan) || tan <= 0) return Math.max(1, horizontalExtent);
	return Math.max(1, horizontalExtent / 2 / tan);
}

interface CesiumPoseSnapshot {
	position: [number, number, number];
	direction: [number, number, number];
	up: [number, number, number];
}

/** Squared-distance comparison for a static Cesium camera pose. */
function sameVec3(a: Vec3Like, b: [number, number, number], epsilon = 1e-9): boolean {
	const dx = a.x - b[0];
	const dy = a.y - b[1];
	const dz = a.z - b[2];
	return dx * dx + dy * dy + dz * dz <= epsilon * epsilon;
}

export class CesiumControls extends EventDispatcher {
	public viewer: Viewer;
	public renderer: THREE.WebGLRenderer;
	public scene: Scene | null = null;
	public cesiumViewer: CesiumViewerLike | null;
	public projection: CesiumProjection;
	public Cesium: CesiumLibLike | null;
	public sceneControls: THREE.Scene;
	public directCamera: boolean = false;
	public enabled: boolean = true;

	// Pre-allocated scratch vectors for zero-GC per frame execution
	private _scratchPos = new THREE.Vector3();
	private _scratchTarget = new THREE.Vector3();
	private _scratchUpPt = new THREE.Vector3();
	private _scratchUpDir = new THREE.Vector3();
	private _scratchCenter = new THREE.Vector3();

	// Pre-allocated frame/scratch for the pure camera projection
	private _frame = createCameraFrame();
	private _frameScratch = createCameraFrameScratch();

	// Pre-allocated scene box to avoid Box3 allocation per flyTo
	private _boxSize = new THREE.Vector3();

	private _toolActive: boolean = false;
	private _ellipsoid: CesiumEllipsoidLike | null;
	private _cesiumCamera: CesiumCameraLike | null;
	private _cesiumSSC: CesiumScreenSpaceCameraControllerLike | null;

	private _previousCanvasPointerEvents: string | null = null;
	private _previousSSCEnabled: boolean | null = null;
	private _destroyed: boolean = false;
	/**
	 * Potree radius pushed by `syncToCesium()`. Cesium cannot infer the orbit
	 * radius from camera height, so the next frame restores the exact Potree
	 * radius instead of snapping the pivot.
	 */
	private _syncedRadius: number | null = null;
	/** Cesium pose captured by the last `syncToCesium()`; see `_syncedRadius`. */
	private _syncedPose: CesiumPoseSnapshot | null = null;

	constructor(
		viewer: Viewer,
		cesiumViewer: CesiumViewerLike,
		projection: CesiumProjection,
		cesiumLib?: CesiumLibLike | null
	) {
		super();

		if (!cesiumViewer) throw new TypeError('CesiumControls: cesiumViewer is required');
		if (!projection?.toScene?.forward || !projection?.toMap?.forward) {
			throw new TypeError('CesiumControls: projection with toScene/toMap forward is required');
		}

		this.viewer = viewer;
		this.renderer = viewer.renderer as THREE.WebGLRenderer;
		this.cesiumViewer = cesiumViewer;
		this.projection = projection;
		this.Cesium = cesiumLib ?? null;

		this.sceneControls = new THREE.Scene();

		// Cache Cesium subsystem references (viewer objects only; no globals)
		this._ellipsoid = cesiumViewer.scene.globe.ellipsoid;
		this._cesiumCamera = cesiumViewer.camera;
		this._cesiumSSC = cesiumViewer.scene.screenSpaceCameraController ?? null;

		this._previousCanvasPointerEvents = this.renderer?.domElement?.style?.pointerEvents ?? null;
		this._previousSSCEnabled = this._cesiumSSC ? this._cesiumSSC.enableInputs : null;
	}

	public setScene(scene: Scene): void {
		this.scene = scene;
	}

	public stop(): void {
		// No-op: Cesium manages its own momentum/deceleration
	}

	/**
	 * Toggle between Potree Tool mode (measuring, clipping, volume)
	 * and Cesium Globe navigation mode.
	 */
	public setToolActive(active: boolean): void {
		if (this._destroyed) return;
		this._toolActive = active;

		const potreeCanvas = this.renderer?.domElement;
		if (potreeCanvas) {
			potreeCanvas.style.pointerEvents = active ? 'auto' : 'none';
		}
		if (this._cesiumSSC) {
			this._cesiumSSC.enableInputs = !active;
		}
	}

	public isToolActive(): boolean {
		return this._toolActive;
	}

	/**
	 * Restore Cesium input, detach Potree tool input and drop references.
	 * Idempotent; called by `Viewer.destroy()` and before re-attaching.
	 */
	public destroy(): void {
		if (this._destroyed) return;
		this._destroyed = true;
		this.enabled = false;

		const potreeCanvas = this.renderer?.domElement;
		if (potreeCanvas && this._previousCanvasPointerEvents !== null) {
			potreeCanvas.style.pointerEvents = this._previousCanvasPointerEvents;
		}
		if (this._cesiumSSC && this._previousSSCEnabled !== null) {
			this._cesiumSSC.enableInputs = this._previousSSCEnabled;
		}

		const inputHandler = this.viewer?.inputHandler;
		if (inputHandler) {
			if (inputHandler.cesiumControls === this) {
				inputHandler.cesiumControls = null;
			}
			// The viewer may still hold this controller as an input listener when
			// destroyed directly instead of through Viewer.setControls().
			inputHandler.removeInputListener?.(this);
		}

		this.scene = null;
		this.Cesium = null;
		this.cesiumViewer = null;
		this._ellipsoid = null;
		this._cesiumCamera = null;
		this._cesiumSSC = null;
	}

	private _capturePose(camera: CesiumCameraLike): CesiumPoseSnapshot | null {
		const { positionWC, directionWC, upWC } = camera;
		if (!positionWC || !directionWC || !upWC) return null;
		return {
			position: [positionWC.x, positionWC.y, positionWC.z],
			direction: [directionWC.x, directionWC.y, directionWC.z],
			up: [upWC.x, upWC.y, upWC.z],
		};
	}

	private _matchesSyncedPose(camera: CesiumCameraLike, pose: CesiumPoseSnapshot): boolean {
		const { positionWC, directionWC, upWC } = camera;
		if (!positionWC || !directionWC || !upWC) return false;
		return (
			sameVec3(positionWC, pose.position) &&
			sameVec3(directionWC, pose.direction, 1e-12) &&
			sameVec3(upWC, pose.up, 1e-12)
		);
	}

	/**
	 * Per-frame execution: converts Cesium Camera pose into Potree scene space
	 */
	public update(_delta: number): void {
		if (
			!this.enabled || this._destroyed || !this.scene ||
			!this.cesiumViewer || !this._ellipsoid || !this._cesiumCamera || !this.projection
		) {
			return;
		}

		// A Potree fly-to/preset owns the camera until it finishes; otherwise the
		// next Cesium frame overwrites it mid-animation.
		if (this.viewer?.isCameraAnimationRunning?.()) {
			return;
		}

		const frame = computeCesiumCameraFrame(this._cesiumCamera, this._ellipsoid, this.projection, {
			out: this._frame,
			scratch: this._frameScratch,
		});
		if (!frame) return;

		const pos3 = this._scratchPos.set(frame.position[0], frame.position[1], frame.position[2]);
		const target3 = this._scratchTarget.set(frame.target[0], frame.target[1], frame.target[2]);
		const up3 = this._scratchUpPt.set(frame.up[0], frame.up[1], frame.up[2]);

		// Synchronize View object (used by tools/sidebar)
		const view = this.scene.view;
		view.position.copy(pos3);
		if (frame.yaw !== null) {
			view.yaw = frame.yaw;
		}
		view.pitch = frame.pitch;
		// The pushed radius stays valid while the Cesium camera is unchanged; as
		// soon as it moves, camera height is the only radius Cesium can give us.
		let radius = frame.radius;
		if (this._syncedRadius !== null) {
			if (this._syncedPose && this._matchesSyncedPose(this._cesiumCamera, this._syncedPose)) {
				radius = this._syncedRadius;
			} else {
				this._syncedRadius = null;
				this._syncedPose = null;
			}
		}
		view.radius = radius;

		// Directly position THREE.js cameras
		const cameraP = this.scene.cameraP;
		const cameraO = this.scene.cameraO;

		const upDir = this._scratchUpDir
			.set(up3.x - pos3.x, up3.y - pos3.y, up3.z - pos3.z)
			.normalize();

		if (cameraP) {
			cameraP.position.copy(pos3);
			cameraP.up.copy(upDir);
			cameraP.lookAt(target3);
		}

		if (cameraO) {
			cameraO.position.copy(pos3);
			cameraO.up.copy(upDir);
			cameraO.lookAt(target3);
		}

		this.directCamera = true;

		// Dynamic speed based on elevation
		const speed = Math.max(5.0, radius / 2.5);
		this.viewer.setMoveSpeed(speed);

		const fovDeg = verticalFovDegrees(this._cesiumCamera.frustum);
		if (fovDeg !== null) {
			this.viewer.setFOV(fovDeg);
		}
	}

	/**
	 * Potree -> Cesium direction of the sync: push the current Potree view back
	 * into the Cesium camera. Used after tools change the camera. Requires an
	 * injected Cesium library.
	 */
	public syncToCesium(): boolean {
		if (this._destroyed || !this.scene || !this.Cesium?.Cartesian3?.fromDegrees) {
			return false;
		}

		const view = this.scene.view;
		const from: LonLat = [view.position.x, view.position.y];
		const direction = view.direction;
		const target: LonLat = [
			view.position.x + direction.x * Math.max(1, view.radius),
			view.position.y + direction.y * Math.max(1, view.radius),
		];
		const targetZ = view.position.z + direction.z * Math.max(1, view.radius);

		let degFrom: LonLat | null | undefined;
		let degTarget: LonLat | null | undefined;
		try {
			degFrom = this.projection.toMap.forward(from);
			degTarget = this.projection.toMap.forward(target);
		} catch {
			return false;
		}
		if (!degFrom || !degTarget) return false;

		const { heading, pitch } = headingPitchBetween(
			[degFrom[0], degFrom[1], view.position.z],
			[degTarget[0], degTarget[1], targetZ]
		);

		const camera = this.cesiumViewer?.camera;
		if (!camera?.setView) return false;

		this._syncedRadius = view.radius;
		camera.setView({
			destination: this.Cesium.Cartesian3.fromDegrees(degFrom[0], degFrom[1], view.position.z),
			orientation: { heading, pitch, roll: 0 },
		});
		this._syncedPose = this._capturePose(camera);
		return true;
	}

	/**
	 * Fly the Cesium camera smoothly to encompass the loaded point clouds
	 */
	public flyToPointCloud(duration: number = 2): void {
		const Cesium = this.Cesium;
		if (this._destroyed || !Cesium?.Cartesian3?.fromDegrees || !this.scene || !this.projection?.toMap?.forward) {
			return;
		}

		const box = this.scene.getBoundingBox?.();
		if (!box || box.isEmpty()) return;

		const center = box.getCenter(this._scratchCenter);
		const size = box.getSize(this._boxSize);

		let degCenter: LonLat | null | undefined;
		try {
			degCenter = this.projection.toMap.forward([center.x, center.y]);
		} catch {
			console.warn('CesiumControls: projection failed for flyToPointCloud');
			return;
		}

		if (!degCenter || degCenter.length < 2) return;

		const horizontalExtent = Math.max(size.x, size.y);
		const fitted = flyToCameraHeight(horizontalExtent, this.viewer.getFOV() || 60);
		const cameraHeight = Math.max(fitted, center.z + size.z * 2);

		const destination = Cesium.Cartesian3.fromDegrees(degCenter[0], degCenter[1], cameraHeight);
		const toRadians = Cesium.Math?.toRadians ?? ((deg: number) => (deg * Math.PI) / 180);

		this.cesiumViewer?.camera.flyTo?.({
			destination,
			orientation: {
				heading: 0,
				pitch: toRadians(-90), // Nadir view
				roll: 0,
			},
			duration,
		});
	}
}
