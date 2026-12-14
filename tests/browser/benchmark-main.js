import * as THREE from 'three';
import { Viewer, loadPointCloud, Measure, PointSizeType, lru, runtime } from '@hungtx2001/potree';
import '@hungtx2001/potree/css';

const params = new URLSearchParams(location.search);
const number = (name, fallback) => {
	const raw = params.get(name);
	if (raw == null || raw === '') return fallback;
	const value = Number(raw);
	return Number.isFinite(value) ? value : fallback;
};

const config = {
	dataset: params.get('dataset') || '/pointclouds/lion_takanawa/cloud.js',
	cycles: Math.max(0, number('cycles', 3)),
	budget: number('budget', 1_000_000),
	edl: params.get('edl') === '1',
	edlStrength: number('edlStrength', 0.4),
	sizeType: params.get('sizeType') || 'fixed',
	pointSize: number('pointSize', 1),
	attribute: params.get('attribute') || null,
	motion: params.get('motion') || 'static',
	duration: number('duration', 5000),
	warmup: number('warmup', 1500),
	settle: number('settle', 2500),
	multi: Math.max(1, number('multi', 1)),
	clip: params.get('clip') === '1',
	tools: params.get('tools') === '1',
	mode: params.get('mode') || 'benchmark',
};

const SOAK_INTERVAL_MS = number('soakInterval', 30_000);

const state = {
	done: false,
	stage: 'init',
	dataset: config.dataset,
	config,
	errors: [],
	metrics: {},
};
window.__benchmark = state;

// three's renderer.info is reset on every WebGLRenderer.render() call and Potree
// draws point nodes with raw GL, so count draw calls on the context itself.
const drawStats = { available: false, instrumented: false, drawArrays: 0, drawElements: 0, points: 0, frames: 0 };
function instrumentDrawCalls(gl) {
	if (!gl || drawStats.instrumented) return;
	try {
		const drawArrays = gl.drawArrays.bind(gl);
		const drawElements = gl.drawElements.bind(gl);
		const wrappedArrays = (mode, first, count) => {
			drawStats.drawArrays += 1;
			if (mode === gl.POINTS) drawStats.points += count;
			return drawArrays(mode, first, count);
		};
		const wrappedElements = (mode, count, type, offset) => {
			drawStats.drawElements += 1;
			if (mode === gl.POINTS) drawStats.points += count;
			return drawElements(mode, count, type, offset);
		};
		gl.drawArrays = wrappedArrays;
		gl.drawElements = wrappedElements;
		drawStats.instrumented = true;
		drawStats.available = gl.drawArrays === wrappedArrays && gl.drawElements === wrappedElements;
	} catch {
		drawStats.available = false;
	}
}

function resetDrawStats() {
	drawStats.drawArrays = 0;
	drawStats.drawElements = 0;
	drawStats.points = 0;
	drawStats.frames = 0;
}

window.addEventListener('error', (event) => state.errors.push(event.message));
window.addEventListener('unhandledrejection', (event) => state.errors.push(String(event.reason?.message || event.reason)));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function nowMs() {
	return performance.now();
}

function visiblePoints(pointcloud) {
	return (pointcloud?.visibleNodes || []).reduce((sum, node) => {
		const geometryNode = node.geometryNode || node;
		return sum + (geometryNode.loaded ? geometryNode.numPoints || 0 : 0);
	}, 0);
}

async function waitForVisiblePoints(pointcloud, timeoutMs, start) {
	while (nowMs() - start < timeoutMs) {
		if (visiblePoints(pointcloud) > 0) return nowMs() - start;
		await wait(16);
	}
	return null;
}

/**
 * Frame timings from the viewer's animation loop (three's setAnimationLoop), so
 * a plain rAF tick fires once per rendered frame.
 */
function measureFrames(durationMs, onFrame) {
	return new Promise((resolve) => {
		const frameTimes = [];
		const start = nowMs();
		let last = start;
		const tick = () => {
			const current = nowMs();
			frameTimes.push(current - last);
			last = current;
			drawStats.frames += 1;
			onFrame?.(current - start);
			if (current - start < durationMs) {
				requestAnimationFrame(tick);
			} else {
				resolve(frameTimes.slice(1));
			}
		};
		requestAnimationFrame(tick);
	});
}

