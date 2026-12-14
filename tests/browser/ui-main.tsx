import React from 'react';
import { createRoot } from 'react-dom/client';
import { BoxVolume, Measure, Scene, SphereVolume, Viewer as PotreeViewerInstance, loadPointCloud, runtime } from '@hungtx2001/potree';
import { PotreeViewer } from '@hungtx2001/potree/react';
import '@hungtx2001/potree/css';

interface LoadedNode {
	loaded?: boolean;
	numPoints?: number;
	geometryNode?: { loaded?: boolean; numPoints?: number };
}

interface Vec3Like {
	x: number;
	y: number;
	z: number;
	clone(): Vec3Like;
	set(x: number, y: number, z: number): Vec3Like;
}

interface ProfileLike {
	points: Vec3Like[];
	addMarker(point: Vec3Like): void;
	removeMarker(index: number): void;
	setWidth(width: number): void;
}

interface ProfileControllerLike {
	profile?: unknown;
	numPoints?: number;
	_destroyed?: boolean;
}

interface StoredMeasurement {
	points?: unknown[];
	closed?: boolean;
	maxMarkers?: number;
	showDistances?: boolean;
	showArea?: boolean;
	showAngles?: boolean;
	showCoordinates?: boolean;
	showCircle?: boolean;
	showHeight?: boolean;
	showAzimuth?: boolean;
}

interface MeasurementLike {
	points?: number;
	closed?: boolean;
	maxMarkers?: number;
	showDistances?: boolean;
	showArea?: boolean;
	showAngles?: boolean;
	showCoordinates?: boolean;
	showCircle?: boolean;
	showHeight?: boolean;
	showAzimuth?: boolean;
}

interface ViewerLike {
	renderer?: { domElement?: HTMLCanvasElement };
	classifications?: Record<number, { visible?: boolean }>;
	profileWindow?: { numPoints?: number };
	profileWindowController?: ProfileControllerLike;
	setScene?: (scene: Scene) => void;
	inputHandler?: { drag?: unknown; hoveredElements?: unknown[] };
	controls?: unknown;
	orbitControls?: unknown;
	earthControls?: unknown;
	fpControls?: { lockElevation?: boolean };
	clipTask?: number;
	clipMethod?: number;
	getEDLEnabled?: () => boolean;
	fitToScreen?: () => void;
	render?: () => void;
	setQuality?: (quality: string) => void;
	scene?: {
		cameraMode?: number;
		pointclouds?: Array<{
			visible?: boolean;
			visibleNodes?: LoadedNode[];
			boundingBox?: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } };
			material?: {
				activeAttributeName?: string;
				clipBoxes?: unknown[];
				clipPolygons?: unknown[];
				clipTask?: number;
				clipMethod?: number;
				shape?: number;
			};
		}>;
		profiles?: ProfileLike[];
		measurements?: unknown[];
		volumes?: Array<{ name?: string; clip?: boolean; visible?: boolean }>;
		annotations?: { children?: unknown[] };
		addVolume?: (volume: unknown) => void;
		removeVolume?: (volume: unknown) => void;
		getBoundingBox?: () => {
			min: { x: number; y: number; z: number };
			max: { x: number; y: number; z: number };
		};
		view?: {
			position: { x: number; y: number; z: number };
			radius?: number;
			yaw?: number;
			pitch?: number;
		};
	};
}

function controlKind(viewer: ViewerLike | null | undefined): string {
	if (!viewer?.controls) return 'none';
	if (viewer.controls === viewer.orbitControls) return 'orbit';
	if (viewer.controls === viewer.earthControls) return 'earth';
	if (viewer.controls === viewer.fpControls) {
		return viewer.fpControls.lockElevation ? 'helicopter' : 'flight';
	}
	return 'other';
}

const frames = new Map<string, Uint8ClampedArray>();

function captureFrame(viewer: ViewerLike | null | undefined): Uint8ClampedArray | null {
	try {
		const source = viewer?.renderer?.domElement;
		if (!source || !source.width || !source.height) return null;
		const width = 640;
		const height = Math.max(1, Math.round((source.height / source.width) * width));
		const target = document.createElement('canvas');
		target.width = width;
		target.height = height;
		const context = target.getContext('2d');
		if (!context) return null;
		context.clearRect(0, 0, width, height);
		context.drawImage(source, 0, 0, width, height);
		return context.getImageData(0, 0, width, height).data;
	} catch {
		return null;
	}
}

