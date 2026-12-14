import { Viewer, Scene, loadPointCloud, loadProject } from '@hungtx2001/potree';
import { runtime } from '@hungtx2001/potree/core';
import '@hungtx2001/potree/css';

runtime.setResourcePath('/potree-resources');

const CLOUD = '/pointclouds/lion_takanawa/cloud.js';
const CLOUD_LAS = '/pointclouds/lion_takanawa_las/cloud.js';

const errors = [];
window.addEventListener('error', (e) => errors.push(`window.error: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => errors.push(`unhandledrejection: ${String(e.reason?.message || e.reason)}`));

let viewer = null;
let scene = null;

function ensureViewer() {
	if (viewer && !viewer._isDestroyed) return viewer;
	document.getElementById('viewer').innerHTML = '';
	viewer = new Viewer(document.getElementById('viewer'));
	viewer.setPointBudget(1_000_000);
	viewer.setBackground('black');
	scene = viewer.scene;
	return viewer;
}

async function addCloud(url, name) {
	const { pointcloud } = await loadPointCloud(url, name);
	scene.addPointCloud(pointcloud);
	return pointcloud;
}

async function waitRendered(minRatio = 0.005) {
	const start = performance.now();
	while (performance.now() - start < 30_000) {
		if (viewer.scene.pointclouds.length > 0 && runtime.numNodesLoading === 0) {
			viewer.render();
			const ratio = pixelRatio();
			if (ratio >= minRatio) return ratio;
		}
		await new Promise((r) => setTimeout(r, 100));
	}
	return pixelRatio();
}

function pixelRatio() {
	const canvas = viewer?.renderer?.domElement;
	if (!canvas || !canvas.width) return 0;
	const width = 240;
	const height = Math.max(1, Math.round((canvas.height / canvas.width) * width));
	const copy = document.createElement('canvas');
	copy.width = width;
	copy.height = height;
	const ctx = copy.getContext('2d');
	ctx.drawImage(canvas, 0, 0, width, height);
	const data = ctx.getImageData(0, 0, width, height).data;
	let lit = 0;
	for (let i = 0; i < data.length; i += 4) {
		if (data[i] + data[i + 1] + data[i + 2] > 30) lit++;
	}
	return lit / (width * height);
}

function listenerBalance() {
	const probe = window.__listenerProbe;
	const sum = (bucket) => Object.fromEntries(Object.entries(bucket).filter(([, n]) => n !== 0));
	return { window: sum(probe.window), document: sum(probe.document) };
}

const api = {
	ready: false,
	errors,
	async init() {
		ensureViewer();
		await addCloud(CLOUD, 'lion');
		viewer.fitToScreen();
		await waitRendered();
		api.ready = true;
		return api.stats();
	},
	async addSecondCloud() {
		await addCloud(CLOUD_LAS, 'lion_las');
		viewer.fitToScreen();
		await waitRendered();
		return api.stats();
	},
	async switchScene() {
		for (const cloud of [...viewer.scene.pointclouds]) viewer.scene.removePointCloud(cloud, false);
		const next = new Scene(viewer.renderer);
		viewer.setScene(next);
		scene = viewer.scene;
		await addCloud(CLOUD_LAS, 'lion_las');
		viewer.fitToScreen();
		await waitRendered();
		return api.stats();
	},
	resize(width, height) {
		const container = document.getElementById('viewer');
		container.style.width = `${width}px`;
		container.style.height = `${height}px`;
		window.dispatchEvent(new Event('resize'));
		viewer.render();
		return api.stats();
	},
	startTool(type) {
		const args = {
			distance: { showDistances: true, closed: false, name: 'Distance' },
			area: { showDistances: true, showArea: true, closed: true, name: 'Area' },
			height: { showHeight: true, closed: false, maxMarkers: 2, name: 'Height' },
		}[type];
		if (!args) throw new Error(`unsupported tool ${type}`);
		const measure = viewer.measuringTool.startInsertion(args);
		return {
			type,
			name: measure.name,
			sceneMeasurements: viewer.scene.measurements.length,
			markers: measure.points.length,
		};
	},
	cancelTool() {
		viewer.dispatchEvent({ type: 'cancel_insertions' });
		return viewer.scene.measurements.length;
	},
	async saveLoadRoundtrip() {
		const saved = viewer.saveProject();
		const urls = saved.pointclouds.map((p) => p.url);
		viewer.scene.removeAllPointClouds();
		const emptied = viewer.scene.pointclouds.length;
		await loadProject(viewer, saved);
		await waitRendered();
		return { savedUrls: urls, emptied, restored: viewer.scene.pointclouds.length, type: saved.type };
	},
	async destroyAndReinit() {
		viewer.destroy();
		const afterDestroy = { canvases: document.querySelectorAll('canvas').length, listeners: listenerBalance() };
		viewer = null;
		await api.init();
		return { afterDestroy, afterReinit: api.stats() };
	},
	stats() {
		const canvas = viewer?.renderer?.domElement;
		return {
			clouds: viewer.scene.pointclouds.map((c) => c.name),
			canvases: document.querySelectorAll('canvas').length,
			pixels: pixelRatio(),
			listeners: listenerBalance(),
			rendererSize: canvas ? [canvas.width, canvas.height] : null,
			viewerDestroyed: !!viewer?._isDestroyed,
		};
	},
};

window.__consumer = api;
api.init().catch((error) => {
	errors.push(String(error?.message || error));
	console.error(error);
});
