import { Viewer, loadPointCloud } from '@hungtx2001/potree';
import { LASFile } from '@hungtx2001/potree/core';
import '@hungtx2001/potree/css';

const results = {
	done: false,
	datasets: [],
	lifecycle: null,
	lazDirect: null,
	consoleErrors: [],
	failedRequests: [],
};

window.__potreeTest = results;

const originalError = console.error;
console.error = (...args) => {
	results.consoleErrors.push(args.map(String).join(' '));
	originalError.apply(console, args);
};
window.addEventListener('error', (event) => {
	results.consoleErrors.push(`window.error: ${event.message}`);
});
window.addEventListener('unhandledrejection', (event) => {
	results.consoleErrors.push(`unhandledrejection: ${String(event.reason?.message || event.reason)}`);
});

const datasets = [
	{ name: '@hungtx2001/potree', url: '/potree-lion/metadata.json' },
	{ name: 'potree1', url: '/pointclouds/lion_takanawa/cloud.js' },
	{ name: 'potree1-las', url: '/pointclouds/lion_takanawa_las/cloud.js' },
	{ name: 'potree1-laz', url: '/pointclouds/lion_takanawa_laz/cloud.js' },
	{ name: 'copc', url: '/pointclouds/lion_takanawa.copc.laz' },
	{ name: 'ept-bin', url: '/pointclouds/lion_takanawa_ept_bin/ept.json' },
	{ name: 'ept-laz', url: '/pointclouds/lion_takanawa_ept_laz/ept.json' },
	{ name: 'ept-zst', url: '/pointclouds/lion_takanawa_ept_zst/ept.json' },
];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Capture the WebGL canvas at 320px wide for a pixel-level visual assertion.
 * Potree draws points with raw GL calls, so three's renderer.info is useless;
 * comparing frames against a no-point-cloud baseline is the reliable signal.
 */
function captureFrame(viewer) {
	try {
		const source = viewer.renderer?.domElement;
		if (!source || !source.width || !source.height) return null;
		const width = 320;
		const height = Math.max(1, Math.round((source.height / source.width) * width));
		const target = document.createElement('canvas');
		target.width = width;
		target.height = height;
		const ctx = target.getContext('2d');
		if (!ctx) return null;
		ctx.drawImage(source, 0, 0, width, height);
		return ctx.getImageData(0, 0, width, height).data;
	} catch {
		return null;
	}
}

function changedPixels(viewer, baseline) {
	const frame = captureFrame(viewer);
	if (!frame || !baseline || frame.length !== baseline.length) return 0;
	let changed = 0;
	for (let i = 0; i < frame.length; i += 4) {
		if (
			Math.abs(frame[i] - baseline[i]) > 12 ||
			Math.abs(frame[i + 1] - baseline[i + 1]) > 12 ||
			Math.abs(frame[i + 2] - baseline[i + 2]) > 12
		) {
			changed++;
		}
	}
	return changed;
}

async function waitForPoints(viewer, pointcloud, timeoutMs = 20_000) {
	const start = performance.now();
	let lastLoaded = 0;
	let lastChanged = 0;
	while (performance.now() - start < timeoutMs) {
		const loaded = (pointcloud.visibleNodes || []).reduce((sum, node) => {
			const geometryNode = node.geometryNode || node;
			return sum + (geometryNode.loaded ? geometryNode.numPoints || 0 : 0);
		}, 0);
		const changed = changedPixels(viewer, results.baselineFrame);
		lastLoaded = Math.max(lastLoaded, loaded);
		lastChanged = Math.max(lastChanged, changed);
		if (loaded > 0 && changed > 200) {
			return { loaded, changed };
		}
		await wait(250);
	}
	return { loaded: lastLoaded, changed: lastChanged, timedOut: true };
}

async function runDataset(viewer, dataset) {
	const entry = { name: dataset.name, url: dataset.url, ok: false };
	try {
		viewer.scene.removeAllPointClouds();
		const started = performance.now();
		const { pointcloud } = await loadPointCloud(dataset.url, dataset.name);
		viewer.scene.addPointCloud(pointcloud);
		viewer.fitToScreen();
		const stats = await waitForPoints(viewer, pointcloud);
		if (dataset.name === '@hungtx2001/potree') {
			// Prove hierarchy parsing + non-root LOD streaming, not just the root node.
			const deadline = performance.now() + 20_000;
			while (performance.now() < deadline) {
				const loadedLevels = (pointcloud.visibleNodes || [])
					.map((n) => n.geometryNode || n)
					.filter((g) => g.loaded)
					.map((g) => g.level);
				if (loadedLevels.some((level) => level > 0)) break;
				await wait(250);
			}
			const loadedLevels = (pointcloud.visibleNodes || [])
				.map((n) => n.geometryNode || n)
				.filter((g) => g.loaded)
				.map((g) => g.level);
			entry.loadedLevels = loadedLevels;
			entry.maxLoadedLevel = loadedLevels.length ? Math.max(...loadedLevels) : -1;
			entry.nonRootLoaded = loadedLevels.some((level) => level > 0);
		}
		entry.loadMs = Math.round(performance.now() - started);
		entry.loadedPoints = stats.loaded;
		entry.changedPixels = stats.changed;
		entry.visibleNodes = pointcloud.visibleNodes?.length || 0;
		entry.timedOut = !!stats.timedOut;
		entry.ok = stats.loaded > 0 && stats.changed > 200;
		entry._pointcloud = pointcloud;
	} catch (error) {
		entry.error = String(error?.stack || error?.message || error);
	}
	if (entry.ok && !results.firstPointcloud) results.firstPointcloud = entry._pointcloud;
	delete entry._pointcloud;
	results.datasets.push(entry);
	return entry;
}

