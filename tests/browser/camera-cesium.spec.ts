import { test, expect, type Page } from '@playwright/test';
import { existsSync, statSync } from 'node:fs';
import { join, normalize, sep, extname } from 'node:path';
import { CESIUM_VERSION, cesiumEntry, cesiumRoot } from '../../scripts/cesium-runtime.mjs';

/**
 * Camera lifecycle, bounding-box fit, projection/ray correctness and the real
 * Potree<->Cesium handoff.
 *
 * Cesium stays an optional peer; the N09 fixture needs the pinned runtime.
 * Provision it reproducibly (Linux/Windows, no /tmp coupling) with:
 *   npm run cesium:prepare
 * Override with POTREE_CESIUM_VERSION / POTREE_CESIUM_CACHE.
 */
const CESIUM_ROOT = normalize(cesiumRoot());
const CESIUM_ENTRY = normalize(cesiumEntry());

const MIME: Record<string, string> = {
	'.js': 'text/javascript',
	'.mjs': 'text/javascript',
	'.json': 'application/json',
	'.wasm': 'application/wasm',
	'.css': 'text/css',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.svg': 'image/svg+xml',
	'.glb': 'model/gltf-binary',
	'.gltf': 'model/gltf+json',
	'.xml': 'application/xml',
	'.html': 'text/html',
};

interface CameraObservation {
	state: { running: boolean; cancelled: boolean; completed: boolean; reason: string | null };
	running: boolean;
	view: { position: number[]; radius: number; yaw: number; pitch: number; pivot: number[] };
}

interface FitMeasurement {
	empty: boolean;
	inside: boolean;
	maxAbsX: number;
	maxAbsY: number;
	minNdcZ: number;
	maxNdcZ: number;
	near: number;
	far: number;
	nearest: number;
	farthest: number;
	radius: number;
	pivot: number[];
	center: number[];
}

interface OrthoState {
	mode: number;
	uniform: number | null;
	frustumHeight: number;
	frustumWidth: number;
	projectedPointRadius: number;
	radius: number;
}

interface RayState {
	mode: number;
	isOrthographic: boolean;
	near: number;
	far: number;
	proj00: number;
	proj11: number;
	proj15: number;
	centerDistanceToPivot: number;
	screenNdc: number[];
	centerDirectionDotForward: number;
	leftDirectionDotForward: number;
	originDelta: number;
}

interface CesiumSnapshot {
	controlsIsCesium: boolean;
	cesiumControlsPresent: boolean;
	cesiumSSCInputs: boolean;
	canvasPointerEvents: string;
	cesiumCamera: { lon: number; lat: number; height: number };
	view: { position: number[]; radius: number; yaw: number; pitch: number; pivot: number[] };
	inputHandlerCesium: boolean;
	inputListeners: number;
}

interface CameraFixture {
	ready: boolean;
	errors: string[];
	cesiumReady: boolean;
	cesiumError: string | null;
	api: {
		fit(duration?: number): Promise<CameraObservation>;
		fly(offset?: number[], duration?: number): CameraObservation;
		cancel(reason?: string): boolean;
		observe(): CameraObservation;
		events(): { started: number; finished: number; cancelled: number; lastCancelReason: string | null };
		resetEvents(): unknown;
		stabilize(): CameraObservation;
		wheel(delta?: number): CameraObservation;
		measureFit(): FitMeasurement;
		orthoState(): OrthoState;
		rayState(mode: number): RayState;
		projectionDepthScale(): { mode: number; screenDistance: number };
		setMode(mode: number): number;
		setRadius(radius: number): number;
		cesiumSnapshot(): CesiumSnapshot | null;
		cesiumSetView(pose: { lon: number; lat: number; height: number; heading: number; pitch: number }): void;
		cesiumToggleTool(active: boolean): void;
		cesiumSwitchToOrbit(): {
			oldPresent: boolean;
			oldEnabled: boolean;
			oldStillListening: boolean;
			viewerCesium: unknown;
			inputHandlerCesium: unknown;
			sscInputs: boolean;
			canvasPointerEvents: string;
		};
	};
}

declare global {
	interface Window {
		__camera?: CameraFixture;
	}
}

