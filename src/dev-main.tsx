import React, { useCallback, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { PotreeViewer } from './react/index.js';
import * as THREE from 'three';
import { Annotation, PointSizeType } from './core/index.js';
import type { Viewer } from './viewer/viewer.js';
import './styles/theme.css';
import './styles/potree.css';

interface AnnotationDemo {
	position: [number, number, number];
	title: string;
	description?: string;
	cameraPosition?: [number, number, number];
	cameraTarget?: [number, number, number];
}

const ANNOTATION_DEMO: AnnotationDemo[] = [
	{
		position: [590043.63, 231490.79, 740.78],
		title: 'About Annotations',
		cameraPosition: [590105.53, 231541.63, 782.05],
		cameraTarget: [590043.63, 231488.79, 740.78],
		description: 'Click on the annotation label to move to a predefined view.',
	},
	{
		position: [589621, 231437, 784],
		title: 'About Annotations 2',
		cameraPosition: [589585.81, 231463.63, 804.0],
		cameraTarget: [589625.86, 231439, 775.38],
		description: 'Suitable annotation positions and views can be obtained by inspecting camera position.',
	},
	{ position: [590012.986, 231273.294, 787.162], title: 'Elevation / RGB Actions' },
	{ position: [589577.396, 231267.514, 807.655], title: 'Gradient Color Selection' },
	{
		position: [589850.15, 231300.1, 770.94],
		title: 'Trees',
		description: 'Point cloud of a small section in Sorvilier, Switzerland. Courtesy of sigeom.sa',
	},
];

export const DevApp: React.FC = () => {
	const viewerRef = useRef<Viewer | null>(null);

	const handleViewerReady = useCallback((viewer: Viewer) => {
		viewerRef.current = viewer;
		viewer.setEDLEnabled(true);
		viewer.setFOV(60);
		viewer.setPointBudget(1_000_000);
	}, []);

	const handlePointcloudLoaded = useCallback((pointcloud: { material?: Record<string, unknown> }) => {
		const viewer = viewerRef.current;
		if (pointcloud?.material) {
			pointcloud.material.size = 2;
			pointcloud.material.pointSizeType = PointSizeType.ADAPTIVE;
			pointcloud.material.opacity = 1.0;
		}
		if (!viewer) return;

		viewer.scene.view.position.set(590030, 231767, 1007);
		viewer.scene.view.lookAt(new THREE.Vector3(589844, 231376, 710));

		for (const child of viewer.scene.annotations.children.slice()) viewer.scene.annotations.remove(child);
		for (const config of ANNOTATION_DEMO) {
			viewer.scene.annotations.add(
				new Annotation({
					position: new THREE.Vector3().fromArray(config.position),
					title: config.title,
					description: config.description,
					...(config.cameraPosition && config.cameraTarget
						? {
								cameraPosition: new THREE.Vector3().fromArray(config.cameraPosition),
								cameraTarget: new THREE.Vector3().fromArray(config.cameraTarget),
							}
						: {}),
				})
			);
		}
	}, []);

	return (
		<div
			style={{
				width: '100vw',
				height: '100vh',
				position: 'relative',
				overflow: 'hidden',
				background: '#090d16',
			}}
		>
			<PotreeViewer
				pointcloudUrl="/pointclouds/vol_total/cloud.js"
				pointcloudName="sigeom.sa"
				onViewerReady={handleViewerReady}
				onPointcloudLoaded={handlePointcloudLoaded}
			/>
		</div>
	);
};

interface ErrorBoundaryProps {
	children: React.ReactNode;
}

interface ErrorBoundaryState {
	hasError: boolean;
	error: Error | null;
}

class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
	constructor(props: ErrorBoundaryProps) {
		super(props);
		this.state = { hasError: false, error: null };
	}

	static getDerivedStateFromError(error: Error): ErrorBoundaryState {
		return { hasError: true, error };
	}

	componentDidCatch(error: Error, info: React.ErrorInfo) {
		console.error('Potree Studio Caught Error:', error, info);
	}

	render() {
		if (this.state.hasError) {
			return (
				<div style={{ padding: '32px', color: '#ef4444', background: '#090d16', height: '100vh', fontFamily: 'Inter, sans-serif' }}>
					<h2 style={{ color: '#f8fafc', marginBottom: '8px' }}>Đã xảy ra sự cố trong giao diện Studio</h2>
					<p style={{ color: '#94a3b8', fontSize: '13px', marginBottom: '16px' }}>Hệ thống đã cách ly lỗi để bảo vệ trạng thái ứng dụng:</p>
					<pre style={{ color: '#fca5a5', background: '#1e293b', padding: '16px', borderRadius: '8px', fontSize: '12px', overflow: 'auto' }}>
						{String(this.state.error?.stack || this.state.error)}
					</pre>
					<button
						type="button"
						onClick={() => window.location.reload()}
						style={{ marginTop: '16px', padding: '8px 18px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: 600 }}
					>
						Tải lại trang
					</button>
				</div>
			);
		}
		return this.props.children;
	}
}

const rootEl = document.getElementById('root');
if (rootEl) {
	const globalRootKey = '__POTREE_DEV_ROOT__';
	let root = (window as any)[globalRootKey];
	if (!root) {
		root = createRoot(rootEl);
		(window as any)[globalRootKey] = root;
	}
	root.render(
		<ErrorBoundary>
			<DevApp />
		</ErrorBoundary>
	);
}
