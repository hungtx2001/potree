import React from 'react';
import { createRoot } from 'react-dom/client';
import { BoxVolume, Scene } from 'potree2';
import { PotreeViewer } from 'potree2/react';
import 'potree2/css';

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

interface ViewerLike {
	renderer?: { domElement?: HTMLCanvasElement };
	classifications?: Record<number, { visible?: boolean }>;
	profileWindow?: { numPoints?: number };
	profileWindowController?: ProfileControllerLike;
	setScene?: (scene: Scene) => void;
	inputHandler?: { drag?: unknown; hoveredElements?: unknown[] };
	scene?: {
		pointclouds?: Array<{
			visible?: boolean;
			visibleNodes?: LoadedNode[];
			boundingBox?: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } };
		}>;
		profiles?: ProfileLike[];
		measurements?: unknown[];
		volumes?: Array<{ name?: string }>;
		annotations?: { children?: unknown[] };
		addVolume?: (volume: unknown) => void;
		removeVolume?: (volume: unknown) => void;
		getBoundingBox?: () => {
			min: { x: number; y: number; z: number };
			max: { x: number; y: number; z: number };
		};
		view?: { position: { x: number; y: number; z: number }; radius?: number };
	};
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
	capture(name: string) {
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
	profilePoints() {
		return (api.viewer?.scene?.profiles ?? []).map((profile) => profile.points.length);
	},
	measurementPoints() {
		return ((api.viewer?.scene?.measurements ?? []) as Array<{ points?: unknown[] }>).map(
			(measure) => measure.points?.length ?? 0
		);
	},
	/** Insert a valid, completed box at origin/unit scale (regression for cleanup heuristics). */
	addPresetVolume() {
		const volume = new BoxVolume();
		volume.name = 'Preset volume';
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
if (root) {
	createRoot(root).render(
		<PotreeViewer
			pointcloudUrl="/pointclouds/lion_takanawa/cloud.js"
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
