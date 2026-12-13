import React, { useEffect, useMemo, useState } from 'react';
import type { FloatingToolbarProps, ToolbarAction, ToolbarGroup, ToolbarItem } from './types.js';
import { CameraMode, ClipMethod, ClipTask } from '../core/types.js';
import {
	IconBox,
	IconCamera,
	IconEye,
	IconFilter,
	IconFit,
	IconLayers,
	IconRuler,
	IconSettings,
	IconTag,
	IconTool,
} from './icons.js';
import { usePotreeStore } from './usePotree.js';

const VIEWER_EVENTS = [
	'camera_changed',
	'use_edl_changed',
	'classifications_changed',
	'classification_visibility_changed',
	'cliptask_changed',
	'clipmethod_changed',
	'pointcloud_added',
	'pointcloud_removed',
];

function getStore(viewer: any): any {
	return viewer?.store ?? null;
}

/** Open one drawer at a time. The canvas is never resized. */
export function openPanel(viewer: any, panel: 'layers' | 'settings' | null, tab?: string): void {
	const store = getStore(viewer);
	if (!store) return;
	store.setState({
		activePanel: panel,
		...(tab ? { layersTab: tab } : {}),
	});
}

type PendingInsertionType = 'measure' | 'point' | 'profile' | 'annotation' | 'volume';

interface PendingInsertion {
	type: PendingInsertionType;
	object: any;
	scene: any;
	detach: () => void;
}

interface CompletionSource {
	target: any;
	event: 'drop' | 'mouseup' | 'insertion_ended';
	capture?: boolean;
	isComplete?: (event?: Event) => boolean;
	onEnd?: (complete: boolean) => void;
}

const pendingInsertions = new WeakMap<any, PendingInsertion>();

/**
 * Mark the object created by the current insertion. The pending flag clears only on
 * that object's own end event, never on unrelated scene objects or any window mouseup.
 */
function trackPendingInsertion(
	viewer: any,
	type: PendingInsertionType,
	object: any,
	source: CompletionSource
): void {
	if (!viewer || !object || !source?.target?.addEventListener) return;
	pendingInsertions.get(viewer)?.detach();
	let detach = () => {};
	const finish = (event?: Event) => {
		const complete = source.isComplete ? source.isComplete(event) : true;
		detach();
		const pending = pendingInsertions.get(viewer);
		if (pending?.object === object) pendingInsertions.delete(viewer);
		source.onEnd?.(complete);
	};
	const options = source.capture ?? false;
	source.target.addEventListener(source.event, finish, options);
	detach = () => source.target.removeEventListener(source.event, finish, options);
	pendingInsertions.set(viewer, { type, object, scene: viewer.scene, detach });
}

function isMeasureIncomplete(measure: any): boolean {
	const points = measure?.points?.length ?? 0;
	if (points === 0) return true;
	const maxMarkers = Number.isFinite(measure?.maxMarkers) ? measure.maxMarkers : Infinity;
	const required = maxMarkers === 1 ? 1 : maxMarkers !== Infinity ? maxMarkers : (measure?.closed ? 3 : 2);
	return points < required;
}

/**
 * Remove objects left behind by an abandoned insertion. Completed objects are
 * preserved; only the object owned by the active insertion is removed.
 */
export function cleanupInsertions(viewer: any): void {
	// Only the object created by the active insertion may be removed. Pre-existing
	// short measurements/profiles in the scene are never touched by Escape.
	const pending = pendingInsertions.get(viewer);
	if (!pending) return;
	const scene = pending.scene ?? viewer?.scene;
	if (!scene) return;
	pending.detach();
	if (pending.type === 'point') {
		// Point insertion owns a marker from the start but is only final on click.
		scene.removeMeasurement?.(pending.object);
	} else if (pending.type === 'measure') {
		if (isMeasureIncomplete(pending.object)) scene.removeMeasurement?.(pending.object);
	} else if (pending.type === 'profile') {
		if ((pending.object?.points?.length ?? 0) < 2) scene.removeProfile?.(pending.object);
	} else if (pending.type === 'annotation') {
		scene.removeAnnotation?.(pending.object);
	} else if (pending.type === 'volume') {
		scene.removeVolume?.(pending.object);
	}
	pendingInsertions.delete(viewer);
}

export function cancelInsertions(viewer: any): void {
	viewer?.dispatchEvent?.({ type: 'cancel_insertions' });
	cleanupInsertions(viewer);
}

