import { Viewer, loadPointCloud } from 'potree2';
import 'potree2/css';

const dataset = new URLSearchParams(location.search).get('dataset') || '/pointclouds/lion_takanawa/cloud.js';
const cycles = Math.max(1, Number(new URLSearchParams(location.search).get('cycles') || 3));

const state = {
	done: false,
	stage: 'init',
	dataset,
	errors: [],
	metrics: {},
};
window.__benchmark = state;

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

function measureFrames(durationMs) {
	return new Promise((resolve) => {
		const frameTimes = [];
		let start = nowMs();
		let last = start;
		const tick = () => {
			const current = nowMs();
			frameTimes.push(current - last);
			last = current;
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
	return {
		frames: frameTimes.length,
		avgFps: 1000 / avg,
		p1LowFps: 1000 / p95,
		avgFrameMs: avg,
		p95FrameMs: p95,
		medianFrameMs: percentile(0.5),
		maxFrameMs: sorted[sorted.length - 1],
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
	return {
		webgl2: Boolean(gl),
		vendor,
		renderer,
		hardwareAccelerated,
		contextLost: canvas ? canvas.getContext('webgl2')?.isContextLost?.() ?? null : null,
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

async function main() {
	const container = document.querySelector('#viewer');
	const initStart = nowMs();
	const viewer = new Viewer(container);
	const initMs = nowMs() - initStart;
	viewer.setEDLEnabled?.(false);
	viewer.setPointBudget?.(1_000_000);
	state.metrics.viewerInitMs = initMs;
	state.metrics.renderer = rendererInfo(viewer);
	state.metrics.heapBeforeLoad = heap();

	state.stage = 'load';
	const loadStart = nowMs();
	const { pointcloud } = await loadPointCloud(dataset, 'benchmark');
	const loadMs = nowMs() - loadStart;
	viewer.scene.addPointCloud(pointcloud);
	viewer.fitToScreen();
	state.metrics.loadMs = loadMs;
	state.metrics.firstVisibleMs = await waitForVisiblePoints(pointcloud, 120_000, nowMs());
	state.metrics.initialPoints = visiblePoints(pointcloud);
	state.stage = 'settle';
	await wait(2500);

	state.stage = 'frames';
	state.metrics.frames = summarizeFrames(await measureFrames(5000));
	state.metrics.heapAfterLoad = heap();
	state.metrics.visiblePoints = visiblePoints(pointcloud);
	state.metrics.allocatedBytes = pointcloud?.pcoGeometry?.buffer?.data?.byteLength ?? null;
	state.metrics.buffers = pointcloud?.visibleNodes?.length ?? null;
	state.metrics.renderCalls = viewer?.renderer?.info?.render?.calls ?? null;
	state.metrics.sceneMemory = viewer?.renderer?.info?.memory ?? null;

	state.stage = 'features';
	try {
		const material = pointcloud.material;
		const box = pointcloud.getBoundingBoxWorld ? pointcloud.getBoundingBoxWorld() : pointcloud.boundingBox;
		const centerX = (box.min.x + box.max.x) / 2;
		const centerY = (box.min.y + box.max.y) / 2;
		const half = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / 4 || 1;
		material.setCropPolygon([
			{ x: centerX - half, y: centerY - half },
			{ x: centerX + half, y: centerY - half },
			{ x: centerX + half, y: centerY + half },
			{ x: centerX - half, y: centerY + half },
		]);
		material.setClipSelected([0, 1]);
		material.setClipHighlight([0, 1]);
		await wait(500);
		state.metrics.features = {
			cropVertexCount: material.cropVertexCount,
			clipSelected: Array.from(material.clipSelected),
			clipHighlight: Array.from(material.clipHighlight),
		};
		material.setCropPolygon(null);
		material.setClipSelected(null);
		material.setClipHighlight(null);
	} catch (error) {
		state.errors.push(`features: ${error?.stack || error?.message || error}`);
	}

	state.stage = 'cycles';
	state.metrics.cycleHeaps = [];
	for (let index = 0; index < cycles; index += 1) {
		viewer.scene.removeAllPointClouds();
		await wait(200);
		const cycleStart = nowMs();
		const loaded = await loadPointCloud(dataset, `benchmark-${index}`);
		viewer.scene.addPointCloud(loaded.pointcloud);
		viewer.fitToScreen();
		const visibleMs = await waitForVisiblePoints(loaded.pointcloud, 60_000, nowMs());
		await wait(500);
		state.metrics.cycleHeaps.push({
			index,
			loadMs: nowMs() - cycleStart,
			firstVisibleMs: visibleMs,
			heap: heap(),
		});
	}

	state.metrics.finalVisiblePoints = visiblePoints(viewer.scene.pointclouds?.[0]);
	state.stage = 'destroy';
	viewer.destroy();
	await wait(100);
	state.metrics.canvasAfterDestroy = document.querySelectorAll('canvas').length;
	state.metrics.heapAfterDestroy = heap();
	state.done = true;
	state.stage = 'done';
}

main().catch((error) => {
	state.errors.push(String(error?.stack || error?.message || error));
	state.done = true;
	state.stage = 'error';
});
