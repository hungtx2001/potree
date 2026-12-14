import React, { useEffect, useMemo, useState } from 'react';
import type { FloatingToolbarProps, ToolbarAction, ToolbarGroup, ToolbarItem } from './types.js';
import { CameraMode, ClipMethod, ClipTask } from '../core/types.js';
import { pointCloudHasNormals } from '../core/loader/PointAttributes.js';
import {
	IconAngle,
	IconArea,
	IconAzimuth,
	IconCamera,
	IconCircle,
	IconClipMethodAll,
	IconClipMethodAny,
	IconClipPolygon,
	IconClipScreen,
	IconClipTaskHighlight,
	IconClipTaskInside,
	IconClipTaskNone,
	IconClipTaskOutside,
	IconClipVolume,
	IconClassification,
	IconCompass,
	IconDistance,
	IconEarth,
	IconEdl,
	IconElevation,
	IconEye,
	IconFilter,
	IconFit,
	IconFlight,
	IconHeight,
	IconHelicopter,
	IconIntensity,
	IconLayers,
	IconMaximize,
	IconMinimize,
	IconMoon,
	IconNormals,
	IconOrbit,
	IconOrthographic,
	IconPerspective,
	IconPoint,
	IconPov,
	IconProfile,
	IconRgb,
	IconReturns,
	IconRotateCW,
	IconRuler,
	IconScissors,
	IconSettings,
	IconSliders,
	IconSun,
	IconTag,
	IconTool,
	IconTrash,
	IconVolume,
	IconViewBack,
	IconViewBottom,
	IconViewFront,
	IconViewLeft,
	IconViewRight,
	IconViewTop,
} from './icons.js';
import { usePotreeStore } from './usePotree.js';
import { SphereVolume } from '../core/tools/Volume.js';

const VIEWER_EVENTS = [
	'use_edl_changed',
	'classifications_changed',
	'classification_visibility_changed',
	'cliptask_changed',
	'clipmethod_changed',
	'pointcloud_added',
	'pointcloud_removed',
	'controls_changed',
	'attribute_changed',
	'transform_changed',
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
	viewer?.dispatchEvent?.({ type: 'attribute_changed', attribute });
}

function activeAttributeOf(viewer: any): string {
	return viewer?.scene?.pointclouds?.[0]?.material?.activeAttributeName ?? 'rgba';
}

const ATTRIBUTE_SOURCES: Record<string, string[]> = {
	elevation: [],
	rgba: ['COLOR_PACKED', 'rgba'],
	classification: ['CLASSIFICATION', 'classification'],
	intensity: ['INTENSITY', 'intensity'],
	return_number: ['RETURN_NUMBER', 'NUMBER_OF_RETURNS', 'return number', 'return_number'],
	normal: ['normal', 'NORMAL', 'NORMAL_FLOATS', 'NORMAL_SPHEREMAPPED', 'NORMAL_OCT16'],
	'gps-time': ['GPS_TIME', 'gps-time'],
};