function summarizeFrames(frameTimes) {
	if (!frameTimes.length) return null;
	const sorted = [...frameTimes].sort((a, b) => a - b);
	const percentile = (p) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
	const avg = frameTimes.reduce((sum, value) => sum + value, 0) / frameTimes.length;
	const p95 = percentile(0.95);
	const p99 = percentile(0.99);
	return {
		frames: frameTimes.length,
		avgFps: 1000 / avg,
		p1LowFps: 1000 / p99,
		avgFrameMs: avg,
		medianFrameMs: percentile(0.5),
		p95FrameMs: p95,
		p99FrameMs: p99,
		minFrameMs: sorted[0],
		maxFrameMs: sorted[sorted.length - 1],
		spreadMs: sorted[sorted.length - 1] - sorted[0],
	};
}

function rendererInfo(viewer) {
	const canvas = viewer?.renderer?.domElement;
	let gl = null;
	try {
		gl = canvas?.getContext('webgl2') || null;
	} catch {
		gl = null;
	}
	let vendor = null;
	let renderer = null;
	if (gl) {
		const debug = gl.getExtension('WEBGL_debug_renderer_info');
		if (debug) {
			vendor = gl.getParameter(debug.UNMASKED_VENDOR_WEBGL);
			renderer = gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
		}
	}
	const text = `${vendor || ''} ${renderer || ''}`.toLowerCase();
	const hardwareAccelerated = Boolean(gl) && !/swiftshader|software|llvmpipe|mesa offscreen/.test(text);
	const timerQuery = Boolean(gl?.getExtension?.('EXT_disjoint_timer_query_webgl2'));
	return {
		webgl2: Boolean(gl),
		webglVersion: gl ? gl.getParameter(gl.VERSION) : null,
		glslVersion: gl ? gl.getParameter(gl.SHADING_LANGUAGE_VERSION) : null,
		antialias: gl?.getContextAttributes?.().antialias ?? null,
		vendor,
		renderer,
		hardwareAccelerated,
		gpuTimerQuery: timerQuery,
		maxTextureSize: gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : null,
		contextLost: canvas ? gl?.isContextLost?.() ?? null : null,
	};
}

function heap() {
	globalThis.gc?.();
	const memory = performance.memory;
	if (!memory) return null;
	return {
		usedHeapBytes: memory.usedJSHeapSize,
		totalHeapBytes: memory.totalJSHeapSize,
		heapLimitBytes: memory.jsHeapSizeLimit,
	};
}

/**
 * GPU frame time from EXT_disjoint_timer_query_webgl2. The query wraps the
 * viewer's own render(), so it measures the GL work of a frame rather than the
 * CPU submission time.
 */
function createGpuTimer(viewer) {
	const gl = viewer?.renderer?.domElement?.getContext('webgl2');
	const ext = gl?.getExtension('EXT_disjoint_timer_query_webgl2');
	if (!ext || gl.QUERY_RESULT_AVAILABLE === undefined) return null;
	const pending = [];
	const samples = [];
	let active = null;
	const timer = {
		begin() {
			if (active) return;
			const query = gl.createQuery();
			if (!query) return;
			try {
				gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
				active = query;
			} catch {
				gl.deleteQuery(query);
				active = null;
			}
		},
		end() {
			if (!active) return;
			try {
				gl.endQuery(ext.TIME_ELAPSED_EXT);
				pending.push(active);
			} catch {
				// context lost
			}
			active = null;
		},
		poll() {
			if (gl.isContextLost?.()) return;
			const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
			while (pending.length) {
				const query = pending[0];
				if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
				pending.shift();
				if (!disjoint) {
					const nanoseconds = gl.getQueryParameter(query, gl.QUERY_RESULT);
					if (typeof nanoseconds === 'number' && nanoseconds > 0) samples.push(nanoseconds / 1e6);
				}
				gl.deleteQuery(query);
			}
		},
		take() {
			timer.poll();
			return samples.splice(0);
		},
	};
	const render = viewer.render.bind(viewer);
	viewer.render = (...renderArgs) => {
		timer.begin();
		try {
			return render(...renderArgs);
		} finally {
			timer.end();
		}
	};
	return timer;
}

