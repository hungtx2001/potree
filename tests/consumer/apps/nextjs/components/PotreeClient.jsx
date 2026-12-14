'use client';

import React, { useEffect, useRef } from 'react';
import { PotreeViewer } from '@hungtx2001/potree/react';
import { loadProject } from '@hungtx2001/potree';
import { runtime } from '@hungtx2001/potree/core';
import '@hungtx2001/potree/css';

runtime.setResourcePath('/potree-resources');

const CLOUD = '/pointclouds/lion_takanawa/cloud.js';

const errors = [];
if (typeof window !== 'undefined') {
	window.addEventListener('error', (e) => errors.push(`window.error: ${e.message}`));
	window.addEventListener('unhandledrejection', (e) => errors.push(`unhandledrejection: ${String(e.reason?.message || e.reason)}`));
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

async function waitRendered(viewer) {
	const start = performance.now();
	while (performance.now() - start < 30_000) {
		if (viewer.scene.pointclouds.length && runtime.numNodesLoading === 0) {
			viewer.render();
			if (pixelRatio(viewer) >= 0.005) break;
		}
		await new Promise((r) => setTimeout(r, 100));
	}
}

export default function PotreeClient() {
	const viewerRef = useRef(null);

	useEffect(() => {
		const api = {
			errors,
			stats: () => {
				const viewer = viewerRef.current;
				return {
					clouds: viewer ? viewer.scene.pointclouds.map((c) => c.name) : [],
					canvases: document.querySelectorAll('canvas').length,
					pixels: viewer ? pixelRatio(viewer) : 0,
				};
			},
			async saveLoad() {
				const viewer = viewerRef.current;
				const saved = viewer.saveProject();
				viewer.scene.removeAllPointClouds();
				const emptied = viewer.scene.pointclouds.length;
				await loadProject(viewer, saved);
				await waitRendered(viewer);
				return { emptied, restored: viewer.scene.pointclouds.length };
			},
			useTool: () => {
				const viewer = viewerRef.current;
				return viewer.measuringTool.startInsertion({ showDistances: true, closed: false, name: 'Distance' }) ? 'started' : 'failed';
			},
		};
		window.__nextConsumer = api;
	}, []);

	return (
		<div id="potree-root" style={{ width: '100vw', height: '100vh', position: 'relative' }}>
			<PotreeViewer
				pointcloudUrl={CLOUD}
				pointcloudName="lion"
				pointBudget={1_000_000}
				onViewerReady={(viewer) => {
					viewerRef.current = viewer;
					viewer.setBackground('black');
					waitRendered(viewer);
				}}
			/>
		</div>
	);
}