/** Whether every loaded cloud can shade by this attribute. */
export function supportsDisplayAttribute(viewer: any, attribute: string): boolean {
	const clouds = viewer?.scene?.pointclouds ?? [];
	if (clouds.length === 0) return true;
	if (attribute === 'normal') {
		return clouds.every((cloud: unknown) => pointCloudHasNormals(cloud));
	}
	const sources = ATTRIBUTE_SOURCES[attribute] ?? [];
	return clouds.every((cloud: any) => sources.some((name) => cloud?.getAttribute?.(name)));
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
		case 'sphere-volume': {
			const volume = viewer.volumeTool?.startInsertion?.({ type: SphereVolume, name: 'Sphere Volume' });
			trackPendingInsertion(viewer, 'volume', volume, { target: volume, event: 'drop' });
			break;
		}
		case 'transform-translate':
		case 'transform-rotate':
		case 'transform-scale': {
			const tool = viewer.transformationTool;
			if (!tool) break;
			const mode = type.replace('transform-', '');
			if (tool.enabled && tool.mode === mode) tool.deactivate();
			else tool.activate(mode);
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
			viewer.screenBoxSelectTool?.startInsertion?.();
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
			const camera = viewer.scene?.getActiveCamera?.();
			const target = viewer.scene?.view?.getPivot?.();
			const annotation = viewer.annotationTool?.startInsertion?.({
				title: 'Point of View',
				...(camera ? { cameraPosition: camera.position.clone() } : {}),
				...(target ? { cameraTarget: target } : {}),
			});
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
	const activeAttribute = activeAttributeOf(viewer);
	const supports = (attribute: string) => supportsDisplayAttribute(viewer, attribute);
	const controls = viewer?.controls;
	const fpControls = viewer?.fpControls;
	const setCameraMode = (mode: number) => viewer?.setCameraMode?.(mode);

	const navigation: ToolbarItem[] = [
		{ id: 'orbit', title: 'Orbit navigation', icon: <IconOrbit size={20} />, active: controls != null && controls === viewer?.orbitControls, onClick: (v) => v.setControls?.(v.orbitControls) },
		{ id: 'earth', title: 'Earth navigation', icon: <IconEarth size={20} />, active: controls != null && controls === viewer?.earthControls, onClick: (v) => v.setControls?.(v.earthControls) },
		{
			id: 'flight',
			title: 'Flight navigation',
			icon: <IconFlight size={20} />,
			active: controls != null && controls === fpControls && fpControls?.lockElevation === false,
			onClick: (v) => {
				if (v.fpControls) v.fpControls.lockElevation = false;
				v.setControls?.(v.fpControls);
				// setControls is a no-op when flight is already active; still refresh the
				// lockElevation-dependent active state.
				v.dispatchEvent?.({ type: 'controls_changed' });
			},
		},
		{
			id: 'helicopter',
			title: 'Helicopter navigation',
			icon: <IconHelicopter size={20} />,
			active: controls != null && controls === fpControls && fpControls?.lockElevation === true,
			onClick: (v) => {
				if (v.fpControls) v.fpControls.lockElevation = true;
				v.setControls?.(v.fpControls);
				v.dispatchEvent?.({ type: 'controls_changed' });
			},
		},
		{ id: 'navigation-sep-1', separator: true },
		{ id: 'fit', title: 'Fit to screen', icon: <IconFit size={20} />, onClick: (v) => v.fitToScreen?.() },
		{ id: 'navigation-sep-2', separator: true },
		{ id: 'left', title: 'Left view', icon: <IconViewLeft size={20} />, onClick: (v) => v.setLeftView?.() },
		{ id: 'right', title: 'Right view', icon: <IconViewRight size={20} />, onClick: (v) => v.setRightView?.() },
		{ id: 'front', title: 'Front view', icon: <IconViewFront size={20} />, onClick: (v) => v.setFrontView?.() },
		{ id: 'back', title: 'Back view', icon: <IconViewBack size={20} />, onClick: (v) => v.setBackView?.() },
		{ id: 'top', title: 'Top view', icon: <IconViewTop size={20} />, onClick: (v) => v.setTopView?.() },
		{ id: 'bottom', title: 'Bottom view', icon: <IconViewBottom size={20} />, onClick: (v) => v.setBottomView?.() },
		{ id: 'navigation-sep-3', separator: true },
		{
			id: 'perspective',
			title: 'Perspective projection',
			icon: <IconPerspective size={20} />,
			active: cameraMode === CameraMode.PERSPECTIVE,
			onClick: () => setCameraMode(CameraMode.PERSPECTIVE),
		},
		{
			id: 'orthographic',
			title: 'Orthographic projection',
			icon: <IconOrthographic size={20} />,
			active: cameraMode === CameraMode.ORTHOGRAPHIC,
			onClick: () => setCameraMode(CameraMode.ORTHOGRAPHIC),
		},
	];

	const display: ToolbarItem[] = [
		{ id: 'rgba', title: 'RGB colours', icon: <IconRgb size={20} />, active: activeAttribute === 'rgba', onClick: (v) => setPointCloudAttribute(v, 'rgba') },
		{ id: 'elevation', title: 'Elevation colours', icon: <IconElevation size={20} />, active: activeAttribute === 'elevation', onClick: (v) => setPointCloudAttribute(v, 'elevation') },
		{ id: 'classification', title: 'Classification colours', icon: <IconClassification size={20} />, active: activeAttribute === 'classification', disabled: !supports('classification'), onClick: (v) => setPointCloudAttribute(v, 'classification') },
		{ id: 'intensity', title: 'Intensity colours', icon: <IconIntensity size={20} />, active: activeAttribute === 'intensity', disabled: !supports('intensity'), onClick: (v) => setPointCloudAttribute(v, 'intensity') },
		{ id: 'returns', title: 'Return-number colours', icon: <IconReturns size={20} />, active: activeAttribute === 'return_number', disabled: !supports('return_number'), onClick: (v) => setPointCloudAttribute(v, 'return_number') },
		{ id: 'normals', title: 'Normal colours', icon: <IconNormals size={20} />, active: activeAttribute === 'normal', disabled: !supports('normal'), onClick: (v) => setPointCloudAttribute(v, 'normal') },
		{ id: 'display-sep-1', separator: true },
		{
			id: 'edl',
			title: 'Eye-dome lighting',
			icon: <IconEdl size={20} />,
			active: edlEnabled,
			onClick: (v) => v.setEDLEnabled?.(!v.getEDLEnabled?.()),
		},
		{ id: 'display-sep-2', separator: true },
		{
			id: 'pointcloud-settings',
			title: 'Point cloud settings',
			icon: <IconSliders size={20} />,
			onClick: (v) => openPanel(v, 'layers', 'pointcloud'),
		},
	];

	const measurements: ToolbarItem[] = [
		{ id: 'point', title: 'Point coordinates', icon: <IconPoint size={20} />, onClick: (v) => startTool(v, 'point') },
		{ id: 'distance', title: 'Distance measurement', icon: <IconDistance size={20} />, onClick: (v) => startTool(v, 'distance') },
		{ id: 'area', title: 'Area measurement', icon: <IconArea size={20} />, onClick: (v) => startTool(v, 'area') },
		{ id: 'circle', title: 'Circle measurement', icon: <IconCircle size={20} />, onClick: (v) => startTool(v, 'circle') },
		{ id: 'height', title: 'Height measurement', icon: <IconHeight size={20} />, onClick: (v) => startTool(v, 'height') },
		{ id: 'angle', title: 'Angle measurement', icon: <IconAngle size={20} />, onClick: (v) => startTool(v, 'angle') },
		{ id: 'azimuth', title: 'Azimuth measurement', icon: <IconAzimuth size={20} />, onClick: (v) => startTool(v, 'azimuth') },
		{ id: 'volume', title: 'Volume measurement', icon: <IconVolume size={20} />, onClick: (v) => startTool(v, 'volume') },
		{ id: 'sphere-volume', title: 'Sphere volume', icon: <IconCircle size={20} />, onClick: (v) => startTool(v, 'sphere-volume') },
		{ id: 'profile', title: 'Height profile', icon: <IconProfile size={20} />, onClick: (v) => startTool(v, 'profile') },
		{ id: 'measurements-sep-1', separator: true },
		{ id: 'clear', title: 'Remove all measurements', icon: <IconTrash size={20} />, danger: true, onClick: (v) => startTool(v, 'clear') },
	];

	const transformTool = viewer?.transformationTool;
	const transformActive = Boolean(transformTool?.enabled);
	const transform: ToolbarItem[] = [
		{ id: 'transform-translate', title: 'Translate selection', icon: <IconTool size={20} />, active: transformActive && transformTool.mode === 'translate', onClick: (v) => startTool(v, 'transform-translate') },
		{ id: 'transform-rotate', title: 'Rotate selection', icon: <IconRotateCW size={20} />, active: transformActive && transformTool.mode === 'rotate', onClick: (v) => startTool(v, 'transform-rotate') },
		{ id: 'transform-scale', title: 'Scale selection', icon: <IconMaximize size={20} />, active: transformActive && transformTool.mode === 'scale', onClick: (v) => startTool(v, 'transform-scale') },
	];

	const clipping: ToolbarItem[] = [
		{ id: 'clip-volume', title: 'Clip volume', icon: <IconClipVolume size={20} />, onClick: (v) => startTool(v, 'clip-volume') },
		{ id: 'clip-polygon', title: 'Polygon clip', icon: <IconClipPolygon size={20} />, onClick: (v) => startTool(v, 'clip-polygon') },
		{ id: 'clip-screen', title: 'Screen clip', icon: <IconClipScreen size={20} />, onClick: (v) => startTool(v, 'clip-screen') },
		{ id: 'clipping-sep-1', separator: true },
		{
			id: 'clip-task-none',
			title: 'Clip task: none',
			icon: <IconClipTaskNone size={20} />,
			active: clipTask === ClipTask.NONE,
			onClick: (v) => v.setClipTask?.(ClipTask.NONE),
		},
		{
			id: 'clip-task-highlight',
			title: 'Clip task: highlight',
			icon: <IconClipTaskHighlight size={20} />,
			active: clipTask === ClipTask.HIGHLIGHT,
			onClick: (v) => v.setClipTask?.(ClipTask.HIGHLIGHT),
		},
		{
			id: 'clip-task-inside',
			title: 'Clip task: show inside',
			icon: <IconClipTaskInside size={20} />,
			active: clipTask === ClipTask.SHOW_INSIDE,
			onClick: (v) => v.setClipTask?.(ClipTask.SHOW_INSIDE),
		},
		{
			id: 'clip-task-outside',
			title: 'Clip task: show outside',
			icon: <IconClipTaskOutside size={20} />,
			active: clipTask === ClipTask.SHOW_OUTSIDE,
			onClick: (v) => v.setClipTask?.(ClipTask.SHOW_OUTSIDE),
		},
		{ id: 'clipping-sep-2', separator: true },
		{
			id: 'clip-method-any',
			title: 'Clip method: inside any',
			icon: <IconClipMethodAny size={20} />,
			active: clipMethod === ClipMethod.INSIDE_ANY,
			onClick: (v) => v.setClipMethod?.(ClipMethod.INSIDE_ANY),
		},
		{
			id: 'clip-method-all',
			title: 'Clip method: inside all',
			icon: <IconClipMethodAll size={20} />,
			active: clipMethod === ClipMethod.INSIDE_ALL,
			onClick: (v) => v.setClipMethod?.(ClipMethod.INSIDE_ALL),
		},
		{ id: 'clipping-sep-3', separator: true },
		{ id: 'clip-remove', title: 'Remove all clips', icon: <IconTrash size={20} />, danger: true, onClick: (v) => startTool(v, 'clip-remove') },
	];

	return [
		{ id: 'navigation', title: 'Navigation', icon: <IconCompass size={20} />, items: navigation },
		{ id: 'display', title: 'Display', icon: <IconEye size={20} />, items: display },
		{ id: 'measurements', title: 'Measurements', icon: <IconRuler size={20} />, items: measurements },
		{ id: 'transform', title: 'Transform', icon: <IconTool size={20} />, items: transform },
		{ id: 'clipping', title: 'Clipping', icon: <IconScissors size={20} />, items: clipping },
		{
			id: 'annotation',
			title: 'Add annotation',
			icon: <IconTag size={20} />,
			onClick: (v) => startTool(v, 'annotation'),
		},
		{ id: 'camera', title: 'Camera', icon: <IconCamera size={20} />, items: [
			{ id: 'pov', title: 'Point of view annotation', icon: <IconPov size={20} />, onClick: (v) => startTool(v, 'pov') },
		] },
		{ id: 'sep-1', separator: true },
		{
			id: 'layers',
			title: 'Layers and scene',
			icon: <IconLayers size={20} />,
			onClick: (v) => openPanel(v, 'layers', 'scene'),
		},
		{
			id: 'classification',
			title: 'Classification filter',
			icon: <IconFilter size={20} />,
			onClick: (v) => openPanel(v, 'layers', 'classes'),
		},
		{ id: 'settings', title: 'Settings', icon: <IconSettings size={20} />, onClick: (v) => openPanel(v, 'settings') },
	];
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
	// Camera mode is mirrored in the store; subscribing here refreshes the
	// perspective/orthographic active states without re-rendering on every
	// camera_changed frame during navigation.
	const cameraModeForToolbar = usePotreeStore(store, (state) => state.cameraMode ?? '');
	const [uncontrolledOpen, setUncontrolledOpen] = useState<string | null>(null);
	const [activeTool, setActiveTool] = useState<string | null>(null);
	const [version, setVersion] = useState(0);
	const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
		const root = viewer?.renderArea?.closest?.('.potree-viewer') as HTMLElement | null;
		const container = root ?? (viewer?.renderArea?.closest?.('.potree_container') as HTMLElement | null);
		return container?.getAttribute('data-theme') !== 'light';
	});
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
			cancelInsertions(viewer);
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
		// setOpenGroup intentionally reads the latest controlled state.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [controlledOpenGroup, onOpenGroupChange]);

	// viewer.renderArea lives in the inner canvas container; the themed/fullscreen
	// surface is the outermost .potree_container, which also owns the toolbar.
	const viewerContainer = (): HTMLElement | null => {
		const root = viewer?.renderArea?.closest?.('.potree-viewer') as HTMLElement | null;
		return root ?? (viewer?.renderArea?.closest?.('.potree_container') as HTMLElement | null);
	};

	const toggleTheme = () => {
		const next = !isDarkMode;
		setIsDarkMode(next);
		viewerContainer()?.setAttribute('data-theme', next ? 'dark' : 'light');
	};

	const toggleFullscreen = () => {
		const container = viewerContainer() ?? document.documentElement;
		if (!document.fullscreenElement) {
			container.requestFullscreen?.().catch(() => {});
		} else {
			document.exitFullscreen?.().catch(() => {});
		}
	};

	const groups = useMemo(
		() => customGroups ?? buildDefaultGroups(viewer),
		// The version counter intentionally rebuilds labels/active states after viewer events.
		[customGroups, viewer, version, cameraModeForToolbar]
	);

	const utilityActions: ToolbarAction[] = [
		{
			id: 'theme-toggle',
			title: isDarkMode ? 'Switch to light theme' : 'Switch to dark theme',
			icon: isDarkMode ? <IconSun size={20} /> : <IconMoon size={20} />,
			onClick: toggleTheme,
		},
		{
			id: 'fullscreen-toggle',
			title: isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen',
			icon: isFullscreen ? <IconMinimize size={20} /> : <IconMaximize size={20} />,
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
		// Toggle-like items derive active from viewer state; only insertion tools
		// (which have no `active` contract) use the local selection marker.
		setActiveTool(item.active === undefined ? item.id : null);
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
					{openGroupDef.items!.map((item) => {
						if (item.visible === false) return null;
						if (item.separator) {
							return <div key={item.id} className="potree-toolbar-separator" role="separator" />;
						}
						const isActive = Boolean(item.active || activeTool === item.id);
						return (
							<button
								key={item.id}
								type="button"
								className={`potree-toolbar-btn ${isActive ? 'active' : ''} ${item.danger ? 'danger' : ''}`}
								title={item.title}
								aria-label={item.title}
								aria-pressed={isActive}
								disabled={item.disabled}
								onClick={() => runItem(item)}
							>
								{item.icon && <span className="potree-toolbar-icon">{item.icon}</span>}
								{item.label && <span className="potree-toolbar-label">{item.label}</span>}
							</button>
						);
					})}
				</nav>
			)}
		</div>
	);
};