async function runLazDirect() {
	try {
		const response = await fetch('/pointclouds/lion_takanawa_laz/data/r012.laz');
		const buffer = await response.arrayBuffer();
		const file = new LASFile(buffer);
		await file.open();
		const header = await file.getHeader();
		const data = await file.readData(100);
		const decoder = new (await import('@hungtx2001/potree/core')).LASDecoder(
			data.buffer,
			header.pointsFormatId,
			header.pointsStructSize,
			data.count,
			header.scale,
			header.offset,
			header.mins,
			header.maxs
		);
		const point = decoder.getPoint(0);
		await file.close();
		results.lazDirect = {
			ok: data.count > 0 && Number.isFinite(point.position[0]),
			count: data.count,
			pointCount: header.pointsCount,
			firstPoint: point.position,
		};
	} catch (error) {
		results.lazDirect = { ok: false, error: String(error?.stack || error?.message || error) };
	}
}

async function runLifecycle() {
	const container = document.getElementById('view');
	const before = document.querySelectorAll('canvas').length;
	const errors = [];
	for (let i = 0; i < 100; i++) {
		try {
			const viewer = new Viewer(container);
			viewer.setPointBudget(100_000);
			await wait(20);
			viewer.destroy();
		} catch (error) {
			errors.push(String(error?.stack || error?.message || error));
		}
	}
	await wait(100);
	results.lifecycle = {
		ok: errors.length === 0 && document.querySelectorAll('canvas').length === before,
		canvasesBefore: before,
		canvasesAfter: document.querySelectorAll('canvas').length,
		errors,
	};
}

async function main() {
	const container = document.getElementById('view');
	const viewer = new Viewer(container);
	viewer.setPointBudget(1_000_000);
	viewer.setEDLEnabled(false);
	viewer.setFOV(60);
	await wait(400);
	results.baselineFrame = captureFrame(viewer);

	for (const dataset of datasets) {
		await runDataset(viewer, dataset);
	}

	// Classification: a classified LAS fixture must cull when class visibility is
	// hidden and recover when restored; an unclassified cloud must survive (R11).
	{
		const settle = async (pointcloud) => {
			let previousLoaded = -1;
			for (let i = 0; i < 12; i++) {
				const loaded = (pointcloud.visibleNodes || []).reduce((sum, n) => {
					const g = n.geometryNode || n;
					return sum + (g.loaded ? g.numPoints || 0 : 0);
				}, 0);
				if (loaded === previousLoaded) break;
				previousLoaded = loaded;
				await wait(400);
			}
			await wait(600);
		};
		const setAllClassifications = (visible) => {
			for (const key of Object.keys(viewer.classifications)) {
				viewer.setClassificationVisibility(key, visible);
			}
		};
		const loadSettled = async (url, name) => {
			viewer.scene.removeAllPointClouds();
			const { pointcloud } = await loadPointCloud(url, name);
			viewer.scene.addPointCloud(pointcloud);
			viewer.fitToScreen();
			await waitForPoints(viewer, pointcloud);
			await settle(pointcloud);
			return pointcloud;
		};

		const classified = await loadSettled('/pointclouds/lion_takanawa_las/cloud.js', 'class-las');
		const classifiedAttributes = (classified.pcoGeometry?.pointAttributes?.attributes || []).map((a) => a.name);
		const classifiedVisible = changedPixels(viewer, results.baselineFrame);
		setAllClassifications(false);
		await wait(1200);
		const classifiedHidden = changedPixels(viewer, results.baselineFrame);
		setAllClassifications(true);
		await wait(1200);
		const classifiedRestored = changedPixels(viewer, results.baselineFrame);

		const unclassified = await loadSettled('/pointclouds/lion_takanawa/cloud.js', 'class-unclassified');
		const unclassifiedAttributes = (unclassified.pcoGeometry?.pointAttributes?.attributes || []).map((a) => a.name);
		const unclassifiedVisible = changedPixels(viewer, results.baselineFrame);
		setAllClassifications(false);
		await wait(1200);
		const unclassifiedHidden = changedPixels(viewer, results.baselineFrame);
		setAllClassifications(true);

		results.classificationFilter = {
			ok:
				classifiedAttributes.includes('classification') &&
				!unclassifiedAttributes.includes('classification') &&
				classifiedVisible > 200 &&
				classifiedHidden < classifiedVisible * 0.2 &&
				classifiedRestored > 200 &&
				unclassifiedVisible > 200 &&
				unclassifiedHidden > 200,
			classifiedVisible,
			classifiedHidden,
			classifiedRestored,
			unclassifiedVisible,
			unclassifiedHidden,
			classifiedAttributes,
			unclassifiedAttributes,
		};
	}

	// Removing every cloud must clear the frame and the visibility cache.
	viewer.scene.removeAllPointClouds();
	await wait(750);
	results.afterRemoveChangedPixels = changedPixels(viewer, results.baselineFrame);
	delete results.baselineFrame;

	await runLazDirect();
	viewer.destroy();
	await runLifecycle();

	results.done = true;
}

main().catch((error) => {
	results.fatal = String(error?.stack || error?.message || error);
	results.done = true;
});