function summarizeGpu(samples) {
	if (!samples?.length) return { supported: true, samples: 0, medianMs: null, p95Ms: null, avgMs: null };
	const sorted = [...samples].sort((a, b) => a - b);
	const pick = (p) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
	return {
		supported: true,
		samples: samples.length,
		medianMs: pick(0.5),
		p95Ms: pick(0.95),
		maxMs: sorted[sorted.length - 1],
		avgMs: samples.reduce((sum, value) => sum + value, 0) / samples.length,
	};
}

function rendererCounters(viewer) {
	const info = viewer?.renderer?.info;
	// Potree issues raw GL calls, so three's counters miss its own caches; read
	// the renderer's maps directly to tell a cache from a leak.
	// The raw-GL renderer owns the caches; StandardRenderer/EDLRenderer delegate to it.
	const potreeRenderer = viewer?.pRenderer ?? null;
	return {
		programs: info?.programs?.length ?? null,
		geometries: info?.memory?.geometries ?? null,
		textures: info?.memory?.textures ?? null,
		potreeBuffers: potreeRenderer?.buffers?.size ?? null,
		potreeShaders: potreeRenderer?.shaders?.size ?? null,
		potreeTextures: potreeRenderer?.textures?.size ?? null,
		potreeTextureOwners: potreeRenderer?._textureOwners?.size ?? null,
		lruItems: Object.keys(lru?.items ?? {}).length,
	};
}

function sceneStats(viewer) {
	const clouds = viewer.scene.pointclouds;
	let visibleNodes = 0;
	let renderedPoints = 0;
	for (const cloud of clouds) {
		visibleNodes += cloud.visibleNodes?.length ?? 0;
		renderedPoints += visiblePoints(cloud);
	}
	return {
		clouds: clouds.length,
		visibleNodes,
		renderedPoints,
		drawCallsPerFrame: drawStats.frames ? (drawStats.drawArrays + drawStats.drawElements) / drawStats.frames : null,
		pointsPerFrame: drawStats.frames ? drawStats.points / drawStats.frames : null,
	};
}

/** Deterministic camera paths driven through the view the input handlers mutate. */
function startMotion(viewer, motion) {
	if (!motion || motion === 'static') return () => {};
	const view = viewer.scene.view;
	let handle = 0;
	let frame = 0;
	const pivot = view.getPivot().clone();
	const startPosition = view.position.clone();
	const radius = Math.max(view.radius, 1e-3);
	const drive = () => {
		frame += 1;
		if (motion === 'orbit') {
			view.yaw += 0.012;
		} else if (motion === 'pan') {
			// Bounded lateral sweep: a straight translate would leave the cloud
			// entirely behind and measure an empty frame.
			const offset = Math.sin(frame * 0.01) * radius * 0.25;
			view.position.set(
				startPosition.x + Math.cos(view.yaw) * offset,
				startPosition.y + Math.sin(view.yaw) * offset,
				startPosition.z,
			);
			view.lookAt(pivot);
		} else if (motion === 'zoom') {
			view.radius = radius * (0.85 + 0.3 * (0.5 + 0.5 * Math.sin(frame * 0.02)));
		} else if (motion === 'fly') {
			const angle = frame * 0.008;
			view.position.set(
				startPosition.x + Math.cos(angle) * radius * 0.3,
				startPosition.y + Math.sin(angle) * radius * 0.3,
				startPosition.z + Math.sin(angle * 0.5) * radius * 0.1,
			);
			view.lookAt(pivot);
		}
		handle = requestAnimationFrame(drive);
	};
	handle = requestAnimationFrame(drive);
	return () => cancelAnimationFrame(handle);
}

function applyConfig(viewer, pointcloud) {
	viewer.setEDLEnabled?.(config.edl);
	viewer.setEDLStrength?.(config.edlStrength);
	viewer.setPointBudget?.(config.budget);
	const material = pointcloud.material;
	const sizeTypes = {
		fixed: PointSizeType.FIXED,
		attenuated: PointSizeType.ATTENUATED,
		adaptive: PointSizeType.ADAPTIVE,
	};
	if (sizeTypes[config.sizeType] !== undefined) material.pointSizeType = sizeTypes[config.sizeType];
	if (Number.isFinite(config.pointSize)) material.size = config.pointSize;
	if (config.attribute) material.activeAttributeName = config.attribute;
}

