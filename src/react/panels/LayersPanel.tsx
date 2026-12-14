import React, { useEffect, useMemo, useState } from 'react';
import type { Viewer } from '../../viewer/viewer.js';
import type { SceneTreeNode } from '../types.js';
import { SceneTree } from '../SceneTree.js';
import { PointCloudPropertyPanel } from '../PointCloudPropertyPanel.js';
import { SelectedObjectInspector } from '../SelectedObjectInspector.js';
import { ClassificationFilterPanel } from '../ClassificationFilterPanel.js';
import { Exporters } from '../../core/tools/Exporters.js';
import { Profile } from '../../core/tools/Profile.js';
import { IconBox, IconCloud, IconClose, IconDownload, IconFit, IconFolder, IconRuler, IconTag } from '../icons.js';
import proj4 from 'proj4';

export type LayersTab = 'scene' | 'pointcloud' | 'classes';

export interface LayersPanelProps {
	viewer?: Viewer | null;
	tab?: LayersTab;
	onTabChange?: (tab: LayersTab) => void;
	onClose?: () => void;
	className?: string;
	style?: React.CSSProperties;
}

const TABS: Array<{ id: LayersTab; label: string }> = [
	{ id: 'scene', label: 'Scene' },
	{ id: 'pointcloud', label: 'Point Cloud' },
	{ id: 'classes', label: 'Classes' },
];

const SCENE_EVENTS = [
	'pointcloud_added',
	'pointcloud_removed',
	'measurement_added',
	'measurement_removed',
	'volume_added',
	'volume_removed',
	'profile_added',
	'profile_removed',
];

interface SceneGroupData {
	__group: true;
	items: unknown[];
}

function isSceneGroupData(data: unknown): data is SceneGroupData {
	return Boolean(data && typeof data === 'object' && '__group' in data);
}

function useSceneVersion(viewer: Viewer | null | undefined): [number, () => void] {
	const [version, setVersion] = useState(0);
	const [scene, setScene] = useState(viewer?.scene);
	useEffect(() => {
		if (!viewer) return;
		const onSceneChanged = (event: { scene?: typeof scene }) => {
			if (event.scene) setScene(event.scene);
		};
		viewer.addEventListener('scene_changed', onSceneChanged);
		setScene(viewer.scene);
		return () => viewer.removeEventListener('scene_changed', onSceneChanged);
	}, [viewer]);
	useEffect(() => {
		if (!scene) return;
		const bump = () => setVersion((value) => value + 1);
		for (const event of SCENE_EVENTS) scene.addEventListener(event, bump);
		scene.annotations?.addEventListener?.('annotation_added', bump);
		scene.annotations?.addEventListener?.('annotation_removed', bump);
		return () => {
			for (const event of SCENE_EVENTS) scene.removeEventListener(event, bump);
			scene.annotations?.removeEventListener?.('annotation_added', bump);
			scene.annotations?.removeEventListener?.('annotation_removed', bump);
		};
	}, [scene]);
	return [version, () => setVersion((value) => value + 1)];
}

