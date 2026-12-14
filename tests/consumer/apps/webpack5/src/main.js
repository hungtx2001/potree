import { Viewer, loadPointCloud } from '@hungtx2001/potree';
import { runtime } from '@hungtx2001/potree/core';
import '@hungtx2001/potree/css';

runtime.setResourcePath('/potree-resources');

const errors = [];
window.addEventListener('error', (e) => errors.push(`window.error: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => errors.push(`unhandledrejection: ${String(e.reason?.message || e.reason)}`));

const CLOUD = '/pointclouds/lion_takanawa/cloud.js';
let viewer = null;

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
	for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 30) lit++;
	return lit / (width * height);
}

async function waitRendered() {
	const start = performance.now();
	while (performance.now() - start < 30_000) {
		if (viewer.scene.pointclouds.length && runtime.numNodesLoading === 0) {
			viewer.render();
			if (pixelRatio() >= 0.005) break;
		}
		await new Promise((r) => setTimeout(r, 100));
	}
}

const api = {
	errors,
	async init() {
		viewer = new Viewer(document.getElementById('viewer'));
		viewer.setPointBudget(1_000_000);
		viewer.setBackground('black');
		const { pointcloud } = await loadPointCloud(CLOUD, 'lion');
		viewer.scene.addPointCloud(pointcloud);
		viewer.fitToScreen();
		await waitRendered();
		return api.stats();
	},
	stats() {
		return {
			clouds: viewer.scene.pointclouds.map((c) => c.name),
			canvases: document.querySelectorAll('canvas').length,
			pixels: pixelRatio(),
			webpack: typeof __webpack_require__ !== 'undefined',
		};
	},
};

window.__consumer = api;
api.init();