async function loadCloud(viewer, url, name) {
	const { pointcloud } = await loadPointCloud(url, name);
	viewer.scene.addPointCloud(pointcloud);
	return pointcloud;
}

function attachClip(viewer, pointcloud) {
	const box = pointcloud.getBoundingBoxWorld ? pointcloud.getBoundingBoxWorld() : pointcloud.boundingBox;
	const centerX = (box.min.x + box.max.x) / 2;
	const centerY = (box.min.y + box.max.y) / 2;
	const half = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / 8 || 1;
	pointcloud.material.setCropPolygon([
		{ x: centerX - half, y: centerY - half },
		{ x: centerX + half, y: centerY - half },
		{ x: centerX + half, y: centerY + half },
		{ x: centerX - half, y: centerY + half },
	]);
	pointcloud.material.setClipSelected([0, 1]);
	pointcloud.material.setClipHighlight([0, 1]);
}

function detachClip(pointcloud) {
	pointcloud.material.setCropPolygon(null);
	pointcloud.material.setClipSelected(null);
	pointcloud.material.setClipHighlight(null);
}

async function main() {
	const container = document.querySelector('#viewer');
	const initStart = nowMs();
	const viewer = new Viewer(container);
	state.metrics.viewerInitMs = nowMs() - initStart;
	state.metrics.renderer = rendererInfo(viewer);
	state.metrics.gpuTimer = state.metrics.renderer.gpuTimerQuery ? { supported: true } : { supported: false };

	if (config.mode === 'soak') {
		await soak(viewer);
		return;
	}

	// CPU time inside the viewer loop (update + render), attributed by the
	// viewer's own performance marks. Used to split GPU time from CPU time.
	if (params.get('timings') === '1') runtime.measureTimings = true;

	const gpuTimer = createGpuTimer(viewer);
	state.metrics.heapBeforeLoad = heap();

	state.stage = 'load';
	const loadStart = nowMs();
	const pointcloud = await loadCloud(viewer, config.dataset, 'benchmark-0');
	state.metrics.loadMs = nowMs() - loadStart;
	viewer.fitToScreen();
	state.metrics.firstVisibleMs = await waitForVisiblePoints(pointcloud, 120_000, nowMs());
	state.metrics.initialPoints = visiblePoints(pointcloud);

	for (let extra = 1; extra < config.multi; extra += 1) {
		state.stage = `load-extra-${extra}`;
		const cloud = await loadCloud(viewer, config.dataset, `benchmark-${extra}`);
		cloud.position.x += extra * 0.05;
	}

	applyConfig(viewer, pointcloud);
	viewer.fitToScreen();
	instrumentDrawCalls(viewer.renderer?.domElement?.getContext('webgl2'));

	state.stage = 'settle';
	await wait(config.settle);
	state.metrics.heapAfterLoad = heap();
	state.metrics.visiblePoints = visiblePoints(pointcloud);

	state.stage = 'warmup';
	await measureFrames(config.warmup, () => gpuTimer?.poll());

	state.stage = 'frames';
	resetDrawStats();
	gpuTimer?.take();
	const stopMotion = startMotion(viewer, config.motion);
	const frameSamples = [];
	state.metrics.frames = summarizeFrames(
		await measureFrames(config.duration, (elapsed) => {
			gpuTimer?.poll();
			if (frameSamples.length < 240 && elapsed >= frameSamples.length * 250) {
				frameSamples.push({ t: Math.round(elapsed), nodes: pointcloud.visibleNodes?.length ?? 0 });
			}
		}),
	);
	stopMotion();
	state.metrics.gpuFrame = summarizeGpu(gpuTimer?.take());
	if (params.get('timings') === '1') {
		const measures = performance.getEntriesByType('measure');
		const byName = {};
		for (const entry of measures) (byName[entry.name] ??= []).push(entry.duration);
		state.metrics.loopCpu = summarizeGpu(byName.loop ?? []);
		state.metrics.timings = Object.fromEntries(
			Object.entries(byName).sort((a, b) => b[1].length - a[1].length).map(([name, values]) => [name, summarizeGpu(values)])
		);
		performance.clearMeasures();
	}
	state.metrics.frameSamples = frameSamples;
	state.metrics.drawCalls = {
		instrumented: drawStats.available,
		perFrame: state.metrics.frames ? (drawStats.drawArrays + drawStats.drawElements) / drawStats.frames : null,
		pointsPerFrame: state.metrics.frames ? drawStats.points / drawStats.frames : null,
	};
	state.metrics.scene = sceneStats(viewer);
	state.metrics.rendererCounters = rendererCounters(viewer);
	state.metrics.buffers = pointcloud.visibleNodes?.length ?? null;
	state.metrics.renderCalls = state.metrics.drawCalls.perFrame;
	state.metrics.sceneMemory = viewer.renderer?.info?.memory ?? null;
	state.metrics.visibleNodes = pointcloud.visibleNodes?.length ?? null;
	state.metrics.workerThroughput = state.metrics.loadMs
		? { pointsPerSecond: Math.round((visiblePoints(pointcloud) / state.metrics.loadMs) * 1000) }
		: null;

	state.stage = 'features';
	try {
		const material = pointcloud.material;
		attachClip(viewer, pointcloud);
		await wait(500);
		state.metrics.features = {
			cropVertexCount: material.cropVertexCount,
			clipSelected: Array.from(material.clipSelected || []),
			clipHighlight: Array.from(material.clipHighlight || []),
		};
		detachClip(pointcloud);
	} catch (error) {
		state.errors.push(`features: ${error?.stack || error?.message || error}`);
	}

	if (config.clip) {
		state.stage = 'clip';
		attachClip(viewer, pointcloud);
		await wait(300);
		resetDrawStats();
		state.metrics.clipFrames = summarizeFrames(await measureFrames(Math.min(3000, config.duration)));
		state.metrics.clipNodes = pointcloud.visibleNodes?.length ?? 0;
		detachClip(pointcloud);
	}

	if (config.tools) {
		state.stage = 'tools';
		try {
			const box = pointcloud.getBoundingBoxWorld();
			const center = box.getCenter(new THREE.Vector3());
			const reach = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / 8 || 1;
			const measurement = new Measure();
			measurement.addMarker(new THREE.Vector3(center.x - reach, center.y, center.z));
			measurement.addMarker(new THREE.Vector3(center.x + reach, center.y, center.z));
			viewer.scene.addMeasurement(measurement);
			viewer.scene.addAnnotation(new THREE.Vector3(center.x, center.y, box.max.z), { title: 'benchmark' });
			state.metrics.tools = { measurement: 'distance', annotations: 1 };
		} catch (error) {
			state.metrics.tools = { error: String(error?.message || error) };
		}
		resetDrawStats();
		state.metrics.toolFrames = summarizeFrames(await measureFrames(Math.min(3000, config.duration)));
	}

	state.stage = 'cycles';
	state.metrics.cycleHeaps = [];
	for (let index = 0; index < config.cycles; index += 1) {
		viewer.scene.removeAllPointClouds();
		await wait(200);
		const cycleStart = nowMs();
		const loaded = await loadCloud(viewer, config.dataset, `benchmark-cycle-${index}`);
		viewer.fitToScreen();
		const visibleMs = await waitForVisiblePoints(loaded, 60_000, nowMs());
		await wait(500);
		state.metrics.cycleHeaps.push({
			index,
			loadMs: nowMs() - cycleStart,
			firstVisibleMs: visibleMs,
			heap: heap(),
			resources: { ...rendererCounters(viewer), canvases: document.querySelectorAll('canvas').length },
		});
	}

	state.metrics.finalVisiblePoints = visiblePoints(viewer.scene.pointclouds?.[0]);
	state.metrics.finalResources = { ...rendererCounters(viewer), canvases: document.querySelectorAll('canvas').length };
	state.metrics.gpuTimer = { supported: Boolean(gpuTimer), samples: state.metrics.gpuFrame?.samples ?? 0 };
	state.stage = 'destroy';
	viewer.destroy();
	await wait(100);
	state.metrics.canvasAfterDestroy = document.querySelectorAll('canvas').length;
	state.metrics.heapAfterDestroy = heap();
	state.done = true;
	state.stage = 'done';
}