export function setPointCloudAttribute(viewer: any, attribute: string): void {
	for (const pointcloud of viewer?.scene?.pointclouds ?? []) {
		const material = pointcloud?.material;
		if (material) material.activeAttributeName = attribute;
	}
}

const MEASUREMENT_OPTIONS: Record<string, { args: Record<string, unknown>; name: string }> = {
	point: { name: 'Point', args: { showCoordinates: true, closed: true, maxMarkers: 1 } },
	distance: { name: 'Distance', args: { showDistances: true, closed: false } },
	area: { name: 'Area', args: { showDistances: true, showArea: true, closed: true } },
	circle: { name: 'Circle', args: { showCircle: true, closed: false, maxMarkers: 3 } },
	height: { name: 'Height', args: { showHeight: true, closed: false, maxMarkers: 2 } },
	angle: { name: 'Angle', args: { showAngles: true, closed: true, maxMarkers: 3 } },
	azimuth: { name: 'Azimuth', args: { showAzimuth: true, closed: false, maxMarkers: 2 } },
};

/** Start a measurement/clipping tool using the same insertion options as the legacy sidebar. */
export function startTool(viewer: any, type: string): void {
	if (!viewer) return;
	const store = getStore(viewer);
	cancelInsertions(viewer);

	switch (type) {
		case 'volume': {
			const volume = viewer.volumeTool?.startInsertion?.({ name: 'Box Volume' });
			trackPendingInsertion(viewer, 'volume', volume, { target: volume, event: 'drop' });
			break;
		}
		case 'profile': {
			const scene = viewer.scene;
			const profile = viewer.profileTool?.startInsertion?.({ name: 'Height Profile' });
			store?.setState({ profileOpen: true, profileTarget: profile ?? null });
			trackPendingInsertion(viewer, 'profile', profile, {
				target: profile,
				event: 'insertion_ended',
				isComplete: () => (profile?.points?.length ?? 0) >= 2,
				onEnd: (complete) => {
					if (complete) return;
					scene?.removeProfile?.(profile);
					store?.setState({ profileOpen: false, profileTarget: null });
				},
			});
			break;
		}
		case 'clear':
			viewer.scene?.removeAllMeasurements?.();
			store?.setState({ profileOpen: false, profileTarget: null });
			break;
		case 'clip-volume': {
			const volume = viewer.volumeTool?.startInsertion?.({ clip: true, name: 'Clip Volume' });
			trackPendingInsertion(viewer, 'volume', volume, { target: volume, event: 'drop' });
			break;
		}
		case 'clip-polygon':
			viewer.clippingTool?.startInsertion?.({ type: 'polygon' });
			break;
		case 'clip-screen':
			viewer.clippingTool?.startInsertion?.({ type: 'screen' });
			break;
		case 'clip-remove':
			viewer.scene?.removeAllClipVolumes?.();
			break;
		case 'annotation': {
			const annotation = viewer.annotationTool?.startInsertion?.({ title: 'Annotation' });
			trackPendingInsertion(viewer, 'annotation', annotation, {
				target: viewer.renderer?.domElement,
				event: 'mouseup',
				capture: true,
			});
			break;
		}
		case 'pov': {
			const annotation = viewer.annotationTool?.startInsertion?.({ title: 'Point of View' });
			trackPendingInsertion(viewer, 'annotation', annotation, {
				target: viewer.renderer?.domElement,
				event: 'mouseup',
				capture: true,
			});
			break;
		}
		default: {
			const measurement = MEASUREMENT_OPTIONS[type];
			const tool = viewer.measuringTool;
			if (!measurement || !tool) return;
			const scene = viewer.scene;
			const measure = tool.startInsertion({ ...measurement.args, name: measurement.name });
			if (type === 'point') {
				trackPendingInsertion(viewer, 'point', measure, {
					target: viewer.renderer?.domElement,
					event: 'mouseup',
					capture: true,
					isComplete: (event) => (event as MouseEvent | undefined)?.button === 0,
					onEnd: (complete) => {
						if (!complete) scene?.removeMeasurement?.(measure);
					},
				});
			} else {
				trackPendingInsertion(viewer, 'measure', measure, {
					target: measure,
					event: 'insertion_ended',
					isComplete: () => !isMeasureIncomplete(measure),
					onEnd: (complete) => {
						if (!complete) scene?.removeMeasurement?.(measure);
					},
				});
			}
		}
	}
}

