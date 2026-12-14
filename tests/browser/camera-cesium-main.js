import { Viewer, loadPointCloud, Utils, CameraMode, PointSizeType } from '@hungtx2001/potree';
import '@hungtx2001/potree/css';

/**
 * Camera lifecycle / projection / Cesium handoff fixture.
 *
 * N05/N07/N08 run without Cesium. `?cesium=1` additionally loads the unpacked
 * Cesium 1.127 runtime (served by the Playwright spec from /tmp) and verifies
 * the real Potree<->Cesium camera and input handoff.
 */
const params = new URLSearchParams(location.search);
const state = {
	ready: false,
	errors: [],
	cesium: params.get('cesium') === '1',
	cesiumReady: false,
	cesiumError: null,
	events: { started: 0, finished: 0, cancelled: 0, lastCancelReason: null },
};
window.__camera = state;

window.addEventListener('error', (event) => state.errors.push(event.message));
window.addEventListener('unhandledrejection', (event) => {
	state.errors.push(String(event.reason?.message || event.reason));
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const frames = async (count = 2) => {
	for (let i = 0; i < count; i++) await frame();
};

function loadScript(src) {
	return new Promise((resolve, reject) => {
		const script = document.createElement('script');
		script.src = src;
		script.onload = () => resolve();
		script.onerror = () => reject(new Error(`failed to load ${src}`));
		document.head.appendChild(script);
	});
}

async function waitForCloud(pointcloud) {
	const deadline = performance.now() + 60_000;
	while (performance.now() < deadline) {
		const loaded = (pointcloud.visibleNodes || []).some((node) => (node.geometryNode || node).loaded);
		if (loaded) {
			await wait(800);
			return;
		}
		await wait(100);
	}
	throw new Error('point cloud did not load within 60s');
}

function vector(space, x = 0, y = 0, z = 0) {
	const v = space.clone();
	v.set(x, y, z);
	return v;
}

function makeNode(offset = [0, 0, 0]) {
	const viewer = state.viewer;
	const box = viewer.getBoundingBox().clone();
	const Vec = box.min.constructor;
	box.translate(new Vec(offset[0], offset[1], offset[2]));
	return {
		boundingBox: box,
		matrixWorld: viewer.scene.cameraP.matrixWorld.clone().identity(),
	};
}

function boxCorners(box) {
	const corners = [];
	for (const x of [box.min.x, box.max.x]) {
		for (const y of [box.min.y, box.max.y]) {
			for (const z of [box.min.z, box.max.z]) {
				corners.push({ x, y, z });
			}
		}
	}
	return corners;
}

function measureFit() {
	const viewer = state.viewer;
	const camera = viewer.scene.getActiveCamera();
	const box = viewer.getBoundingBox();
	if (box.isEmpty()) return { empty: true };

	const cameraPosition = camera.position;
	let maxAbsX = 0;
	let maxAbsY = 0;
	let minNdcZ = Infinity;
	let maxNdcZ = -Infinity;
	let nearest = Infinity;
	let farthest = 0;
	let inside = true;
	for (const corner of boxCorners(box)) {
		const Vec = box.min.constructor;
		const point = new Vec(corner.x, corner.y, corner.z);
		const distance = point.distanceTo(cameraPosition);
		nearest = Math.min(nearest, distance);
		farthest = Math.max(farthest, distance);
		const ndc = point.clone().project(camera);
		maxAbsX = Math.max(maxAbsX, Math.abs(ndc.x));
		maxAbsY = Math.max(maxAbsY, Math.abs(ndc.y));
		minNdcZ = Math.min(minNdcZ, ndc.z);
		maxNdcZ = Math.max(maxNdcZ, ndc.z);
		if (Math.abs(ndc.x) > 1.0001 || Math.abs(ndc.y) > 1.0001 || ndc.z < -1.0001 || ndc.z > 1.0001) {
			inside = false;
		}
	}

	const pivot = viewer.scene.view.getPivot();
	const center = box.getCenter(vector(box.min));
	return {
		empty: false,
		inside,
		maxAbsX,
		maxAbsY,
		minNdcZ,
		maxNdcZ,
		near: camera.near,
		far: camera.far,
		nearest,
		farthest,
		radius: viewer.scene.view.radius,
		pivot: [pivot.x, pivot.y, pivot.z],
		center: [center.x, center.y, center.z],
	};
}

function orthoState() {
	const viewer = state.viewer;
	const camera = viewer.scene.cameraO;
	const shader = viewer.pRenderer?.shaders?.get(state.pointcloud.material);
	const uniform = shader?.uniforms?.uOrthoHeight?.value ?? null;
	return {
		mode: viewer.scene.cameraMode,
		uniform,
		frustumHeight: camera.top - camera.bottom,
		frustumWidth: camera.right - camera.left,
		projectedPointRadius: Utils.projectedRadius(1, camera, 0, 1280, 800),
		radius: viewer.scene.view.radius,
	};
}

function rayState(mode) {
	const viewer = state.viewer;
	viewer.setCameraMode(mode);
	const camera = viewer.scene.getActiveCamera();
	const width = viewer.renderer.domElement.clientWidth;
	const height = viewer.renderer.domElement.clientHeight;
	const center = Utils.mouseToRay({ x: width / 2, y: height / 2 }, camera, width, height);
	const left = Utils.mouseToRay({ x: width * 0.25, y: height / 2 }, camera, width, height);
	const forward = camera.getWorldDirection(vector(camera.position));

	const pivot = viewer.scene.view.getPivot();
	const distance = center.distanceToPoint(pivot);
	const screen = pivot.clone().project(camera);
	const unprojectedOrigin = center.origin;
	const originDelta = left.origin.distanceTo(unprojectedOrigin);
	return {
		mode,
		isOrthographic: Boolean(camera.isOrthographicCamera),
		near: camera.near,
		far: camera.far,
		proj15: camera.projectionMatrix.elements[15],
		proj00: camera.projectionMatrix.elements[0],
		proj11: camera.projectionMatrix.elements[5],
		centerDistanceToPivot: distance,
		screenNdc: [screen.x, screen.y, screen.z],
		centerDirectionDotForward: center.direction.dot(forward),
		leftDirectionDotForward: left.direction.dot(forward),
		originDelta,
		cameraPosition: [camera.position.x, camera.position.y, camera.position.z],
	};
}

async function initCesium() {
	if (!state.cesium) return;
	await loadScript('/cesium/Cesium.js');
	const Cesium = window.Cesium;
	if (!Cesium) throw new Error('Cesium global missing after script load');
	state.Cesium = Cesium;

	const cesiumViewer = new Cesium.Viewer(document.querySelector('#cesium'), {
		baseLayer: false,
		terrainProvider: new Cesium.EllipsoidTerrainProvider(),
		animation: false,
		timeline: false,
		baseLayerPicker: false,
		geocoder: false,
		homeButton: false,
		sceneModePicker: false,
		navigationHelpButton: false,
		infoBox: false,
		selectionIndicator: false,
		fullscreenButton: false,
		shouldAnimate: false,
		// The fixture asserts camera ownership, not Cesium rendering. Its own
		// SwiftShader loop is unnecessary here and starves the Potree frame loop
		// in headless Chromium, stopping the rAF clock both viewers share.
		useDefaultRenderLoop: false,
	});
	state.cesiumViewer = cesiumViewer;

	const lon = 15.0;
	const lat = 47.0;
	const degPerMetre = 1e-5;
	const projection = {
		toMap: {
			forward: ([x, y]) => [lon + x * degPerMetre, lat + y * degPerMetre],
		},
		toScene: {
			forward: ([lonDeg, latDeg]) => [(lonDeg - lon) / degPerMetre, (latDeg - lat) / degPerMetre],
		},
	};
	state.projection = projection;
	state.origin = { lon, lat, degPerMetre };

	cesiumViewer.camera.setView({
		destination: Cesium.Cartesian3.fromDegrees(lon, lat, 30),
		orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
	});
	state.controls = state.viewer.setCesiumViewer(cesiumViewer, projection, Cesium);
	await frames(3);
	state.cesiumReady = true;
}

function cesiumSnapshot() {
	const viewer = state.viewer;
	const Cesium = state.Cesium;
	const cesiumViewer = state.cesiumViewer;
	if (!Cesium || !cesiumViewer) return null;
	const carto = Cesium.Cartographic.fromCartesian(cesiumViewer.camera.positionWC);
	const view = viewer.scene.view;
	return {
		controlsIsCesium: viewer.controls === viewer.cesiumControls,
		cesiumControlsPresent: Boolean(viewer.cesiumControls),
		cesiumSSCInputs: cesiumViewer.scene.screenSpaceCameraController.enableInputs,
		canvasPointerEvents: viewer.renderer.domElement.style.pointerEvents,
		cesiumCamera: {
			lon: Cesium.Math.toDegrees(carto.longitude),
			lat: Cesium.Math.toDegrees(carto.latitude),
			height: carto.height,
		},
		view: {
			position: [view.position.x, view.position.y, view.position.z],
			radius: view.radius,
			yaw: view.yaw,
			pitch: view.pitch,
			pivot: [view.getPivot().x, view.getPivot().y, view.getPivot().z],
		},
		inputHandlerCesium: Boolean(viewer.inputHandler.cesiumControls),
		inputListeners: viewer.inputHandler.inputListeners.length,
	};
}

function observe() {
	return {
		state: state.viewer.getCameraAnimationState(),
		running: state.viewer.isCameraAnimationRunning(),
		view: {
			position: [state.viewer.scene.view.position.x, state.viewer.scene.view.position.y, state.viewer.scene.view.position.z],
			radius: state.viewer.scene.view.radius,
			yaw: state.viewer.scene.view.yaw,
			pitch: state.viewer.scene.view.pitch,
			pivot: [
				state.viewer.scene.view.getPivot().x,
				state.viewer.scene.view.getPivot().y,
				state.viewer.scene.view.getPivot().z,
			],
		},
	};
}

async function main() {
	const viewer = new Viewer(document.querySelector('#viewer'));
	state.viewer = viewer;
	viewer.setPointBudget(2_000_000);
	viewer.setBackground('gradient');
	viewer.addEventListener('focusing_started', () => { state.events.started += 1; });
	viewer.addEventListener('focusing_finished', () => { state.events.finished += 1; });
	viewer.addEventListener('focusing_cancelled', (event) => {
		state.events.cancelled += 1;
		state.events.lastCancelReason = event.reason;
	});

	const { pointcloud } = await loadPointCloud('/pointclouds/lion_takanawa_las/cloud.js', 'camera');
	state.pointcloud = pointcloud;
	viewer.scene.addPointCloud(pointcloud);
	pointcloud.material.pointSizeType = PointSizeType.ATTENUATED;
	pointcloud.material.size = 1;
	await waitForCloud(pointcloud);

	viewer.fitToScreen(1, 0);
	await frames(3);

	state.api = {
		fit: async (duration = 0) => {
			viewer.fitToScreen(1, duration);
			return observe();
		},
		fly: (offset = [0, 0, 0], duration = 600) => {
			viewer.zoomTo(makeNode(offset), 1, duration);
			return observe();
		},
		cancel: (reason = 'test') => state.viewer.cancelCameraAnimation(reason),
		observe,
		events: () => ({ ...state.events }),
		resetEvents: () => {
			state.events = { started: 0, finished: 0, cancelled: 0, lastCancelReason: null };
			return { ...state.events };
		},
		stabilize: () => {
			viewer.controls?.stop?.();
			return observe();
		},
		wheel: (delta = -120) => {
			viewer.inputHandler.onMouseWheel({ preventDefault() {}, wheelDelta: delta });
			return observe();
		},
		measureFit,
		orthoState,
		rayState,
		projectionDepthScale: () => {
			const viewer = state.viewer;
			const camera = viewer.scene.getActiveCamera();
			const pivot = viewer.scene.view.getPivot();
			const right = camera.getWorldDirection(vector(pivot)).cross(camera.up).normalize();
			const near = pivot.clone().addScaledVector(right, 2);
			const far = near.clone().addScaledVector(camera.getWorldDirection(vector(pivot)), 25);
			const nearNdc = near.project(camera);
			const farNdc = far.project(camera);
			return {
				mode: viewer.scene.cameraMode,
				nearScreen: [nearNdc.x, nearNdc.y],
				farScreen: [farNdc.x, farNdc.y],
				screenDistance: Math.hypot(
					(nearNdc.x - farNdc.x) * viewer.renderer.domElement.clientWidth / 2,
					(nearNdc.y - farNdc.y) * viewer.renderer.domElement.clientHeight / 2
				),
			};
		},
		setMode: (mode) => {
			viewer.setCameraMode(mode);
			return viewer.scene.cameraMode;
		},
		setRadius: (radius) => {
			viewer.scene.view.radius = radius;
			return viewer.scene.view.radius;
		},
		cesiumSnapshot,
		cesiumSetView: (pose) => {
			const Cesium = state.Cesium;
			state.cesiumViewer.camera.setView({
				destination: Cesium.Cartesian3.fromDegrees(pose.lon, pose.lat, pose.height),
				orientation: { heading: pose.heading, pitch: pose.pitch, roll: 0 },
			});
		},
		cesiumToggleTool: (active) => state.viewer.cesiumControls.setToolActive(active),
		cesiumSwitchToOrbit: () => {
			const old = state.viewer.cesiumControls;
			state.viewer.setControls(state.viewer.orbitControls);
			return {
				oldPresent: Boolean(old),
				oldEnabled: old?.enabled,
				oldStillListening: state.viewer.inputHandler.inputListeners.includes(old),
				viewerCesium: state.viewer.cesiumControls,
				inputHandlerCesium: state.viewer.inputHandler.cesiumControls,
				sscInputs: state.cesiumViewer.scene.screenSpaceCameraController.enableInputs,
				canvasPointerEvents: state.viewer.renderer.domElement.style.pointerEvents,
			};
		},
	};

	if (state.cesium) await initCesium();
	state.ready = true;
}

main().catch((error) => {
	state.errors.push(String(error?.stack || error?.message || error));
	if (state.cesium) state.cesiumError = String(error?.message || error);
	state.ready = true;
});