async function serveCesium(page: Page): Promise<void> {
	await page.route('**/cesium/**', async (route) => {
		const pathname = new URL(route.request().url()).pathname;
		const relative = decodeURIComponent(pathname.replace(/^\/cesium\//, ''));
		const file = normalize(join(CESIUM_ROOT, relative));
		if (!file.startsWith(CESIUM_ROOT + sep) || !existsSync(file) || !statSync(file).isFile()) {
			await route.fulfill({ status: 404, body: `missing ${relative}` });
			return;
		}
		await route.fulfill({
			status: 200,
			path: file,
			contentType: MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
		});
	});
}

async function open(page: Page, cesium = false): Promise<void> {
	page.on('console', (message) => {
		if (message.type() === 'error') console.log(`[console.error] ${message.text()}`);
	});
	page.on('pageerror', (error) => console.log(`[pageerror] ${error.message}`));
	await page.goto(`/camera-cesium.html${cesium ? '?cesium=1' : ''}`);
	await page.waitForFunction(() => window.__camera?.ready === true, null, { timeout: 180_000 });
	const errors = await page.evaluate(() => window.__camera!.errors);
	expect(errors, errors.join('\n')).toEqual([]);
}

async function observe(page: Page): Promise<CameraObservation> {
	return page.evaluate(() => window.__camera!.api.observe());
}

async function waitIdle(page: Page): Promise<void> {
	await expect.poll(() => page.evaluate(() => window.__camera!.api.observe().running), { timeout: 30_000 }).toBe(false);
}

function distance(a: number[], b: number[]): number {
	return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

test.describe('N05 fit to screen', () => {
	test('frames every bounding-box corner and keeps near/far sensible', async ({ page }) => {
		await open(page);

		const initial = await page.evaluate(() => window.__camera!.api.measureFit());
		expect(initial.empty).toBe(false);
		expect(initial.inside, JSON.stringify(initial)).toBe(true);
		expect(initial.maxAbsX).toBeLessThanOrEqual(1.0001);
		expect(initial.maxAbsY).toBeLessThanOrEqual(1.0001);
		expect(initial.minNdcZ).toBeGreaterThanOrEqual(-1.0001);
		expect(initial.maxNdcZ).toBeLessThanOrEqual(1.0001);
		expect(initial.near).toBeGreaterThan(0);
		expect(initial.far).toBeGreaterThan(initial.farthest);
		expect(initial.nearest).toBeGreaterThan(initial.near);
		expect(distance(initial.pivot, initial.center)).toBeLessThan(1e-3);

		// Animated fit from a deliberately off-center pose must land on the same framing.
		await page.evaluate(() => {
			const viewer = window.__camera!.api;
			viewer.fly([400, -250, 150], 0);
		});
		await page.evaluate(() => window.__camera!.api.fit(500));
		await waitIdle(page);

		const animated = await page.evaluate(() => window.__camera!.api.measureFit());
		expect(animated.inside, JSON.stringify(animated)).toBe(true);
		expect(distance(animated.pivot, animated.center)).toBeLessThan(1e-3);
		expect(animated.radius).toBeCloseTo(initial.radius, 3);
	});
});

test.describe('N08 fly-to ownership', () => {
	test('a new fly-to supersedes the running one', async ({ page }) => {
		await open(page);
		await page.evaluate(() => window.__camera!.api.resetEvents());
		const first = await page.evaluate(() => window.__camera!.api.fly([60, 0, 0], 5000));
		expect(first.running).toBe(true);

		const second = await page.evaluate(() => window.__camera!.api.fly([-60, 0, 0], 800));
		expect(second.running).toBe(true);
		const events = await page.evaluate(() => window.__camera!.api.events());
		expect(events.cancelled).toBe(1);
		expect(events.lastCancelReason).toBe('superseded');
		expect(events.started).toBe(2);

		await waitIdle(page);
		const done = await observe(page);
		expect(done.state.completed).toBe(true);
		expect(done.state.cancelled).toBe(false);
	});

	test('user wheel input cancels and no stale frame overwrites the camera', async ({ page }) => {
		await open(page);
		await page.evaluate(() => window.__camera!.api.resetEvents());
		await page.evaluate(() => window.__camera!.api.fly([25, 25, 10], 5000));
		await page.waitForTimeout(250);

		const cancelled = await page.evaluate(() => window.__camera!.api.wheel(-120));
		expect(cancelled.running).toBe(false);
		expect(cancelled.state.cancelled).toBe(true);
		expect(cancelled.state.reason).toBe('input');
		// The wheel itself zooms; let OrbitControls' inertia settle, then the
		// cancelled tween must never touch the camera again.
		await page.evaluate(() => window.__camera!.api.stabilize());
		await page.waitForTimeout(120);
		const frozen = (await observe(page)).view.position;

		await page.waitForTimeout(700);
		const later = await observe(page);
		expect(later.running).toBe(false);
		expect(distance(later.view.position, frozen)).toBeLessThan(1e-6);
		const events = await page.evaluate(() => window.__camera!.api.events());
		expect(events.finished).toBe(0);
	});

	test('explicit cancel leaves the camera where it stopped', async ({ page }) => {
		await open(page);
		await page.evaluate(() => window.__camera!.api.resetEvents());
		await page.evaluate(() => window.__camera!.api.fly([0, 40, 0], 5000));
		await page.waitForTimeout(300);
		expect(await page.evaluate(() => window.__camera!.api.cancel('test'))).toBe(true);
		const stopped = await observe(page);
		expect(stopped.state).toMatchObject({ running: false, cancelled: true, reason: 'test' });
		await page.waitForTimeout(500);
		const later = await observe(page);
		expect(distance(later.view.position, stopped.view.position)).toBeLessThan(1e-6);
	});
});

test.describe('N07 projection', () => {
	test('perspective and orthographic matrices and rays unproject correctly', async ({ page }) => {
		await open(page);
		await page.evaluate(() => window.__camera!.api.setMode(0));
		await page.waitForTimeout(100);
		const perspective = await page.evaluate(() => window.__camera!.api.rayState(0));
		await page.waitForTimeout(100);
		const ortho = await page.evaluate(() => window.__camera!.api.rayState(1));
		await page.waitForTimeout(100);

		expect(perspective.isOrthographic).toBe(false);
		expect(ortho.isOrthographic).toBe(true);
		expect(perspective.proj15).toBe(0);
		expect(ortho.proj15).toBe(1);
		expect(Math.abs(perspective.proj00 - ortho.proj00)).toBeGreaterThan(1e-6);

		// Center-pixel rays hit the view pivot in both projections.
		expect(perspective.centerDistanceToPivot).toBeLessThan(0.05);
		expect(ortho.centerDistanceToPivot).toBeLessThan(0.05);
		expect(perspective.centerDirectionDotForward).toBeGreaterThan(0.9999);
		// An off-center perspective ray is angled away from the view direction.
		expect(perspective.leftDirectionDotForward).toBeGreaterThan(0.5);
		expect(perspective.leftDirectionDotForward).toBeLessThan(perspective.centerDirectionDotForward);
		expect(ortho.centerDirectionDotForward).toBeGreaterThan(0.9999);
		expect(ortho.leftDirectionDotForward).toBeGreaterThan(0.9999);

		// Perspective rays share the camera origin; ortho rays start on the near plane.
		expect(perspective.originDelta).toBeLessThan(1e-6);
		expect(ortho.originDelta).toBeGreaterThan(1);

		// A lateral offset at two depths keeps its screen size in ortho and shrinks
		// with distance in perspective.
		const orthoScale = await page.evaluate(() => window.__camera!.api.projectionDepthScale());
		await page.evaluate(() => window.__camera!.api.setMode(0));
		await page.waitForTimeout(100);
		const perspectiveScale = await page.evaluate(() => window.__camera!.api.projectionDepthScale());
		expect(orthoScale.screenDistance).toBeLessThan(0.5);
		expect(perspectiveScale.screenDistance).toBeGreaterThan(5);
	});

	test('orthographic point size follows uOrthoHeight on zoom', async ({ page }) => {
		await open(page);
		await page.evaluate(() => window.__camera!.api.setMode(1));
		await page.waitForFunction(() => window.__camera!.api.orthoState().uniform !== null, null, { timeout: 15_000 });
		const before = await page.evaluate(() => window.__camera!.api.orthoState());
		expect(before.mode).toBe(1);
		expect(before.uniform).not.toBeNull();
		expect(before.uniform).toBeCloseTo(before.frustumHeight, 5);

		const zoomed = await page.evaluate(() => {
			const state = window.__camera!.api.orthoState();
			window.__camera!.api.setRadius(state.radius / 2);
			return state.radius;
		});
		await page.waitForFunction(
			(previous: number | null) => {
				const uniform = window.__camera!.api.orthoState().uniform;
				return uniform !== null && previous !== null && uniform < previous;
			},
			before.uniform,
			{ timeout: 15_000 }
		);
		const after = await page.evaluate(() => window.__camera!.api.orthoState());

		expect(zoomed).toBeGreaterThan(0);
		expect(after.uniform).toBeCloseTo(after.frustumHeight, 5);
		expect(after.uniform!).toBeCloseTo(before.uniform! / 2, 4);
		expect(after.frustumHeight).toBeCloseTo(before.frustumHeight / 2, 4);
		// Point radius in pixels doubles, i.e. the size really follows the zoom.
		expect(after.projectedPointRadius).toBeCloseTo(before.projectedPointRadius * 2, 3);
	});
});

test.describe('N09 Cesium handoff', () => {
	test.beforeAll(() => {
		if (existsSync(CESIUM_ENTRY)) return;
		throw new Error(
			`Cesium ${CESIUM_VERSION} runtime missing at ${CESIUM_ROOT}.\n` +
				'Provision it with: npm run cesium:prepare\n' +
				'(or point POTREE_CESIUM_CACHE at a cache prepared by that command).'
		);
	});

	test('real Cesium owns the camera, tools own input, and cleanup restores both', async ({ page }) => {
		await serveCesium(page);
		await open(page, true);
		expect(await page.evaluate(() => window.__camera!.cesiumReady)).toBe(true);
		expect(await page.evaluate(() => window.__camera!.cesiumError)).toBeNull();

		const initial = await page.evaluate(() => window.__camera!.api.cesiumSnapshot());
		expect(initial).not.toBeNull();
		expect(initial!.controlsIsCesium).toBe(true);
		expect(initial!.inputHandlerCesium).toBe(true);
		expect(initial!.cesiumSSCInputs).toBe(true);
		expect(initial!.canvasPointerEvents).toBe('none');
		expect(initial!.view.position[2]).toBeCloseTo(30, 1);
		expect(initial!.view.radius).toBeCloseTo(30, 1);
		expect(initial!.view.pitch).toBeCloseTo(-Math.PI / 2, 3);

		// Cesium is the camera owner: moving it moves the Potree view.
		await page.evaluate(() =>
			window.__camera!.api.cesiumSetView({
				lon: 15.0001,
				lat: 47,
				height: 40,
				heading: Math.PI / 2,
				pitch: -Math.PI / 3,
			})
		);
		await page.waitForTimeout(250);
		const moved = await page.evaluate(() => window.__camera!.api.cesiumSnapshot());
		expect(moved!.view.position[0]).toBeCloseTo(10, 0);
		expect(moved!.view.position[2]).toBeCloseTo(40, 0);

		// Tool mode disables Cesium navigation and gives the Potree canvas input.
		await page.evaluate(() => window.__camera!.api.cesiumToggleTool(true));
		const tool = await page.evaluate(() => window.__camera!.api.cesiumSnapshot());
		expect(tool!.cesiumSSCInputs).toBe(false);
		expect(tool!.canvasPointerEvents).toBe('auto');
		await page.evaluate(() => window.__camera!.api.cesiumToggleTool(false));
		const untooled = await page.evaluate(() => window.__camera!.api.cesiumSnapshot());
		expect(untooled!.cesiumSSCInputs).toBe(true);
		expect(untooled!.canvasPointerEvents).toBe('none');

		// Potree preset/fit wins over Cesium: it completes, pushes the pose back,
		// and is not undone by the next Cesium frame.
		await page.evaluate(() => window.__camera!.api.fit(0));
		await page.waitForTimeout(200);
		const fitted = await page.evaluate(() => window.__camera!.api.cesiumSnapshot());
		const fitMeasure = await page.evaluate(() => window.__camera!.api.measureFit());
		expect(fitMeasure.inside).toBe(true);
		expect(distance(fitted!.view.pivot, fitMeasure.center)).toBeLessThan(0.2);

		await page.waitForTimeout(600);
		const settled = await page.evaluate(() => window.__camera!.api.cesiumSnapshot());
		expect(distance(settled!.view.pivot, fitted!.view.pivot)).toBeLessThan(0.2);
		expect(settled!.view.radius).toBeCloseTo(fitted!.view.radius, 1);

		// Mode switch destroys the controller and restores Cesium/Potree input.
		const switched = await page.evaluate(() => window.__camera!.api.cesiumSwitchToOrbit());
		expect(switched.oldPresent).toBe(true);
		expect(switched.oldEnabled).toBe(false);
		expect(switched.oldStillListening).toBe(false);
		expect(switched.viewerCesium).toBeNull();
		expect(switched.inputHandlerCesium).toBeNull();
		expect(switched.sscInputs).toBe(true);
		expect(switched.canvasPointerEvents).toBe('');
	});
});
