import React, { useRef, useState } from 'react';
import type { PotreeViewerProps } from './types.js';
import { usePotree } from './usePotree.js';
import { FloatingToolbar } from './FloatingToolbar.js';
import { PotreeSidebar } from './PotreeSidebar.js';

/**
 * Drop-in React viewer. The container div carries `potree_container` so the
 * packaged stylesheet (scoped under that class) applies; the Viewer adds the
 * same class idempotently for non-React consumers.
 */
export const PotreeViewer: React.FC<PotreeViewerProps> = ({
	pointcloudUrl,
	pointcloudName,
	className = '',
	style = {},
	toolbar = true,
	showSidebar = false,
	onViewerReady,
	onPointcloudLoaded,
}) => {
	const containerRef = useRef<HTMLDivElement>(null);
	const [sidebarOpen, setSidebarOpen] = useState(true);

	const { viewer, isReady } = usePotree(containerRef, {
		pointcloudUrl,
		pointcloudName,
		onViewerReady,
		onPointcloudLoaded,
	});

	return (
		<div
			className={`potree_container potree-viewer ${className}`}
			style={{
				position: 'relative',
				width: '100%',
				height: '100%',
				overflow: 'hidden',
				...style,
			}}
		>
			{/* 3D WebGL Canvas Container */}
			<div
				ref={containerRef}
				className="potree-canvas-container"
				style={{
					position: 'absolute',
					inset: 0,
					width: '100%',
					height: '100%',
				}}
			/>

			{showSidebar && viewer && (
				<PotreeSidebar
					viewer={viewer}
					isOpen={sidebarOpen}
					onToggle={() => setSidebarOpen((open) => !open)}
					onClose={() => setSidebarOpen(false)}
				/>
			)}

			{toolbar && isReady && viewer && (
				<FloatingToolbar viewer={viewer} />
			)}
		</div>
	);
};
