/**
 * Resource-delivery probe. Loads the built package (dist) from an explicit URL
 * so import.meta.url matches the deployed layout, then touches every runtime
 * asset used by supported features. Network failures are collected by the spec.
 */
const params = new URLSearchParams(location.search);
const pkgUrl = params.get('pkg') || '/dist/potree.js';
const reactUrl = params.get('react');
const resourcePath = params.get('resource');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Simulate a host app whose <base> is the deployment root, so a relative
// resource base (`./resources`) resolves against the subpath, not this page.
if (params.get('rootBase')) {
	const base = document.createElement('base');
	base.href = '/';
	document.head.prepend(base);
}

const state = {
	done: false,
	error: null,
	resourcePath: null,
	reactMounted: false,
};
window.__assets = state;

try {
	const potree = await import(/* @vite-ignore */ pkgUrl);
	const { Viewer, Annotation, Message, PointCloudMaterial, runtime, resolveResourceUrl } = potree;
	if (!Viewer || !runtime) throw new Error(`package entry ${pkgUrl} missing exports`);

	if (resourcePath) runtime.setResourcePath(resourcePath);
	state.resourcePath = runtime.resourcePath;

	const viewer = new Viewer(document.getElementById('view'), { useDefaultRenderLoop: false });
	window.__viewer = viewer;
	viewer.setBackground('skybox');
	new Annotation({ title: 'asset probe', description: 'probe', position: [0, 0, 0] });
	new Message('asset probe');
	PointCloudMaterial.generateMatcapTexture('basic_1.jpg');
	viewer.vrControls?.createInfo?.();

	// Every registered decoder worker must resolve its emitted chunk from dist.
	for (const name of [
		'DecoderWorker',
		'DecoderWorker_brotli',
		'BinaryDecoderWorker',
		'EptBinaryDecoderWorker',
		'EptLaszipDecoderWorker',
		'EptZstandardDecoderWorker',
		'LASDecoderWorker',
		'LASLAZWorker',
		'DEMWorker',
	]) {
		try {
			runtime.workerPool.getWorker(name);
		} catch (error) {
			throw new Error(`worker ${name}: ${String(error?.message || error)}`);
		}
	}

	// Oriented images use this placeholder while a full-resolution image loads.
	// The menu/map icons belong to the legacy loadGUI bootstrap, whose VRButton
	// registration is a separate known limitation; fetch them via the same
	// resolver so their shipped paths are still exercised.
	await Promise.all([
		fetch(resolveResourceUrl('images/loading.jpg')),
		fetch(resolveResourceUrl('icons/menu_button.svg')),
		fetch(resolveResourceUrl('icons/map_icon.png')),
		// Stylesheet artifact from the package's ./css export.
		...(pkgUrl.endsWith('potree.js')
			? [fetch(pkgUrl.replace(/potree\.js$/, 'potree.css'))]
			: []),
	]);

	if (reactUrl) {
		const React = await import('react');
		const { createRoot } = await import('react-dom/client');
		const { PotreeViewer } = await import(/* @vite-ignore */ reactUrl);
		const target = document.getElementById('react-view');
		target.style.display = 'block';
		let reactViewer = null;
		const root = createRoot(target);
		root.render(
			React.createElement(PotreeViewer, {
				pointcloudUrl: undefined,
				onViewerReady: (instance) => {
					reactViewer = instance;
					instance.setBackground('skybox');
				},
			})
		);
		// Give React's effect and the texture loads time to run.
		for (let i = 0; i < 30 && !reactViewer; i++) await wait(100);
		if (!reactViewer) throw new Error('React PotreeViewer did not mount');
		state.reactMounted = true;
	}

	// TextureLoader requests are fire-and-forget; wait for them to settle.
	await wait(2000);
	runtime.workerPool.terminateAll();
	state.done = true;
} catch (error) {
	state.error = String(error?.stack || error);
	state.done = true;
}
