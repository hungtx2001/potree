import { Viewer, loadPointCloud, PointSizeType } from '@hungtx2001/potree';
import '@hungtx2001/potree/css';

/**
 * Minimal page for hardware visual acceptance: one viewer, one cloud, a fixed
 * camera, and the requested render mode. The runner reads pixels from the
 * canvas, so the page never moves the camera after it has fitted the cloud.
 */
const params = new URLSearchParams(location.search);
const config = {
	dataset: params.get('dataset') || '/pointclouds/lion_takanawa_las/cloud.js',
	attribute: params.get('attribute') || 'rgba',
	edl: params.get('edl') === '1',
	sizeType: params.get('sizeType') || 'fixed',
	pointSize: Number(params.get('pointSize') || 1),
	budget: Number(params.get('budget') || 2_000_000),
	clip: params.get('clip') === '1',
	background: params.get('background') || 'gradient',
	camera: params.get('camera') || 'perspective',
	// >1 pulls the camera back so coverage leaves room for point-size tests.
	radiusScale: Number(params.get('radiusScale') || 1),
};

const state = { ready: false, errors: [], config };
window.__visual = state;

window.addEventListener('error', (event) => state.errors.push(event.message));
window.addEventListener('unhandledrejection', (event) => state.errors.push(String(event.reason?.message || event.reason)));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
	const viewer = new Viewer(document.querySelector('#viewer'));
	state.viewer = viewer;
	viewer.setPointBudget?.(config.budget);
	viewer.setBackground?.(config.background);
	if (config.camera === 'orthographic') viewer.setCameraMode?.(1);

	const { pointcloud } = await loadPointCloud(config.dataset, 'visual');
	viewer.scene.addPointCloud(pointcloud);
	state.pointcloud = pointcloud;
	viewer.setEDLEnabled?.(config.edl);

	const sizeTypes = { fixed: PointSizeType.FIXED, attenuated: PointSizeType.ATTENUATED, adaptive: PointSizeType.ADAPTIVE };
	pointcloud.material.pointSizeType = sizeTypes[config.sizeType] ?? PointSizeType.FIXED;
	pointcloud.material.size = config.pointSize;
	pointcloud.material.activeAttributeName = config.attribute;
	viewer.fitToScreen();
	if (config.radiusScale !== 1) {
		viewer.scene.view.radius *= config.radiusScale;
	}

	if (config.clip) {
		const box = pointcloud.getBoundingBoxWorld();
		const centerX = (box.min.x + box.max.x) / 2;
		const centerY = (box.min.y + box.max.y) / 2;
		const half = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / 8 || 1;
		pointcloud.material.setCropPolygon([
			{ x: centerX - half, y: centerY - half },
			{ x: centerX + half, y: centerY - half },
			{ x: centerX + half, y: centerY + half },
			{ x: centerX - half, y: centerY + half },
		]);
	}

	// Wait for enough nodes so the frame is representative, then settle.
	const deadline = performance.now() + 60_000;
	while (performance.now() < deadline) {
		const visible = (pointcloud.visibleNodes || []).some((node) => (node.geometryNode || node).loaded);
		if (visible) break;
		await wait(16);
	}
	await wait(1500);
	state.pixelStats = captureStats();
	state.ready = true;
}

function captureStats() {
	const source = state.viewer?.renderer?.domElement;
	if (!source || !source.width) return null;
	const width = 320;
	const height = Math.max(1, Math.round((source.height / source.width) * width));
	const target = document.createElement('canvas');
	target.width = width;
	target.height = height;
	const context = target.getContext('2d', { willReadFrequently: true });
	if (!context) return null;
	context.drawImage(source, 0, 0, width, height);
	const pixels = context.getImageData(0, 0, width, height).data;
	const colors = new Set();
	let nonBackground = 0;
	let luminance = 0;
	let hash = 5381;
	const histogram = new Array(32).fill(0);
	// Background is sampled from the empty top-left corner.
	const bg = [pixels[0], pixels[1], pixels[2]];
	for (let index = 0; index < pixels.length; index += 4) {
		const r = pixels[index];
		const g = pixels[index + 1];
		const b = pixels[index + 2];
		if (Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(b - bg[2]) > 12) nonBackground += 1;
		colors.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
		const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
		luminance += luma;
		histogram[Math.min(31, Math.floor(luma / 8))] += 1;
		hash = ((hash << 5) + hash + r) | 0;
		hash = ((hash << 5) + hash + g) | 0;
		hash = ((hash << 5) + hash + b) | 0;
	}
	const total = width * height;
	return {
		width,
		height,
		background: bg,
		nonBackgroundRatio: nonBackground / total,
		uniqueColors: colors.size,
		meanLuminance: luminance / total,
		histogram: histogram.map((count) => count / total),
		hash: hash >>> 0,
		averageColor: (() => {
			let r = 0;
			let g = 0;
			let b = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				r += pixels[index];
				g += pixels[index + 1];
				b += pixels[index + 2];
			}
			return [Math.round(r / total), Math.round(g / total), Math.round(b / total)];
		})(),
	};
}

main().catch((error) => {
	state.errors.push(String(error?.stack || error?.message || error));
	state.ready = true;
});