const api = {
	ready: false,
	loaded: false,
	consoleErrors: [] as string[],
	viewer: null as ViewerLike | null,
	secondViewer: null as ViewerLike | null,
	altScene: null as Scene | null,
	capture(name: string) {
		api.viewer?.render?.();
		const frame = captureFrame(api.viewer);
		if (!frame) return false;
		frames.set(name, frame);
		return true;
	},
	diff(first: string, second: string) {
		const a = frames.get(first);
		const b = frames.get(second);
		if (!a || !b || a.length !== b.length) return 0;
		let changed = 0;
		for (let index = 0; index < a.length; index += 4) {
			if (
				Math.abs(a[index] - b[index]) > 12 ||
				Math.abs(a[index + 1] - b[index + 1]) > 12 ||
				Math.abs(a[index + 2] - b[index + 2]) > 12
			) {
				changed += 1;
			}
		}
		return changed;
	},
	regionBright(name: string, region: { x0: number; y0: number; x1: number; y1: number }, threshold = 90) {
		const frame = frames.get(name);
		if (!frame) return 0;
		const width = 640;
		const height = frame.length / 4 / width;
		let bright = 0;
		const startX = Math.floor(width * region.x0);
		const endX = Math.ceil(width * region.x1);
		const startY = Math.floor(height * region.y0);
		const endY = Math.ceil(height * region.y1);
		for (let y = startY; y < endY; y++) {
			for (let x = startX; x < endX; x++) {
				const index = (y * width + x) * 4;
				const luminance = 0.2126 * frame[index] + 0.7152 * frame[index + 1] + 0.0722 * frame[index + 2];
				if (luminance > threshold) bright++;
			}
		}
		return bright;
	},
	diffRegion(first: string, second: string, region: { x0: number; y0: number; x1: number; y1: number }) {
		const a = frames.get(first);
		const b = frames.get(second);
		if (!a || !b || a.length !== b.length) return 0;
		const width = 640;
		const height = a.length / 4 / width;
		let changed = 0;
		const startX = Math.floor(width * region.x0);
		const endX = Math.ceil(width * region.x1);
		const startY = Math.floor(height * region.y0);
		const endY = Math.ceil(height * region.y1);
		for (let y = startY; y < endY; y++) {
			for (let x = startX; x < endX; x++) {
				const index = (y * width + x) * 4;
				if (
					Math.abs(a[index] - b[index]) > 12 ||
					Math.abs(a[index + 1] - b[index + 1]) > 12 ||
					Math.abs(a[index + 2] - b[index + 2]) > 12
				) {
					changed += 1;
				}
			}
		}
		return changed;
	},
	allClassificationsHidden() {
		const classifications = api.viewer?.classifications ?? {};
		return Object.values(classifications).every((entry) => entry.visible === false);
	},
	allClassificationsVisible() {
		const classifications = api.viewer?.classifications ?? {};
		return Object.values(classifications).every((entry) => entry.visible !== false);
	},
	classificationAgreement() {
		const classifications = api.viewer?.classifications ?? {};
		const codes = Object.keys(classifications)
			.map(Number)
			.filter((code) => Number.isFinite(code))
			.sort((a, b) => a - b);
		const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('.potree-classification-row input[type="checkbox"]'));
		if (boxes.length !== codes.length) return false;
		return codes.every((code, index) => boxes[index].checked === (classifications[code].visible !== false));
	},
	sceneCounts() {
		const scene = api.viewer?.scene;
		return {
			measurements: scene?.measurements?.length ?? 0,
			volumes: scene?.volumes?.length ?? 0,
			profiles: scene?.profiles?.length ?? 0,
			annotations: scene?.annotations?.children?.length ?? 0,
		};
	},
	cloudStats() {
		return {
			loading: runtime.numNodesLoading,
			visibleNodes: (api.viewer?.scene?.pointclouds ?? []).reduce((sum, cloud) => sum + (cloud.visibleNodes?.length ?? 0), 0),
		};
	},
	resetView() {
		const view = api.viewer?.scene?.view;
		if (!view) return false;
		view.yaw = Math.PI / 4;
		view.pitch = -Math.PI / 4;
		api.viewer?.fitToScreen?.();
		return true;
	},
	translateCloud(x: number) {
		const cloud = api.viewer?.scene?.pointclouds?.[0] as any;
		if (!cloud) return null;
		cloud.position.x = x;
		cloud.updateMatrix?.();
		cloud.updateMatrixWorld?.(true);
		api.viewer?.fitToScreen?.();
		return { x: cloud.position.x, box: cloud.getBoundingBoxWorld?.().min.toArray() ?? null };
	},
	canvasRect() {
		const element = api.viewer?.renderer?.domElement;
		if (!element) return null;
		const rect = element.getBoundingClientRect();
		return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
	},
	clipState() {
		const material = api.viewer?.scene?.pointclouds?.[0]?.material;
		return {
			boxes: material?.clipBoxes?.length ?? 0,
			polygons: material?.clipPolygons?.length ?? 0,
			task: material?.clipTask ?? null,
			method: material?.clipMethod ?? null,
		};
	},
	setClipVolumeVisible(visible: boolean) {
		for (const volume of api.viewer?.scene?.volumes ?? []) {
			if (volume.clip) volume.visible = visible;
		}
	},
	viewerState() {
		const viewer = api.viewer;
		return {
			controls: controlKind(viewer),
			cameraMode: viewer?.scene?.cameraMode ?? 0,
			clipTask: viewer?.clipTask ?? 0,
			clipMethod: viewer?.clipMethod ?? 0,
			edl: Boolean(viewer?.getEDLEnabled?.()),
			attribute: viewer?.scene?.pointclouds?.[0]?.material?.activeAttributeName ?? null,
			view: viewer?.scene?.view?.position
				? {
						x: viewer.scene.view.position.x,
						y: viewer.scene.view.position.y,
						z: viewer.scene.view.position.z,
						yaw: viewer.scene.view.yaw,
						pitch: viewer.scene.view.pitch,
					}
				: null,
		};
	},
	lastMeasurement(): MeasurementLike | null {
		const measurements = api.viewer?.scene?.measurements as StoredMeasurement[] | undefined;
		const measure = measurements?.[measurements.length - 1];
		if (!measure) return null;
		return {
			points: measure.points?.length ?? 0,
			closed: measure.closed,
			maxMarkers: measure.maxMarkers,
			showDistances: measure.showDistances,
			showArea: measure.showArea,
			showAngles: measure.showAngles,
			showCoordinates: measure.showCoordinates,
			showCircle: measure.showCircle,
			showHeight: measure.showHeight,
			showAzimuth: measure.showAzimuth,
		};
	},
	lastAnnotationView() {
		const annotations = api.viewer?.scene?.annotations?.children as any[] | undefined;
		const annotation = annotations?.[annotations.length - 1];
		return annotation ? {
			hasView: annotation.hasView?.() ?? false,
			position: annotation.cameraPosition?.toArray?.() ?? null,
			target: annotation.cameraTarget?.toArray?.() ?? null,
		} : null;
	},
	profileCanvasSize() {
		const canvas = (api.viewer?.profileWindow as any)?.renderer?.domElement;
		const rect = canvas?.getBoundingClientRect?.();
		return canvas ? { width: canvas.width, height: canvas.height, clientWidth: rect?.width ?? 0, clientHeight: rect?.height ?? 0 } : null;
	},
	profileScale() {
		const scale = (api.viewer?.profileWindow as any)?.scale;
		return scale ? { x: scale.x, y: scale.y, z: scale.z } : null;
	},
	profilePoints() {
		return (api.viewer?.scene?.profiles ?? []).map((profile) => profile.points.length);
	},
	measurementPoints() {
		return ((api.viewer?.scene?.measurements ?? []) as Array<{ points?: unknown[] }>).map(
			(measure) => measure.points?.length ?? 0
		);
	},
	/** Second live Viewer in the same page, for cross-viewer keyboard scoping tests. */
	createSecondViewer() {
		if (api.secondViewer) return true;
		const host = document.createElement('div');
		host.id = 'second-viewer';
		host.className = 'potree_container';
		host.style.cssText = 'position:fixed;left:0;top:0;width:320px;height:240px;z-index:10000;background:#111;';
		document.body.appendChild(host);
		try {
			// The harness API narrows viewers to the probes it exposes.
			api.secondViewer = new PotreeViewerInstance(host) as unknown as ViewerLike;
		} catch (error) {
			console.error('[ui-main] second viewer failed', error);
			return false;
		}
		return true;
	},
	addVolumeTo(target: 'main' | 'second', name: string) {
		const viewer = target === 'second' ? api.secondViewer : api.viewer;
		const volume = new BoxVolume();
		volume.name = name;
		viewer?.scene?.addVolume?.(volume);
		return viewer?.scene?.volumes?.length ?? 0;
	},
	/** Insert a valid, completed box at origin/unit scale (regression for cleanup heuristics). */
	addPresetVolume() {
		const volume = new BoxVolume();
		volume.name = 'Preset volume';
		api.viewer?.scene?.addVolume?.(volume);
		return api.viewer?.scene?.volumes?.length ?? 0;
	},
	addPresetMeasurement() {
		const measure = new Measure();
		measure.name = 'Preset measure';
		const scene = api.viewer?.scene as unknown as Scene | undefined;
		scene?.addMeasurement(measure);
		return scene?.measurements.length ?? 0;
	},
	/** Second populated Scene, for A -> B -> A overlay swaps. */
	createAltScene() {
		const scene = new Scene();
		const volume = new BoxVolume();
		volume.name = 'B volume';
		scene.addVolume(volume);
		const measure = new Measure();
		measure.name = 'B measure';
		scene.addMeasurement(measure);
		api.altScene = scene;
		return true;
	},
	/** Sphere volume at a non-unit scale, for scale-anchoring tests. */
	addPresetSphere(scale: number) {
		const volume = new SphereVolume();
		volume.name = 'Preset sphere';
		volume.scale.setScalar(scale);
		api.viewer?.scene?.addVolume?.(volume);
		return api.viewer?.scene?.volumes?.length ?? 0;
	},
	hasPresetVolume() {
		return (api.viewer?.scene?.volumes ?? []).some((volume) => volume?.name === 'Preset volume');
	},
	/** Seed InputHandler.hoveredElements as a real hover over the active volume would. */
	seedHoveredVolume() {
		const handler = api.viewer?.inputHandler as { hoveredElements?: unknown[] } | undefined;
		const scene = api.viewer?.scene;
		const volume = scene?.volumes?.[(scene?.volumes?.length ?? 0) - 1];
		if (!handler || !volume) return 0;
		handler.hoveredElements = [{ object: volume, point: { x: 0, y: 0, z: 0 } }];
		return handler.hoveredElements.length;
	},
	volumeTransform(name: string) {
		const volume = (api.viewer?.scene?.volumes ?? []).find((candidate) => candidate?.name === name) as
			| { position?: { x: number; y: number; z: number }; scale?: { x: number; y: number; z: number } }
			| undefined;
		if (!volume?.position || !volume.scale) return null;
		return {
			position: { x: volume.position.x, y: volume.position.y, z: volume.position.z },
			scale: { x: volume.scale.x, y: volume.scale.y, z: volume.scale.z },
		};
	},
	removeVolumeByName(name: string) {
		const scene = api.viewer?.scene;
		const volume = scene?.volumes?.find((candidate) => candidate?.name === name);
		if (!scene || !volume) return false;
		scene.removeVolume?.(volume);
		return true;
	},
	/** Swap scenes while an insertion is active; the old scene must be left clean. */
	swapScene() {
		const viewer = api.viewer;
		if (!viewer?.setScene) return null;
		const previous = viewer.scene;
		const next = new Scene();
		viewer.setScene(next);
		return {
			oldProfiles: previous?.profiles?.length ?? 0,
			newProfiles: next.profiles.length,
			dragActive: Boolean(viewer.inputHandler?.drag),
		};
	},
	pointPixels() {
		api.capture('point-pixels-probe');
		return api.diff('point-pixels-empty', 'point-pixels-probe');
	},
	loadedPoints() {
		let total = 0;
		for (const cloud of api.viewer?.scene?.pointclouds ?? []) {
			for (const node of cloud.visibleNodes ?? []) {
				const geometry = node.geometryNode ?? node;
				if (geometry.loaded) total += geometry.numPoints ?? 0;
			}
		}
		return total;
	},
	/** Give the inserted profile real samples across the point cloud's bounding box. */
	seedProfileData() {
		const viewer = api.viewer;
		const profile = viewer?.scene?.profiles?.[viewer.scene.profiles.length - 1];
		const box = viewer?.scene?.getBoundingBox?.() ?? viewer?.scene?.pointclouds?.[0]?.boundingBox;
		if (!profile || profile.points.length === 0) return { points: 0 };

		const view = viewer?.scene?.view;
		let centerX: number;
		let centerY: number;
		let span: number;
		if (box && Number.isFinite(box.min.x) && box.max.x - box.min.x > 0) {
			centerX = (box.min.x + box.max.x) / 2;
			centerY = (box.min.y + box.max.y) / 2;
			span = (box.max.x - box.min.x) * 0.25;
		} else if (view) {
			centerX = view.position.x;
			centerY = view.position.y;
			span = Math.max(1, (view.radius ?? 10) * 0.5);
		} else {
			return { points: 0 };
		}

		const template = profile.points[0].clone();
		while (profile.points.length > 0) profile.removeMarker(profile.points.length - 1);
		profile.addMarker(template.clone().set(centerX - span, centerY, 0));
		profile.addMarker(template.clone().set(centerX + span, centerY, 0));
		profile.setWidth(Math.max(1, span * 0.2));
		return { points: profile.points.length };
	},
	profileInfo() {
		const viewer = api.viewer;
		const profile = viewer?.scene?.profiles?.[viewer.scene.profiles.length - 1];
		const controller = viewer?.profileWindowController;
		return {
			bound: Boolean(profile && controller?.profile === profile),
			numPoints: controller?.numPoints ?? viewer?.profileWindow?.numPoints ?? 0,
			points: profile?.points.length ?? 0,
		};
	},
	captureController() {
		api.capturedController = api.viewer?.profileWindowController ?? null;
		return Boolean(api.capturedController);
	},
	/** Replace the page's cloud, fit it, and wait until it contributes pixels. */
	async loadCloud(url: string, name: string) {
		const viewer = api.viewer as any;
		if (!viewer) return null;
		viewer.scene?.removeAllPointClouds?.();
		const { pointcloud } = await loadPointCloud(url, name);
		viewer.scene?.addPointCloud?.(pointcloud);
		viewer.fitToScreen?.();
		const deadline = performance.now() + 30_000;
		let pixels = 0;
		while (performance.now() < deadline) {
			api.capture('load-cloud-probe');
			pixels = api.diff('point-pixels-empty', 'load-cloud-probe');
			if (pixels > 200) break;
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		const attributes = (pointcloud as any).pcoGeometry?.pointAttributes?.attributes?.map(
			(attribute: { name: string }) => attribute.name
		) ?? [];
		return { pixels, attributes, name: (pointcloud as any).name };
	},
	/** Place the active measurement's markers at exact world coordinates for math checks. */
	setMeasurementPoints(points: [number, number, number][]) {
		const scene = api.viewer?.scene as any;
		const measure = scene?.measurements?.[scene.measurements.length - 1];
		if (!measure) return null;
		while (measure.points.length > 0) measure.removeMarker(measure.points.length - 1);
		for (const point of points) measure.addMarker(point);
		(api.viewer as any)?.measuringTool?.update?.();
		return { points: measure.points.length };
	},
	/** Computed values and rendered label text of the active measurement. */
	measurementSnapshot() {
		const scene = api.viewer?.scene as any;
		const measure = scene?.measurements?.[scene.measurements.length - 1];
		if (!measure) return null;
		(api.viewer as any)?.measuringTool?.update?.();
		const degrees = (radians: number) => (radians * 180) / Math.PI;
		return {
			points: measure.points.map((point: { position: { toArray(): number[] } }) => point.position.toArray()),
			distance: measure.getTotalDistance(),
			area: measure.getArea(),
			angles: measure.points.map((_: unknown, index: number) => degrees(measure.getAngle(index))),
			edgeLabels: measure.edgeLabels.map((label: { text: string; visible: boolean }) => ({
				text: label.text,
				visible: label.visible
			})),
			angleLabels: measure.angleLabels.map((label: { text: string; visible: boolean }) => ({
				text: label.text,
				visible: label.visible
			})),
			coordinateLabels: measure.coordinateLabels.map((label: { text: string; visible: boolean }) => ({
				text: label.text,
				visible: label.visible
			})),
			heightLabel: { text: measure.heightLabel.text, visible: measure.heightLabel.visible },
			areaLabel: { text: measure.areaLabel.text, visible: measure.areaLabel.visible },
			circle: {
				visible: measure.circleLine.visible,
				radiusVisible: measure.circleRadiusLabel.visible,
				radiusText: measure.circleRadiusLabel.text,
				center: measure.circleCenter.position.toArray(),
				scaleX: measure.circleLine.scale.x
			},
			azimuth: { visible: measure.azimuth.node.visible, text: measure.azimuth.label.text }
		};
	},
	capturedController: null as ProfileControllerLike | null,
};

declare global {
	interface Window {
		__potreeUi?: typeof api;
	}
}

window.__potreeUi = api;

window.addEventListener('error', (event) => api.consoleErrors.push(event.message));
window.addEventListener('unhandledrejection', (event) => api.consoleErrors.push(String(event.reason)));

const root = document.getElementById('root');
const blank = new URLSearchParams(window.location.search).has('blank');
if (root) {
	createRoot(root).render(
		<PotreeViewer
			pointcloudUrl={blank ? undefined : "/pointclouds/lion_takanawa/cloud.js"}
			pointcloudName="lion"
			onViewerReady={(viewer: ViewerLike) => {
				api.viewer = viewer;
				api.ready = true;
				// Capture the empty frame before the async point-cloud load paints.
				setTimeout(() => api.capture('point-pixels-empty'), 50);
			}}
			onPointcloudLoaded={() => {
				api.loaded = true;
			}}
		/>
	);
}
