import React, { useEffect, useRef } from 'react';
import type { PotreeViewerProps } from './types.js';
import { usePotree, usePotreeStore } from './usePotree.js';
import { FloatingToolbar, cancelInsertions } from './FloatingToolbar.js';
import { LayersPanel, type LayersTab } from './panels/LayersPanel.js';
import { SettingsPanel } from './panels/SettingsPanel.js';
import { ProfileViewer } from './ProfileViewer.js';

/**
 * Drop-in React viewer. The container div carries `potree_container` so the
 * packaged stylesheet (scoped under that class) applies; the Viewer adds the
 * same class idempotently for non-React consumers.
 *
 * The canvas always fills the container. Toolbar and drawers float above it and
 * never resize the render area.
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
	const initialisedViewer = useRef<unknown>(null);

	const { viewer, isReady } = usePotree(containerRef, {
		pointcloudUrl,
		pointcloudName,
		onViewerReady,
		onPointcloudLoaded,
	});

	const store = viewer?.store ?? null;
	const activePanel = usePotreeStore(store, (state) => state.activePanel) as 'layers' | 'settings' | null | undefined;
	const layersTab = usePotreeStore(store, (state) => state.layersTab) as LayersTab | undefined;
	const profileOpen = usePotreeStore(store, (state) => Boolean(state.profileOpen));
	const profileTarget = usePotreeStore(store, (state) => state.profileTarget);

	// `showSidebar` is a compatibility prop: it only chooses the initial drawer.
	useEffect(() => {
		if (!viewer?.store) return;
		if (initialisedViewer.current === viewer) return;
		initialisedViewer.current = viewer;
		if (showSidebar) {
			viewer.store.setState({ activePanel: 'layers', layersTab: 'scene' });
		}
	}, [viewer, showSidebar]);

	useEffect(() => {
		if (!viewer) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			const state = viewer.store.getState();
			if (state.profileOpen) {
				event.preventDefault();
				viewer.store.setState({ profileOpen: false, profileTarget: null });
			} else if (state.activePanel) {
				event.preventDefault();
				viewer.store.setState({ activePanel: null });
			}
			// Escape always cancels the active insertion, even when it also closed
			// the top panel or profile window.
			cancelInsertions(viewer);
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [viewer]);

	const closePanel = () => viewer?.store?.setState({ activePanel: null });
	const closeProfile = () => {
		if (!viewer) return;
		viewer.store.setState({ profileOpen: false, profileTarget: null });
		cancelInsertions(viewer);
	};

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
			{/* Full-bleed WebGL canvas; UI overlays never change its size. */}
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

			{toolbar && isReady && viewer && <FloatingToolbar viewer={viewer} />}

			{viewer && (activePanel === 'layers' || activePanel === 'settings') && (
				<div className="potree-scrim" aria-hidden="true" onClick={closePanel} />
			)}

			{viewer && activePanel === 'layers' && (
				<LayersPanel
					viewer={viewer}
					tab={layersTab ?? 'scene'}
					onTabChange={(tab) => viewer.store.setState({ layersTab: tab })}
					onClose={closePanel}
				/>
			)}

			{viewer && activePanel === 'settings' && <SettingsPanel viewer={viewer} onClose={closePanel} />}

			{viewer && profileOpen && (
				<ProfileViewer
					viewer={viewer}
					isOpen
					profile={profileTarget}
					onClose={closeProfile}
				/>
			)}
		</div>
	);
};
