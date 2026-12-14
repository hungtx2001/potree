import { Viewer, loadPointCloud } from '@hungtx2001/potree';
import '@hungtx2001/potree/css';

/**
 * Pixel-level harness for the attribute/filter matrix: one viewer, one fixed
 * cloud, and imperative switches the Playwright spec drives. Stats are read
 * from the real WebGL canvas, never from scene state.
 */
const params = new URLSearchParams(location.search);
const config = {
	dataset: params.get('dataset') || '/pointclouds/lion_takanawa.copc.laz',
	mode: params.get('mode') || 'rgba',
	hq: params.get('hq') === '1',
};

const state = {
	ready: false,
	errors: [],
	warnings: [],
	config,
	stats: null,
};
window.__attrs = state;

window.addEventListener('error', (event) => state.errors.push(event.message));
window.addEventListener('unhandledrejection', (event) => state.errors.push(String(event.reason?.message || event.reason)));

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
	for (let index = 0; index < pixels.length; index += 4) {
		const r = pixels[index];
		const g = pixels[index + 1];
		const b = pixels[index + 2];
		// Background is black; low-alpha/antialiased fragments stay below the cut.
		if (r + g + b > 24) nonBackground += 1;
		colors.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
		luminance += 0.2126 * r + 0.7152 * g + 0.0722 * b;
		hash = ((hash << 5) + hash + r) | 0;
		hash = ((hash << 5) + hash + g) | 0;
		hash = ((hash << 5) + hash + b) | 0;
	}
	const total = width * height;
	return {
		nonBackground,
		nonBackgroundRatio: nonBackground / total,
		uniqueColors: colors.size,
		meanLuminance: luminance / total,
		hash: hash >>> 0,
	};
}

function geometryNodes(pointcloud) {
	return (pointcloud.visibleNodes || [])
		.map((node) => node.geometryNode || node)
		.filter((node) => node.geometry);
}

function attributeNames(pointcloud) {
	const names = new Set();
	for (const node of geometryNodes(pointcloud)) {
		for (const name of Object.keys(node.geometry.attributes)) names.add(name);
	}
	return [...names];
}

function absoluteValues(pointcloud, name) {
	const values = [];
	for (const node of geometryNodes(pointcloud)) {
		const attribute = node.geometry.attributes[name];
		if (!attribute) continue;
		const offset = attribute.potree?.offset ?? 0;
		for (let i = 0; i < attribute.count; i++) values.push(attribute.getX(i) + offset);
	}
	return values;
}

function rangeOf(pointcloud, name) {
	const attribute = pointcloud.getAttribute?.(name);
	if (attribute) return [attribute.range[0], attribute.range[1]];
	const values = absoluteValues(pointcloud, name);
	return [Math.min(...values), Math.max(...values)];
}

function membersInRange(pointcloud, name, min, max) {
	return absoluteValues(pointcloud, name).filter((value) => value >= min && value <= max).length;
}

async function settle() {
	await wait(400);
	state.stats = captureStats();
}

async function main() {
	const viewer = new Viewer(document.querySelector('#viewer'));
	state.viewer = viewer;
	viewer.setPointBudget?.(5_000_000);
	viewer.setBackground?.('black');
	viewer.addEventListener('hq_unsupported', (event) => {
		state.warnings.push({ property: event.property, value: event.value });
	});

	const { pointcloud } = await loadPointCloud(config.dataset, 'attrs');
	viewer.scene.addPointCloud(pointcloud);
	state.pointcloud = pointcloud;
	pointcloud.material.size = 3;
	pointcloud.material.pointSizeType = 0; // FIXED
	viewer.setMaterial(config.mode);
	viewer.setQuality?.(config.hq ? 'splats' : 'standard');
	viewer.fitToScreen();

	const deadline = performance.now() + 60_000;
	while (performance.now() < deadline) {
		if (geometryNodes(pointcloud).length > 0) break;
		await wait(16);
	}
	await wait(1000);
	await settle();

	state.api = {
		async setMode(mode) {
			viewer.setMaterial(mode);
			await settle();
			return state.stats;
		},
		async setActiveAttribute(name) {
			pointcloud.material.activeAttributeName = name;
			await settle();
			return state.stats;
		},
		setFilter(name, range) {
			if (name === 'gps-time') viewer.setFilterGPSTimeRange(range[0], range[1]);
			else if (name === 'return number') viewer.setFilterReturnNumberRange(range[0], range[1]);
			else if (name === 'number of returns') viewer.setFilterNumberOfReturnsRange(range[0], range[1]);
			else if (name === 'source id' || name === 'point source id') viewer.setFilterPointSourceIDRange(range[0], range[1]);
		},
		resetFilters() {
			viewer.setFilterReturnNumberRange(0, 7);
			viewer.setFilterNumberOfReturnsRange(0, 7);
			viewer.setFilterGPSTimeRange(-Infinity, Infinity);
			viewer.setFilterPointSourceIDRange(0, 65535);
		},
		setClassificationVisible(key, visible) {
			viewer.setClassificationVisibility(key, visible);
		},
		setHQ(value) {
			viewer.setQuality?.(value ? 'splats' : 'standard');
		},
		setShape(value) {
			pointcloud.material.shape = value;
		},
		setOpacity(value) {
			pointcloud.material.opacity = value;
		},
		async capture() {
			await settle();
			return state.stats;
		},
		attributeNames() {
			return attributeNames(pointcloud);
		},
		rangeOf(name) {
			return rangeOf(pointcloud, name);
		},
		membersInRange(name, min, max) {
			return membersInRange(pointcloud, name, min, max);
		},
		activeAttributeName() {
			return pointcloud.material.activeAttributeName;
		},
		hqCapabilities() {
			const renderer = viewer.hqRenderer;
			return {
				shape: renderer?.supportsPointShape?.(0) ?? null,
				circle: renderer?.supportsPointShape?.(1) ?? null,
				opacity: renderer?.supportsOpacity?.(0.5) ?? null,
				fullOpacity: renderer?.supportsOpacity?.(1) ?? null,
			};
		},
	};

	state.ready = true;
}

main().catch((error) => {
	state.errors.push(String(error?.stack || error?.message || error));
	state.ready = true;
});