export const LayersPanel: React.FC<LayersPanelProps> = ({
	viewer,
	tab: controlledTab,
	onTabChange,
	onClose,
	className = '',
	style,
}) => {
	const [localTab, setLocalTab] = useState<LayersTab>('scene');
	const [selectedObject, setSelectedObject] = useState<unknown>(null);
	const [exportStatus, setExportStatus] = useState<string | null>(null);
	const tab = controlledTab ?? localTab;

	const [sceneVersion, bumpScene] = useSceneVersion(viewer);

	const pointclouds = viewer?.scene?.pointclouds ?? [];
	const measurements = viewer?.scene?.measurements ?? [];
	const profiles = viewer?.scene?.profiles ?? [];
	const volumes = viewer?.scene?.volumes ?? [];
	const annotations = viewer?.scene?.annotations?.children ?? [];

	const setTab = (next: LayersTab) => {
		setLocalTab(next);
		onTabChange?.(next);
	};

	const nodes = useMemo<SceneTreeNode[]>(() => {
		const pointcloudNodes: SceneTreeNode[] = pointclouds.map((pointcloud, index) => ({
			id: `pc:${pointcloud.uuid ?? index}`,
			text: pointcloud.name || `Point Cloud ${index + 1}`,
			icon: <IconCloud size={16} />,
			visible: pointcloud.visible !== false,
			data: pointcloud,
		}));
		const measurementNodes: SceneTreeNode[] = measurements.map((measurement, index) => ({
			id: `measure:${measurement.uuid ?? index}`,
			text: measurement.name || `Measurement ${index + 1}`,
			icon: <IconRuler size={16} />,
			visible: measurement.visible !== false,
			data: measurement,
		}));
		const volumeNodes: SceneTreeNode[] = volumes.map((volume, index) => ({
			id: `volume:${volume.uuid ?? index}`,
			text: volume.name || `Volume ${index + 1}`,
			icon: <IconBox size={16} />,
			visible: volume.visible !== false,
			data: volume,
		}));
		const profileNodes: SceneTreeNode[] = profiles.map((profile, index) => ({
			id: `profile:${profile.uuid ?? index}`,
			text: profile.name || `Profile ${index + 1}`,
			icon: <IconRuler size={16} />,
			visible: profile.visible !== false,
			data: profile,
		}));
		const annotationNodes: SceneTreeNode[] = annotations.map((annotation, index) => ({
			id: `annotation:${annotation.uuid ?? index}`,
			text: annotation.title || `Annotation ${index + 1}`,
			icon: <IconTag size={16} />,
			visible: annotation.visible !== false,
			data: annotation,
		}));

		const group = (id: string, text: string, children: SceneTreeNode[]): SceneTreeNode => ({
			id,
			text,
			icon: <IconFolder size={16} />,
			visible: children.some((child) => child.visible !== false),
			children,
			data: { __group: true, items: children.map((child) => child.data) },
		});

		return [
			group('group:pointclouds', 'Point Clouds', pointcloudNodes),
			group('group:measurements', 'Measurements', measurementNodes),
			group('group:volumes', 'Volumes', volumeNodes),
			group('group:profiles', 'Profiles', profileNodes),
			group('group:annotations', 'Annotations', annotationNodes),
		];
		// sceneVersion makes the memo recompute after scene events.
	}, [pointclouds, measurements, profiles, volumes, annotations, sceneVersion]);

	const handleToggleVisibility = (node: SceneTreeNode, visible: boolean) => {
		const data = node.data;
		const targets = isSceneGroupData(data) ? data.items : [data];
		for (const target of targets) {
			if (target && typeof target === 'object') Object.assign(target, { visible });
		}
		bumpScene();
	};

	const handleExport = (type: 'geojson' | 'dxf') => {
		if (!viewer?.scene) return;
		const items = [...measurements, ...profiles, ...volumes];
		if (items.length === 0) {
			setExportStatus('Nothing to export yet.');
			return;
		}
		try {
			if (type === 'geojson') {
				const crs = viewer.getProjection?.();
				if (!crs || typeof crs !== 'string') {
					throw new Error('A point cloud CRS is required to export GeoJSON.');
				}
				const exportItems = items as unknown as Parameters<typeof Exporters.toGeoJSON>[0];
				const json = Exporters.toGeoJSON(exportItems, {
					transform: Exporters.createGeoJSONTransform(proj4, { from: crs }),
					sourceCrs: crs,
				});
				Exporters.downloadFile('potree_scene.geojson', json, 'application/json');
				setExportStatus('Exported potree_scene.geojson');
			} else {
				// Measure/Profile/Volume instances have the structural shape Exporters accepts.
				const exportItems = items as unknown as Parameters<typeof Exporters.toDXF>[0];
				const dxf = Exporters.toDXF(exportItems);
				Exporters.downloadFile('potree_scene.dxf', dxf, 'application/dxf');
				setExportStatus('Exported potree_scene.dxf');
			}
		} catch (error) {
			setExportStatus(`Export failed: ${String((error as Error)?.message ?? error)}`);
		}
	};

	const selectedPointCloud =
		pointclouds.find((pointcloud) => pointcloud === selectedObject) ?? pointclouds[0] ?? null;

	const isPointCloudSelection = selectedPointCloud !== null && selectedObject === selectedPointCloud;

	return (
		<aside
			className={`potree-drawer potree-glass ${className}`}
			style={style}
			role="dialog"
			aria-label="Layers and scene"
		>
			<header className="potree-drawer-header">
				<span className="potree-drawer-title">Scene</span>
				<div className="potree-drawer-header-actions">
					<button type="button" className="potree-drawer-icon-btn" title="Export GeoJSON" aria-label="Export GeoJSON" onClick={() => handleExport('geojson')}>
						<IconDownload size={16} />
					</button>
					<button type="button" className="potree-drawer-icon-btn" title="Export DXF" aria-label="Export DXF" onClick={() => handleExport('dxf')}>
						DXF
					</button>
					{onClose && (
						<button type="button" className="potree-drawer-icon-btn" title="Close panel" aria-label="Close panel" onClick={onClose}>
							<IconClose size={16} />
						</button>
					)}
				</div>
			</header>

			<nav className="potree-drawer-tabs" role="tablist" aria-label="Scene panel tabs">
				{TABS.map((entry) => (
					<button
						key={entry.id}
						type="button"
						role="tab"
						aria-selected={tab === entry.id}
						className={`potree-drawer-tab ${tab === entry.id ? 'active' : ''}`}
						onClick={() => setTab(entry.id)}
					>
						{entry.label}
					</button>
				))}
			</nav>

			<div className="potree-drawer-body">
				{tab === 'scene' && (
					<>
						<SceneTree
							nodes={nodes}
							selectedId={
								selectedObject
									? nodes.flatMap((node) => node.children ?? []).find((node) => node.data === selectedObject)?.id ?? null
									: null
							}
							onSelect={(node) => {
								if (isSceneGroupData(node.data)) return;
								setSelectedObject(node.data);
								// Selecting a profile opens the floating window bound to that profile.
								if (node.data instanceof Profile) {
									viewer?.store?.setState({ profileOpen: true, profileTarget: node.data });
								}
							}}
							onToggleVisibility={handleToggleVisibility}
						/>
						{exportStatus && <div className="potree-drawer-status">{exportStatus}</div>}
					</>
				)}

				{tab === 'pointcloud' && (
					<div className="potree-drawer-section">
						{isPointCloudSelection && selectedPointCloud && (
							<button
								type="button"
								className="potree-drawer-action"
								onClick={() => viewer?.zoomTo?.(selectedPointCloud, 1, 500)}
							>
								<IconFit size={14} /> Zoom to point cloud
							</button>
						)}
						<PointCloudPropertyPanel pointcloud={selectedPointCloud} viewer={viewer} />
					</div>
				)}

				{tab === 'classes' && <ClassificationFilterPanel viewer={viewer} />}
			</div>

			{tab === 'scene' && selectedObject !== null && (
				<div className="potree-drawer-properties">
					<div className="potree-drawer-properties-title">
						{isPointCloudSelection ? 'Point cloud properties' : 'Selected object'}
					</div>
					{isPointCloudSelection ? (
						<PointCloudPropertyPanel pointcloud={selectedPointCloud} viewer={viewer} />
					) : (
						<SelectedObjectInspector
							object={selectedObject}
							viewer={viewer}
							onDeselect={() => setSelectedObject(null)}
						/>
					)}
				</div>
			)}
		</aside>
	);
};