function cameraModeOf(viewer: any): number {
	return viewer?.scene?.cameraMode ?? CameraMode.PERSPECTIVE;
}

function buildDefaultGroups(viewer: any): ToolbarGroup[] {
	const cameraMode = cameraModeOf(viewer);
	const edlEnabled = Boolean(viewer?.getEDLEnabled?.());
	const clipTask = viewer?.getClipTask?.() ?? ClipTask.HIGHLIGHT;
	const clipMethod = viewer?.getClipMethod?.() ?? ClipMethod.INSIDE_ANY;
	const setCameraMode = (mode: number) => viewer?.setCameraMode?.(mode);

	const navigation: ToolbarItem[] = [
		{ id: 'orbit', title: 'Orbit navigation', label: 'Orbit', onClick: (v) => v.setControls?.(v.orbitControls) },
		{ id: 'earth', title: 'Earth navigation', label: 'Earth', onClick: (v) => v.setControls?.(v.earthControls) },
		{
			id: 'flight',
			title: 'Flight navigation',
			label: 'Flight',
			onClick: (v) => {
				v.setControls?.(v.fpControls);
				if (v.fpControls) v.fpControls.lockElevation = false;
			},
		},
		{
			id: 'helicopter',
			title: 'Helicopter navigation',
			label: 'Heli',
			onClick: (v) => {
				v.setControls?.(v.fpControls);
				if (v.fpControls) v.fpControls.lockElevation = true;
			},
		},
		{ id: 'fit', title: 'Fit to screen', icon: <IconFit size={18} />, onClick: (v) => v.fitToScreen?.() },
		{ id: 'left', title: 'Left view', label: 'L', onClick: (v) => v.setLeftView?.() },
		{ id: 'right', title: 'Right view', label: 'R', onClick: (v) => v.setRightView?.() },
		{ id: 'front', title: 'Front view', label: 'F', onClick: (v) => v.setFrontView?.() },
		{ id: 'back', title: 'Back view', label: 'B', onClick: (v) => v.setBackView?.() },
		{ id: 'top', title: 'Top view', label: 'T', onClick: (v) => v.setTopView?.() },
		{ id: 'bottom', title: 'Bottom view', label: 'D', onClick: (v) => v.setBottomView?.() },
		{
			id: 'perspective',
			title: 'Perspective projection',
			label: 'Persp',
			active: cameraMode === CameraMode.PERSPECTIVE,
			onClick: () => setCameraMode(CameraMode.PERSPECTIVE),
		},
		{
			id: 'orthographic',
			title: 'Orthographic projection',
			label: 'Ortho',
			active: cameraMode === CameraMode.ORTHOGRAPHIC,
			onClick: () => setCameraMode(CameraMode.ORTHOGRAPHIC),
		},
	];

	const display: ToolbarItem[] = [
		{ id: 'rgba', title: 'RGB colours', label: 'RGB', onClick: (v) => setPointCloudAttribute(v, 'rgba') },
		{ id: 'elevation', title: 'Elevation colours', label: 'Elev', onClick: (v) => setPointCloudAttribute(v, 'elevation') },
		{ id: 'classification', title: 'Classification colours', label: 'Class', onClick: (v) => setPointCloudAttribute(v, 'classification') },
		{ id: 'intensity', title: 'Intensity colours', label: 'Int', onClick: (v) => setPointCloudAttribute(v, 'intensity') },
		{ id: 'returns', title: 'Return-number colours', label: 'Ret', onClick: (v) => setPointCloudAttribute(v, 'return_number') },
		{ id: 'normals', title: 'Normal colours', label: 'Norm', onClick: (v) => setPointCloudAttribute(v, 'normal') },
		{
			id: 'edl',
			title: 'Eye-dome lighting',
			label: 'EDL',
			active: edlEnabled,
			onClick: (v) => v.setEDLEnabled?.(!v.getEDLEnabled?.()),
		},
		{
			id: 'pointcloud-settings',
			title: 'Point cloud settings',
			icon: <IconCloudGlyph />,
			onClick: (v) => openPanel(v, 'layers', 'pointcloud'),
		},
	];

	const measurements: ToolbarItem[] = [
		{ id: 'point', title: 'Point coordinates', label: 'Point', onClick: (v) => startTool(v, 'point') },
		{ id: 'distance', title: 'Distance measurement', label: 'Dist', onClick: (v) => startTool(v, 'distance') },
		{ id: 'area', title: 'Area measurement', label: 'Area', onClick: (v) => startTool(v, 'area') },
		{ id: 'circle', title: 'Circle measurement', label: 'Circle', onClick: (v) => startTool(v, 'circle') },
		{ id: 'height', title: 'Height measurement', label: 'Height', onClick: (v) => startTool(v, 'height') },
		{ id: 'angle', title: 'Angle measurement', label: 'Angle', onClick: (v) => startTool(v, 'angle') },
		{ id: 'azimuth', title: 'Azimuth measurement', label: 'Azim', onClick: (v) => startTool(v, 'azimuth') },
		{ id: 'volume', title: 'Volume measurement', label: 'Volume', onClick: (v) => startTool(v, 'volume') },
		{ id: 'profile', title: 'Height profile', label: 'Profile', onClick: (v) => startTool(v, 'profile') },
		{ id: 'clear', title: 'Remove all measurements', label: 'Clear', onClick: (v) => startTool(v, 'clear') },
	];

	const clipping: ToolbarItem[] = [
		{ id: 'clip-volume', title: 'Clip volume', label: 'Box', onClick: (v) => startTool(v, 'clip-volume') },
		{ id: 'clip-polygon', title: 'Polygon clip', label: 'Polygon', onClick: (v) => startTool(v, 'clip-polygon') },
		{ id: 'clip-screen', title: 'Screen clip', label: 'Screen', onClick: (v) => startTool(v, 'clip-screen') },
		{
			id: 'clip-task-none',
			title: 'Clip task: none',
			label: 'None',
			active: clipTask === ClipTask.NONE,
			onClick: (v) => v.setClipTask?.(ClipTask.NONE),
		},
		{
			id: 'clip-task-highlight',
			title: 'Clip task: highlight',
			label: 'Highlight',
			active: clipTask === ClipTask.HIGHLIGHT,
			onClick: (v) => v.setClipTask?.(ClipTask.HIGHLIGHT),
		},
		{
			id: 'clip-task-inside',
			title: 'Clip task: show inside',
			label: 'Inside',
			active: clipTask === ClipTask.SHOW_INSIDE,
			onClick: (v) => v.setClipTask?.(ClipTask.SHOW_INSIDE),
		},
		{
			id: 'clip-task-outside',
			title: 'Clip task: show outside',
			label: 'Outside',
			active: clipTask === ClipTask.SHOW_OUTSIDE,
			onClick: (v) => v.setClipTask?.(ClipTask.SHOW_OUTSIDE),
		},
		{
			id: 'clip-method-any',
			title: 'Clip method: inside any',
			label: 'Any',
			active: clipMethod === ClipMethod.INSIDE_ANY,
			onClick: (v) => v.setClipMethod?.(ClipMethod.INSIDE_ANY),
		},
		{
			id: 'clip-method-all',
			title: 'Clip method: inside all',
			label: 'All',
			active: clipMethod === ClipMethod.INSIDE_ALL,
			onClick: (v) => v.setClipMethod?.(ClipMethod.INSIDE_ALL),
		},
		{ id: 'clip-remove', title: 'Remove all clips', label: 'Remove', onClick: (v) => startTool(v, 'clip-remove') },
	];

	return [
		{ id: 'navigation', title: 'Navigation', icon: <IconTool size={18} />, items: navigation },
		{ id: 'display', title: 'Display', icon: <IconEye size={18} />, items: display },
		{ id: 'measurements', title: 'Measurements', icon: <IconRuler size={18} />, items: measurements },
		{ id: 'clipping', title: 'Clipping', icon: <IconBox size={18} />, items: clipping },
		{
			id: 'annotation',
			title: 'Add annotation',
			icon: <IconTag size={18} />,
			onClick: (v) => startTool(v, 'annotation'),
		},
		{ id: 'camera', title: 'Camera', icon: <IconCamera size={18} />, items: [
			{ id: 'pov', title: 'Point of view annotation', label: 'POV', onClick: (v) => startTool(v, 'pov') },
		] },
		{ id: 'sep-1', separator: true },
		{
			id: 'layers',
			title: 'Layers and scene',
			icon: <IconLayers size={18} />,
			onClick: (v) => openPanel(v, 'layers', 'scene'),
		},
		{
			id: 'classification',
			title: 'Classification filter',
			icon: <IconFilter size={18} />,
			onClick: (v) => openPanel(v, 'layers', 'classes'),
		},
		{ id: 'settings', title: 'Settings', icon: <IconSettings size={18} />, onClick: (v) => openPanel(v, 'settings') },
	];
}