/**
 * Long-running soak: camera motion, material/clip switching and periodic
 * samples. Everything goes through the public API; no scene is re-created.
 */
async function soak(viewer) {
	const totalMs = number('soakDuration', 30 * 60 * 1000);
	const pointcloud = await loadCloud(viewer, config.dataset, 'soak-0');
	applyConfig(viewer, pointcloud);
	viewer.fitToScreen();
	await waitForVisiblePoints(pointcloud, 120_000, nowMs());
	await wait(2000);
	state.metrics.heapAfterLoad = heap();
	state.metrics.samples = [];
	const attributes = ['rgba', 'intensity', 'elevation', 'classification'];
	let attributeIndex = 0;
	let clipping = false;
	const soakStart = nowMs();
	const startPosition = viewer.scene.view.position.clone();
	const startRadius = viewer.scene.view.radius || 1;
	let lastSample = soakStart;
	const view = viewer.scene.view;

	// One rAF chain for the whole soak: camera motion, sampling, frame buckets.
	let lastFrame = soakStart;
	const bucket = { frames: 0, total: 0, max: 0 };
	let soakFrames = 0;
	const drive = () => {
		soakFrames += 1;
		const now = nowMs();
		const elapsed = now - soakStart;
		const delta = now - lastFrame;
		lastFrame = now;
		bucket.frames += 1;
		bucket.total += delta;
		bucket.max = Math.max(bucket.max, delta);

		const angle = elapsed * 0.0004;
		view.position.set(
			startPosition.x + Math.cos(angle) * startRadius * 0.35,
			startPosition.y + Math.sin(angle) * startRadius * 0.35,
			startPosition.z + Math.sin(angle * 0.7) * startRadius * 0.1,
		);
		view.lookAt(startPosition);

		if (now - lastSample >= SOAK_INTERVAL_MS) {
			state.metrics.samples.push({
				t: Math.round(elapsed),
				heap: heap(),
				resources: { ...rendererCounters(viewer), canvases: document.querySelectorAll('canvas').length },
				visiblePoints: visiblePoints(pointcloud),
				visibleNodes: pointcloud.visibleNodes?.length ?? 0,
				avgFps: bucket.frames ? (1000 * bucket.frames) / bucket.total : null,
				maxFrameMs: bucket.max,
				errors: state.errors.length,
			});
			bucket.frames = 0;
			bucket.total = 0;
			bucket.max = 0;
			lastSample = now;
			const available = pointcloud.pcoGeometry?.pointAttributes?.attributes?.map((item) => item.name) || [];
			for (let attempt = 0; attempt < attributes.length; attempt += 1) {
				attributeIndex = (attributeIndex + 1) % attributes.length;
				if (available.includes(attributes[attributeIndex])) break;
			}
			if (available.includes(attributes[attributeIndex])) {
				pointcloud.material.activeAttributeName = attributes[attributeIndex];
			}
			clipping = !clipping;
			if (clipping) attachClip(viewer, pointcloud);
			else detachClip(pointcloud);
		}

		if (elapsed < totalMs) {
			requestAnimationFrame(drive);
		} else {
			state.metrics.soakDurationMs = Math.round(elapsed);
			state.metrics.soakFrames = {
				frames: soakFrames,
				lastSampleFrames: bucket.frames,
				lastSampleAvgFps: bucket.frames ? (1000 * bucket.frames) / bucket.total : null,
				lastSampleMaxFrameMs: bucket.max,
				// Draw counters are cumulative over the soak, so divide by every frame.
				avgDrawCallsPerFrame: soakFrames
					? (drawStats.drawArrays + drawStats.drawElements) / soakFrames
					: null,
			};
			state.metrics.heapAfterSoak = heap();
			state.metrics.finalVisiblePoints = visiblePoints(pointcloud);
			state.stage = 'destroy';
			viewer.destroy();
			state.metrics.canvasAfterDestroy = document.querySelectorAll('canvas').length;
			state.metrics.heapAfterDestroy = heap();
			state.done = true;
			state.stage = 'done';
		}
	};

	instrumentDrawCalls(viewer.renderer?.domElement?.getContext('webgl2'));
	resetDrawStats();
	requestAnimationFrame(drive);
}

main().catch((error) => {
	state.errors.push(String(error?.stack || error?.message || error));
	state.done = true;
	state.stage = 'error';
});
