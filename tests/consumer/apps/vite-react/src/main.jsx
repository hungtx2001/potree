import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { PotreeViewer } from '@hungtx2001/potree/react';
import { loadProject } from '@hungtx2001/potree';
import { runtime } from '@hungtx2001/potree/core';
import '@hungtx2001/potree/css';

runtime.setResourcePath('/potree-resources');

const CLOUD = '/pointclouds/lion_takanawa/cloud.js';
const CLOUD_LAS = '/pointclouds/lion_takanawa_las/cloud.js';

const errors = [];
window.addEventListener('error', (e) => errors.push(`window.error: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => errors.push(`unhandledrejection: ${String(e.reason?.message || e.reason)}`));

const views = {
	first: { title: 'First view', url: CLOUD, name: 'lion' },
	second: { title: 'Second view', url: CLOUD_LAS, name: 'lion_las' },
	blank: null,
};

function listenerBalance() {
	const probe = window.__listenerProbe;
	const sum = (bucket) => Object.fromEntries(Object.entries(bucket).filter(([, n]) => n !== 0));
	return { window: sum(probe.window), document: sum(probe.document) };
}

function pixelRatio(viewer) {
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

let currentViewer = null;
let route = location.hash.replace(/^#\/?/, '') || 'first';

function View({ definition, onReady }) {
	const [status, setStatus] = useState('loading');
	const holder = useRef(null);
	useEffect(() => {
		holder.current?.setAttribute('data-status', status);
	}, [status]);
	return React.createElement(
		'div',
		{ className: 'route', ref: holder },
		React.createElement(PotreeViewer, {
			pointcloudUrl: definition.url,
			pointcloudName: definition.name,
			pointBudget: 1_000_000,
			onViewerReady: (viewer) => {
				currentViewer = viewer;
				viewer.setBackground('black');
				while (readyWaiters.length) readyWaiters.shift()(viewer);
				onReady(viewer);
			},
			onPointcloudLoaded: () => setStatus('loaded'),
		})
	);
}

function App() {
	const [, force] = useState(0);
	useEffect(() => {
		const onHash = () => {
			route = location.hash.replace(/^#\/?/, '') || 'first';
			force((n) => n + 1);
		};
		window.addEventListener('hashchange', onHash);
		return () => window.removeEventListener('hashchange', onHash);
	}, []);
	const definition = views[route];
	return definition
		? React.createElement(View, { key: route, definition, onReady: () => force((n) => n + 1) })
		: React.createElement('div', { className: 'route', id: 'blank-route' });
}

const readyWaiters = [];
function whenViewer() {
	if (currentViewer && !currentViewer._isDestroyed) return Promise.resolve(currentViewer);
	return new Promise((resolve) => readyWaiters.push(resolve));
}

async function waitRendered(viewer, minRatio = 0.005) {
	const start = performance.now();
	while (performance.now() - start < 30_000) {
		if (viewer.scene.pointclouds.length && runtime.numNodesLoading === 0) {
			viewer.render();
			if (pixelRatio(viewer) >= minRatio) break;
		}
		await new Promise((r) => setTimeout(r, 100));
	}
}

const api = {
	errors,
	get route() { return route; },
	setRoute(next) { location.hash = `#/${next}`; },
	async viewer() { return await whenViewer(); },
	async stats() {
		const viewer = currentViewer;
		if (viewer) await waitRendered(viewer);
		return {
			route,
			clouds: viewer && !viewer._isDestroyed ? viewer.scene.pointclouds.map((c) => c.name) : [],
			canvases: document.querySelectorAll('canvas').length,
			pixels: viewer ? pixelRatio(viewer) : 0,
			listeners: listenerBalance(),
		};
	},
	async resize(width, height) {
		const viewer = await whenViewer();
		const root = document.getElementById('root');
		root.style.width = `${width}px`;
		root.style.height = `${height}px`;
		window.dispatchEvent(new Event('resize'));
		viewer.render();
		const canvas = viewer.renderer.domElement;
		return { width: canvas.width, height: canvas.height };
	},
	async saveLoadRoundtrip() {
		const viewer = await whenViewer();
		const saved = viewer.saveProject();
		viewer.scene.removeAllPointClouds();
		const emptied = viewer.scene.pointclouds.length;
		await loadProject(viewer, saved);
		await waitRendered(viewer);
		return { emptied, restored: viewer.scene.pointclouds.length, urls: saved.pointclouds.map((p) => p.url) };
	},
	async startTool() {
		const viewer = await whenViewer();
		return viewer.measuringTool.startInsertion({ showDistances: true, closed: false, name: 'Distance' }) ? 'started' : 'failed';
	},
	async listenerSnapshot() { return listenerBalance(); },
};

window.__reactConsumer = api;
createRoot(document.getElementById('root')).render(React.createElement(App));