function IconCloudGlyph() {
	return (
		<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
			<path d="M17.5 19a4.5 4.5 0 0 0 1.5-8.8A6 6 0 0 0 7.1 9.3 4 4 0 0 0 7 19z" />
		</svg>
	);
}

export const FloatingToolbar: React.FC<FloatingToolbarProps> = ({
	viewer,
	actions: customActions,
	groups: customGroups,
	openGroup: controlledOpenGroup,
	onOpenGroupChange,
	position = 'top-center',
	className = '',
}) => {
	const store = viewer?.store ?? null;
	// Subscribe to the UI store so panel buttons reflect the actual drawer state.
	usePotreeStore(store, (state) => `${state.activePanel ?? ''}|${state.profileOpen ? 1 : 0}`);
	const [uncontrolledOpen, setUncontrolledOpen] = useState<string | null>(null);
	const [activeTool, setActiveTool] = useState<string | null>(null);
	const [version, setVersion] = useState(0);
	const [isDarkMode, setIsDarkMode] = useState<boolean>(true);
	const [isFullscreen, setIsFullscreen] = useState<boolean>(Boolean(typeof document !== 'undefined' && document.fullscreenElement));

	const openGroup = controlledOpenGroup !== undefined ? controlledOpenGroup : uncontrolledOpen;
	const setOpenGroup = (id: string | null) => {
		if (onOpenGroupChange) onOpenGroupChange(id);
		else setUncontrolledOpen(id);
	};

	useEffect(() => {
		if (!viewer) return;
		const bump = () => setVersion((value) => value + 1);
		const onFullscreenChange = () => {
			setIsFullscreen(Boolean(document.fullscreenElement));
			bump();
		};
		for (const event of VIEWER_EVENTS) viewer.addEventListener?.(event, bump);
		document.addEventListener('fullscreenchange', onFullscreenChange);
		return () => {
			for (const event of VIEWER_EVENTS) viewer.removeEventListener?.(event, bump);
			document.removeEventListener('fullscreenchange', onFullscreenChange);
		};
	}, [viewer]);

	useEffect(() => {
		if (!viewer) return;
		return () => cancelInsertions(viewer);
	}, [viewer]);

	useEffect(() => {
		if (!viewer?.addEventListener) return;
		// setScene() cancels tools before swapping; this drops the toolbar's own
		// pending insertion against the scene that owned it.
		const onSceneChanged = () => cleanupInsertions(viewer);
		viewer.addEventListener('scene_changed', onSceneChanged);
		return () => viewer.removeEventListener?.('scene_changed', onSceneChanged);
	}, [viewer]);

	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== 'Escape') return;
			setOpenGroup(null);
			setActiveTool(null);
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
		// setOpenGroup intentionally reads the latest controlled state.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [controlledOpenGroup, onOpenGroupChange]);

	const toggleTheme = () => {
		const next = !isDarkMode;
		setIsDarkMode(next);
		const container = viewer?.renderArea?.closest?.('.potree_container') as HTMLElement | null;
		container?.setAttribute('data-theme', next ? 'dark' : 'light');
	};

	const toggleFullscreen = () => {
		const container = (viewer?.renderArea?.closest?.('.potree_container') as HTMLElement | null) ?? document.documentElement;
		if (!document.fullscreenElement) {
			container.requestFullscreen?.().catch(() => {});
		} else {
			document.exitFullscreen?.().catch(() => {});
		}
	};

	const groups = useMemo(
		() => customGroups ?? buildDefaultGroups(viewer),
		// The version counter intentionally rebuilds labels/active states after viewer events.
		[customGroups, viewer, version]
	);

	const utilityActions: ToolbarAction[] = [
		{
			id: 'theme-toggle',
			title: isDarkMode ? 'Switch to light theme' : 'Switch to dark theme',
			icon: isDarkMode ? (
				<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
					<circle cx="12" cy="12" r="5" />
					<line x1="12" y1="1" x2="12" y2="3" />
					<line x1="12" y1="21" x2="12" y2="23" />
					<line x1="4.2" y1="4.2" x2="5.6" y2="5.6" />
					<line x1="18.4" y1="18.4" x2="19.8" y2="19.8" />
					<line x1="1" y1="12" x2="3" y2="12" />
					<line x1="21" y1="12" x2="23" y2="12" />
				</svg>
			) : (
				<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
					<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
				</svg>
			),
			onClick: toggleTheme,
		},
		{
			id: 'fullscreen-toggle',
			title: isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen',
			icon: (
				<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
					<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
				</svg>
			),
			onClick: toggleFullscreen,
		},
	];

	const renderFlatActions = (items: ToolbarAction[]) => (
		<nav className={`potree-floating-toolbar potree-glass potree-toolbar-pos-${position} ${className}`} role="toolbar" aria-label="Viewer tools">
			{items.map((action) =>
				action.type === 'divider' ? (
					<div key={action.id} className="potree-toolbar-divider" role="separator" />
				) : (
					<button
						key={action.id}
						type="button"
						className={`potree-toolbar-btn ${action.active ? 'active' : ''}`}
						title={action.title}
						aria-label={action.title}
						aria-pressed={Boolean(action.active)}
						disabled={action.disabled}
						onClick={() => action.onClick?.(viewer)}
					>
						{action.icon && <span className="potree-toolbar-icon">{action.icon}</span>}
						{action.label && <span className="potree-toolbar-label">{action.label}</span>}
					</button>
				)
			)}
		</nav>
	);

	if (customActions) return renderFlatActions(customActions);

	const runGroup = (group: ToolbarGroup) => {
		if (group.disabled) return;
		cancelInsertions(viewer);
		setActiveTool(null);
		group.onClick?.(viewer);
	};

	const runItem = (item: ToolbarItem) => {
		if (item.disabled) return;
		cancelInsertions(viewer);
		setActiveTool(item.id);
		item.onClick?.(viewer);
	};

	const openGroupDef = groups.find((group) => group.id === openGroup && group.items?.length);
	const activePanel = store?.get?.('activePanel');

	return (
		<div className={`potree-toolbar-dock potree-toolbar-pos-${position} ${className}`}>
			<nav className="potree-toolbar potree-toolbar-main" role="toolbar" aria-label="Viewer tools">
				{groups.map((group) => {
					if (group.visible === false) return null;
					if (group.separator) return <div key={group.id} className="potree-toolbar-separator" role="separator" />;
					const isActive =
						group.active === true ||
						openGroup === group.id ||
						(group.id === 'layers' && activePanel === 'layers') ||
						(group.id === 'settings' && activePanel === 'settings');
					return (
						<button
							key={group.id}
							type="button"
							className={`potree-toolbar-btn ${isActive ? 'active' : ''}`}
							title={group.title}
							aria-label={group.title}
							aria-pressed={isActive}
							aria-expanded={group.items?.length ? openGroup === group.id : undefined}
							disabled={group.disabled}
							onClick={(event) => {
								if (group.items?.length) {
									const next = openGroup === group.id ? null : group.id;
									if (next) cancelInsertions(viewer);
									setActiveTool(null);
									setOpenGroup(next);
									group.onClick?.(viewer, event);
								} else {
									runGroup(group);
								}
							}}
						>
							{group.icon && <span className="potree-toolbar-icon">{group.icon}</span>}
							{group.label && <span className="potree-toolbar-label">{group.label}</span>}
						</button>
					);
				})}
				<div className="potree-toolbar-separator" role="separator" />
				{utilityActions.map((action) => (
					<button
						key={action.id}
						type="button"
						className="potree-toolbar-btn"
						title={action.title}
						aria-label={action.title}
						onClick={() => action.onClick?.(viewer)}
					>
						<span className="potree-toolbar-icon">{action.icon}</span>
					</button>
				))}
			</nav>

			{openGroupDef && (
				<nav className="potree-toolbar potree-toolbar-sub" role="toolbar" aria-label={`${openGroupDef.title} tools`}>
					{openGroupDef.items!.map((item) =>
						item.visible === false ? null : (
							<button
								key={item.id}
								type="button"
								className={`potree-toolbar-btn ${item.active || activeTool === item.id ? 'active' : ''}`}
								title={item.title}
								aria-label={item.title}
								aria-pressed={Boolean(item.active || activeTool === item.id)}
								disabled={item.disabled}
								onClick={() => runItem(item)}
							>
								{item.icon && <span className="potree-toolbar-icon">{item.icon}</span>}
								{item.label && <span className="potree-toolbar-label">{item.label}</span>}
							</button>
						)
					)}
				</nav>
			)}
		</div>
	);
};
