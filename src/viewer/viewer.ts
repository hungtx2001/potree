// @ts-nocheck
import * as THREE from 'three';
import { ClipTask, ClipMethod, CameraMode, LengthUnits, ElevationGradientRepeat, PointSizeType } from "../core/types.js";
import { CesiumControls } from "../core/navigation/CesiumControls.js";
import { Renderer } from "../core/rendering/PotreeRenderer.js";
import { StandardRenderer as PotreeRenderer } from "../core/rendering/StandardRenderer.js";
import { EDLRenderer } from "../core/rendering/EDLRenderer.js";
import { HQSplatRenderer } from "../core/rendering/HQSplatRenderer.js";
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { Scene } from "../core/Scene.js";
import { ClippingTool } from "../core/tools/ClippingTool.js";
import { TransformationTool } from "../core/tools/TransformationTool.js";
import { AnnotationTool } from "../core/tools/AnnotationTool.js";
import { MeasuringTool } from "../core/tools/MeasuringTool.js";
import { ProfileTool } from "../core/tools/ProfileTool.js";
import { VolumeTool } from "../core/tools/VolumeTool.js";
import { ScreenBoxSelectTool } from "../core/tools/ScreenBoxSelectTool.js";
import { Compass } from "../core/tools/Compass.js";
import { BoxVolume, Volume } from "../core/tools/Volume.js";
import { ClipVolume } from "../core/tools/ClipVolume.js";
import { PolygonClipVolume } from "../core/tools/PolygonClipVolume.js";
import { Profile } from "../core/tools/Profile.js";
import { Measure } from "../core/tools/Measure.js";
import { canDeleteSelection } from "../core/navigation/InputHandler.js";
import { Utils } from "../core/utils/Utils.js";
import { Features } from "../core/utils/Features.js";
import { Message } from "../core/utils/Message.js";
import { MapView } from "./map.js";
import { ProfileWindow, ProfileWindowController } from "./profile.js";

import { InputHandler } from "../core/navigation/InputHandler.js";
import { NavigationCube } from "../core/navigation/NavigationCube.js";
import { OrbitControls } from "../core/navigation/OrbitControls.js";
import { FirstPersonControls } from "../core/navigation/FirstPersonControls.js";
import { EarthControls } from "../core/navigation/EarthControls.js";
import { DeviceOrientationControls } from "../core/navigation/DeviceOrientationControls.js";
import { VRControls } from "../core/navigation/VRControls.js";
import { EventDispatcher } from "../core/EventDispatcher.js";
import { ClassificationScheme } from "../core/materials/ClassificationScheme.js";
import { VRButton } from 'three/examples/jsm/webxr/VRButton.js';
import * as TWEEN from '@tweenjs/tween.js';
import JSON5 from 'json5';
import proj4 from 'proj4';
import { runtime } from "../core/runtime/runtime.js";
import { resolveResourceUrl } from "../core/runtime/resources.js";
import { forgetPointcloud, markVisibilityDirty, updatePointClouds } from "../core/rendering/Potree_update_visibility.js";
import { saveProject } from "./SaveProject.js";
import { loadProject } from "./LoadProject.js";
import { GeoPackageLoader } from "../core/loader/GeoPackageLoader.js";
import { FloatingToolbar } from "./ui/FloatingToolbar.js";
import { PotreeStore } from "./store/PotreeStore.js";
import { loadPointCloud } from "../core/index.js";
import type { PointCloudOctree } from "../core/octree/PointCloudOctree.js";
import type { EventRecord } from "../core/EventDispatcher.js";
import type { LoadedPointCloud, LoadPointCloudOptions, LoadPointCloudResult } from "../core/types.js";

/** Payload of `ViewerArgs.onPointCloudLoaded` and the `pointcloud_loaded` event. */
export interface PointCloudLoadedEvent {
	type: 'pointcloud_loaded';
	target?: Viewer;
	pointcloud: LoadedPointCloud;
}

type ViewerChangeEvent<T extends string> = {
	type: T;
	target?: Viewer;
	viewer: Viewer;
};

/**
 * Events dispatched by `Viewer.addEventListener`. Names outside this map still
 * type-check through the base `EventDispatcher` signature.
 */
export interface ViewerEventMap {
	pointcloud_added: { type: 'pointcloud_added'; target?: Viewer; pointcloud: LoadedPointCloud };
	pointcloud_removed: { type: 'pointcloud_removed'; target?: Viewer; pointcloud: LoadedPointCloud };
	pointcloud_loaded: PointCloudLoadedEvent;
	object_removed: { type: 'object_removed'; target?: Viewer; object: unknown };
	scene_changed: { type: 'scene_changed'; target?: Viewer; scene: Scene; oldScene: Scene | null };
	controls_changed: { type: 'controls_changed'; target?: Viewer; controls: unknown };
	cancel_insertions: { type: 'cancel_insertions'; target?: Viewer };
	minnodesize_changed: ViewerChangeEvent<'minnodesize_changed'>;
	background_changed: ViewerChangeEvent<'background_changed'>;
	show_boundingbox_changed: ViewerChangeEvent<'show_boundingbox_changed'>;
	move_speed_changed: ViewerChangeEvent<'move_speed_changed'> & { speed: number };
	freeze_changed: ViewerChangeEvent<'freeze_changed'>;
	cliptask_changed: ViewerChangeEvent<'cliptask_changed'>;
	clipmethod_changed: ViewerChangeEvent<'clipmethod_changed'>;
	elevation_gradient_repeat_changed: ViewerChangeEvent<'elevation_gradient_repeat_changed'>;
	point_budget_changed: ViewerChangeEvent<'point_budget_changed'>;
	point_size_changed: ViewerChangeEvent<'point_size_changed'>;
	point_sizing_changed: ViewerChangeEvent<'point_sizing_changed'>;
	opacity_changed: ViewerChangeEvent<'opacity_changed'>;
	material_changed: ViewerChangeEvent<'material_changed'>;
	quality_changed: ViewerChangeEvent<'quality_changed'>;
	show_annotations_changed: ViewerChangeEvent<'show_annotations_changed'>;
	use_demcollisions_changed: ViewerChangeEvent<'use_demcollisions_changed'>;
	use_edl_changed: ViewerChangeEvent<'use_edl_changed'>;
	edl_radius_changed: ViewerChangeEvent<'edl_radius_changed'>;
	edl_strength_changed: ViewerChangeEvent<'edl_strength_changed'>;
	edl_opacity_changed: ViewerChangeEvent<'edl_opacity_changed'>;
	fov_changed: ViewerChangeEvent<'fov_changed'>;
	classifications_changed: ViewerChangeEvent<'classifications_changed'>;
	classification_visibility_changed: ViewerChangeEvent<'classification_visibility_changed'>;
	filter_return_number_range_changed: ViewerChangeEvent<'filter_return_number_range_changed'>;
	filter_number_of_returns_range_changed: ViewerChangeEvent<'filter_number_of_returns_range_changed'>;
	filter_gps_time_range_changed: ViewerChangeEvent<'filter_gps_time_range_changed'>;
	filter_point_source_id_range_changed: ViewerChangeEvent<'filter_point_source_id_range_changed'>;
	length_unit_changed: ViewerChangeEvent<'length_unit_changed'> & { value: LengthUnits };
	focusing_started: { type: 'focusing_started'; target?: Viewer };
	focusing_finished: { type: 'focusing_finished'; target?: Viewer };
	focusing_cancelled: { type: 'focusing_cancelled'; target?: Viewer; reason: string };
	camera_changed: ViewerChangeEvent<'camera_changed'>;
	vr_start: { type: 'vr_start'; target?: Viewer };
	vr_end: { type: 'vr_end'; target?: Viewer };
	hq_unsupported: ViewerChangeEvent<'hq_unsupported'> & {
		pointcloud: unknown;
		property: 'shape' | 'opacity';
		value: number;
	};
}

export type ViewerEvent = ViewerEventMap[keyof ViewerEventMap];

let languageSupportWarned = false;

export interface ViewerArgs {
	onPointCloudLoaded?: (event: PointCloudLoadedEvent) => void;
	noDragAndDrop?: boolean;
	useDefaultRenderLoop?: boolean;
	[key: string]: any;
}

/**
 * Optional CRS override for Cesium camera sync. Nothing is rewritten unless one
 * of these is supplied, so callers stay in control of EPSG/datum/zone.
 *
 * `sceneCRS` is a proj4 CRS (or WKT) for the point cloud's scene coordinates.
 * `utmZone` requires an explicit `datum` (the legacy implicit WGS84 fallback was
 * removed); `south` selects the southern hemisphere.
 */
export interface CesiumProjectionOptions {
	sceneCRS?: string;
	utmZone?: number;
	south?: boolean;
	datum?: string;
}

export class Viewer extends EventDispatcher {
	[key: string]: any;
	renderArea: HTMLElement | null;
	store: PotreeStore;
	guiLoaded: boolean;
	guiLoadTasks: any[];
	onVrListeners: any[];
	cesiumControls: CesiumControls | null;
	private _cameraAnimation: any = null;
	private _cameraAnimationState: { running: boolean; cancelled: boolean; completed: boolean; reason: string | null } = {
		running: false,
		cancelled: false,
		completed: false,
		reason: null,
	};
	private _detachCameraAnimationInput: (() => void) | null = null;
	messages: any[];
	elMessages: HTMLElement;
	descriptionContainer: HTMLElement | null;
	annotationContainer: HTMLElement | null;
	quickButtonsContainer: HTMLElement | null;
	pointCloudLoadedCallback: (event: PointCloudLoadedEvent) => void;
	server: any;
	fov: number;
	isFlipYZ: boolean;
	useDEMCollisions: boolean;
	generateDEM: boolean;
	minNodeSize: number;
	edlStrength: number;
	edlRadius: number;
	edlOpacity: number;
	useEDL: boolean;
	description: string;
	classifications: Record<string | number, any>;
	private _clipSignature = '';
	private _classificationVersion = 0;
	private _previousCamera?: THREE.PerspectiveCamera | THREE.OrthographicCamera;
	private _frameBoundingBox = new THREE.Box3();
	private _visibleClouds: PointCloudOctree[] = [];
	private _lightTarget = new THREE.Vector3();
	private _classificationApplied = new WeakMap<object, number>();
	private _bboxClouds: PointCloudOctree[] = [];
	private _bboxMatrices: number[] = [];
	private _bboxMinMax: number[] = [];
	private _bboxScratch = new THREE.Box3();
	moveSpeed: number;
	lengthUnit: LengthUnits;
	lengthUnitDisplay: LengthUnits;
	showBoundingBox: boolean;
	showAnnotations: boolean;
	freeze: boolean;
	clipTask: ClipTask;
	clipMethod: ClipMethod;
	elevationGradientRepeat: ElevationGradientRepeat;
	filterReturnNumberRange: [number, number];
	filterNumberOfReturnsRange: [number, number];
	filterGPSTimeRange: [number, number];
	filterPointSourceIDRange: [number, number];
	potreeRenderer: any;
	edlRenderer: any;
	renderer: THREE.WebGLRenderer;
	pRenderer: any;
	scene: Scene;
	sceneVR: THREE.Scene | null;
	overlay: THREE.Scene | null;
	overlayCamera: THREE.Camera | null;
	inputHandler: InputHandler;
	controls: any;
	clippingTool: ClippingTool;
	transformationTool: TransformationTool;
	navigationCube: NavigationCube;
	compass: Compass;
	measuringTool: MeasuringTool;
	profileTool: ProfileTool;
	volumeTool: VolumeTool;
	screenBoxSelectTool: ScreenBoxSelectTool;
	skybox: any;
	clock: THREE.Clock;
	background: string | null;

	constructor(domElement: HTMLElement | null, args: ViewerArgs = {}) {
		super();

		this.renderArea = domElement;
		this._isDestroyed = false;
		this._addedContainerClass = false;
		this._resizeObserver = null;
		this._dragAndDropCleanup = null;
		this._onCanvasMouseDown = null;
		this._onContextLost = null;

		// Scope the package stylesheet to the caller-provided container. Only remove
		// the class again on destroy if this Viewer added it.
		if (domElement && !domElement.classList.contains('potree_container')) {
			domElement.classList.add('potree_container');
			this._addedContainerClass = true;
		}

		this.store = new PotreeStore();
		this.guiLoaded = false;
		this.guiLoadTasks = [];

		this.onVrListeners = [];
		this.cesiumControls = null;

		this.messages = [];
		this.elMessages = document.createElement('div');
		this.elMessages.id = 'message_listing';
		this.elMessages.style.cssText = 'position: absolute; z-index: 1000; left: 10px; bottom: 10px';
		if (domElement) {
			domElement.appendChild(this.elMessages);
		}
		
		this.descriptionContainer = null;
		this.annotationContainer = null;
		this.quickButtonsContainer = null;

		try {
			if (domElement) {
				this.descriptionContainer = domElement.querySelector('#potree_description');
				if (!this.descriptionContainer) {
					this.descriptionContainer = document.createElement('div');
					this.descriptionContainer.id = 'potree_description';
					this.descriptionContainer.className = 'potree_info_text';
					domElement.appendChild(this.descriptionContainer);
				}

				this.annotationContainer = domElement.querySelector('#potree_annotation_container');
				if (!this.annotationContainer) {
					this.annotationContainer = document.createElement('div');
					this.annotationContainer.id = 'potree_annotation_container';
					this.annotationContainer.style.cssText = 'position: absolute; z-index: 100000; width: 100%; height: 100%; pointer-events: none;';
					domElement.appendChild(this.annotationContainer);
				}

				this.quickButtonsContainer = domElement.querySelector('#potree_quick_buttons');
				if (!this.quickButtonsContainer) {
					this.quickButtonsContainer = document.createElement('div');
					this.quickButtonsContainer.id = 'potree_quick_buttons';
					this.quickButtonsContainer.className = 'quick_buttons_container';
					domElement.appendChild(this.quickButtonsContainer);
				}
			}

		this.pointCloudLoadedCallback = args.onPointCloudLoaded || function () {};

		// if( /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ) {
		//	defaultSettings.navigation = "Orbit";
		// }

		this.server = null;

		this.fov = 60;
		this.isFlipYZ = false;
		this.useDEMCollisions = false;
		this.generateDEM = false;
		this.minNodeSize = 30;
		this.edlStrength = 1.0;
		this.edlRadius = 1.4;
		this.edlOpacity = 1.0;
		this.useEDL = false;
		this.description = "";

		// Per-viewer copy so classification visibility is UI state, not a process-global
		// mutation shared by every viewer instance.
		this.classifications = Object.fromEntries(
			Object.entries(ClassificationScheme.DEFAULT).map(([key, entry]) => [
				key,
				{ ...entry, color: entry.color.clone() },
			])
		);

		this.moveSpeed = 10;

		this.lengthUnit = LengthUnits.METER;
		this.lengthUnitDisplay = LengthUnits.METER;

		this.showBoundingBox = false;
		this.showAnnotations = true;
		this.freeze = false;
		this.clipTask = ClipTask.HIGHLIGHT;
		this.clipMethod = ClipMethod.INSIDE_ANY;

		this.elevationGradientRepeat = ElevationGradientRepeat.CLAMP;

		this.filterReturnNumberRange = [0, 7];
		this.filterNumberOfReturnsRange = [0, 7];
		this.filterGPSTimeRange = [-Infinity, Infinity];
		this.filterPointSourceIDRange = [0, 65535];

		this.potreeRenderer = null;
		this.edlRenderer = null;
		this.renderer = null;
		this.pRenderer = null;

		this.scene = null;
		this.sceneVR = null;
		this.overlay = null;
		this.overlayCamera = null;

		this.inputHandler = null;
		this.controls = null;

		this.clippingTool =  null;
		this.transformationTool = null;
		this.navigationCube = null;
		this.compass = null;
		
		this.skybox = null;
		this.clock = new THREE.Clock();
		this.background = null;

		this.initThree();

		if(args.noDragAndDrop){
			
		}else{
			this.initDragAndDrop();
		}

		if(typeof Stats !== "undefined"){
			this.stats = new Stats();
			this.stats.showPanel( 0 ); // 0: fps, 1: ms, 2: mb, 3+: custom
			document.body.appendChild( this.stats.dom );
		}

		{
			let canvas = this.renderer.domElement;
			this._onContextLost = (e: Event) => {
				if (this._isDestroyed) return;
				console.log(e);
				this.postMessage("WebGL context lost. \u2639");

				let gl = this.renderer.getContext();
				let error = gl?.getError();
				console.log(error);
			};
			canvas.addEventListener("webglcontextlost", this._onContextLost, false);
		}

		{
			this.overlay = new THREE.Scene();
			this.overlayCamera = new THREE.OrthographicCamera(
				0, 1,
				1, 0,
				-1000, 1000
			);
		}
		
		this.pRenderer = new Renderer(this.renderer);
		
		{
			let near = 2.5;
			let far = 10.0;
			
			this.shadowTestCam = new THREE.PerspectiveCamera(90, 1, near, far);
			this.shadowTestCam.position.set(3.50, -2.80, 8.561);
			this.shadowTestCam.lookAt(new THREE.Vector3(0, 0, 4.87));
		}
		

		let scene = new Scene(this.renderer);
		
		{ // create VR scene
			this.sceneVR = new THREE.Scene();

			// let texture = new THREE.TextureLoader().load(`${Potree.resourcePath}/images/vr_controller_help.jpg`);

			// let plane = new THREE.PlaneBufferGeometry(1, 1, 1, 1);
			// let infoMaterial = new THREE.MeshBasicMaterial({map: texture});
			// let infoNode = new THREE.Mesh(plane, infoMaterial);
			// infoNode.position.set(-0.5, 1, 0);
			// infoNode.scale.set(0.4, 0.3, 1);
			// infoNode.lookAt(0, 1, 0)
			// this.sceneVR.add(infoNode);
		}

		this.setScene(scene);

		{
			this.inputHandler = new InputHandler(this);
			this.inputHandler.setScene(this.scene);

			this.clippingTool = new ClippingTool(this);
			// Polygon clip volumes live in the clipping marker scene (screen-space
			// geometry), so it must be raycast for polygon selection.
			this.inputHandler.registerInteractiveScene(this.clippingTool.sceneMarker);
			this.transformationTool = new TransformationTool(this);
			this.navigationCube = new NavigationCube(this);
			this.navigationCube.visible = false;

			this.compass = new Compass(this);
			
			this.createControls();

			this.clippingTool.setScene(this.scene);
			
			let onPointcloudAdded = (e) => {
				// A different dataset owns the camera from here on.
				this.cancelCameraAnimation('scene_changed');
				if (this.scene.pointclouds.length === 1) {
					let speed = e.pointcloud.boundingBox.getSize(new THREE.Vector3()).length();
					speed = speed / 5;
					this.setMoveSpeed(speed);
				}
				this.dispatchEvent({ type: 'pointcloud_added', pointcloud: e.pointcloud });
				this.pointCloudLoadedCallback({ type: 'pointcloud_loaded', target: this, pointcloud: e.pointcloud });
			};

			let onVolumeRemoved = (e) => {
				this.inputHandler.unregisterSelectable?.(e.volume);
				this.inputHandler.deselect(e.volume);
			};

			const onPointcloudRemoved = (e) => {
				this.cancelCameraAnimation('scene_changed');
				this.hqRenderer?.removePointCloud?.(e.pointcloud);
				this.dispatchEvent({ type: 'pointcloud_removed', pointcloud: e.pointcloud });
			};

			// Scene objects that support canvas selection. Registering adds the
			// `select`/`deselect` listeners InputHandler picks by; removal clears
			// selection, outline and transform references.
			const selectableHandlers = [
				['volume_added', (e) => this.inputHandler.registerSelectable?.(e.volume)],
				['volume_removed', (e) => this.inputHandler.unregisterSelectable?.(e.volume)],
				['polygon_clip_volume_added', (e) => this.inputHandler.registerSelectable?.(e.volume)],
				['polygon_clip_volume_removed', (e) => this.inputHandler.unregisterSelectable?.(e.volume)],
				['measurement_added', (e) => this.inputHandler.registerSelectable?.(e.measurement)],
				['measurement_removed', (e) => this.inputHandler.unregisterSelectable?.(e.measurement)],
				['profile_added', (e) => this.inputHandler.registerSelectable?.(e.profile)],
				['profile_removed', (e) => this.inputHandler.unregisterSelectable?.(e.profile)],
			];

			// One stable bundle per viewer: a retained old Scene must not keep dispatching
			// into this viewer after it has been swapped out.
			const sceneListeners = [
				['pointcloud_added', onPointcloudAdded],
				['volume_removed', onVolumeRemoved],
				['pointcloud_removed', onPointcloudRemoved],
				...selectableHandlers,
			];
			const attachSceneListeners = (scene) => {
				for (const [type, handler] of sceneListeners) {
					if (!scene.hasEventListener(type, handler)) scene.addEventListener(type, handler);
				}
			};
			const detachSceneListeners = (scene) => {
				if (!scene?.removeEventListener) return;
				for (const [type, handler] of sceneListeners) scene.removeEventListener(type, handler);
			};
			this._detachSceneListeners = detachSceneListeners;

			const registerSceneSelectables = (scene) => {
				if (!scene) return;
				for (const volume of scene.volumes ?? []) this.inputHandler.registerSelectable?.(volume);
				for (const volume of scene.polygonClipVolumes ?? []) this.inputHandler.registerSelectable?.(volume);
				for (const measurement of scene.measurements ?? []) this.inputHandler.registerSelectable?.(measurement);
				for (const profile of scene.profiles ?? []) this.inputHandler.registerSelectable?.(profile);
			};
			const unregisterSceneSelectables = (scene) => {
				if (!scene) return;
				for (const volume of scene.volumes ?? []) this.inputHandler.unregisterSelectable?.(volume);
				for (const volume of scene.polygonClipVolumes ?? []) this.inputHandler.unregisterSelectable?.(volume);
				for (const measurement of scene.measurements ?? []) this.inputHandler.unregisterSelectable?.(measurement);
				for (const profile of scene.profiles ?? []) this.inputHandler.unregisterSelectable?.(profile);
			};

			this.addEventListener('scene_changed', (e) => {
				this.inputHandler.setScene(e.scene);
				this.clippingTool.setScene(this.scene);
				unregisterSceneSelectables(e.oldScene);
				detachSceneListeners(e.oldScene);
				this.hqRenderer?.reset?.();
				attachSceneListeners(e.scene);
				registerSceneSelectables(e.scene);
				this.transformationTool?.clearSelection?.();
			});

			attachSceneListeners(this.scene);
			registerSceneSelectables(this.scene);

			if (typeof document !== 'undefined') {
				this._onDeleteKeyDown = (event) => this.handleDeleteKeyDown(event);
				document.addEventListener('keydown', this._onDeleteKeyDown);
			}
		}

		{ // set defaults
			this.setFOV(60);
			this.setEDLEnabled(false);
			this.setEDLRadius(1.4);
			this.setEDLStrength(0.4);
			this.setEDLOpacity(1.0);
			this.setClipTask(ClipTask.HIGHLIGHT);
			this.setClipMethod(ClipMethod.INSIDE_ANY);
			this.setPointBudget(1*1000*1000);
			this.setShowBoundingBox(false);
			this.setFreeze(false);
			this.setControls(this.orbitControls);
			this.setBackground('gradient');

			this.scaleFactor = 1;

			this.loadSettingsFromURL();
		}

		// start rendering!
		if (args.useDefaultRenderLoop === undefined || args.useDefaultRenderLoop === true) {
			this.renderer.setAnimationLoop(this.loop.bind(this));
		}

		// (HMR roots belong to the embedding app; the Viewer never stores one.)
		this.loadGUI = this.loadGUI.bind(this);

		this.annotationTool = new AnnotationTool(this);
		this.measuringTool = new MeasuringTool(this);
		this.profileTool = new ProfileTool(this);
		this.volumeTool = new VolumeTool(this);
		this.screenBoxSelectTool = new ScreenBoxSelectTool(this);

		}catch(e){
			this.onCrash(e);
		}
	}

	onCrash(error){

		if (this.renderArea) {
			this.renderArea.replaceChildren();

			if (!this.renderArea.querySelector('#potree_failpage')) {
				const elFailPage = document.createElement('div');
				elFailPage.id = 'potree_failpage';
				elFailPage.className = 'potree_failpage';
				elFailPage.innerHTML = `
					<h1>Potree Encountered An Error</h1>
					<p>This may happen if your browser or graphics card is not supported.</p>
					<pre id="potree_error_console" style="width: 100%; height: 100%"></pre>
				`;
				const elError = elFailPage.querySelector('#potree_error_console');
				if (elError) elError.textContent = error.stack || String(error);
				this.renderArea.appendChild(elFailPage);
			}
		}

		throw error;
	}

	// ------------------------------------------------------------------------------------
	// Viewer API
	// ------------------------------------------------------------------------------------

	setScene (scene) {
		if (scene === this.scene) {
			return;
		}

		// End any live insertion before its canvas callbacks/drag point at the old
		// scene, then drop the drag reference so the next input event cannot mutate
		// an object that no longer belongs to the active scene.
		this.dispatchEvent({ type: 'cancel_insertions' });
		if (this.inputHandler) this.inputHandler.drag = null;

		let oldScene = this.scene;
		// The global visibility cache and LRU must not pin the retired scene's
		// clouds once the viewer no longer renders them. The scene itself stays
		// owned by the caller and can still be re-attached.
		for (const pointcloud of oldScene?.pointclouds ?? []) forgetPointcloud(pointcloud);
		markVisibilityDirty();
		this.scene = scene;

		this.dispatchEvent({
			type: 'scene_changed',
			oldScene: oldScene,
			scene: scene
		});

		{ // Annotations
			document.querySelectorAll('.annotation').forEach(el => el.remove());

			this.scene.annotations.traverse(annotation => {
				const dom = annotation.domElement?.[0] || annotation.domElement;
				if (dom && this.renderArea) {
					this.renderArea.appendChild(dom);
				}
			});

			if (!this.onAnnotationAdded) {
				this.onAnnotationAdded = e => {
					e.annotation.traverse(node => {
						const container = this.annotationContainer || this.renderArea?.querySelector("#potree_annotation_container");
						const dom = node.domElement?.[0] || node.domElement;
						if (container && dom) {
							container.appendChild(dom);
						}
						node.scene = this.scene;
					});
				};
			}

			if (oldScene) {
				oldScene.annotations.removeEventListener('annotation_added', this.onAnnotationAdded);
			}
			this.scene.annotations.addEventListener('annotation_added', this.onAnnotationAdded);
		}
	};

	/** The DOM subtree this viewer owns (its canvas container). */
	deleteOwnerRoot() {
		const canvas = this.renderer?.domElement;
		if (!canvas) return null;
		return canvas.closest?.('.potree_container') ?? this.renderArea ?? canvas;
	}

	/**
	 * One document keydown listener exists per Viewer; only the viewer whose
	 * canvas/container holds focus (or the event target) may act on Delete.
	 */
	ownsDeleteEvent(event) {
		const canvas = this.renderer?.domElement;
		const root = this.deleteOwnerRoot();
		if (!canvas || !root) return false;

		const contains = (element) => {
			if (!element) return false;
			return element === canvas || root.contains?.(element) === true;
		};

		const activeElement = typeof document !== 'undefined' ? document.activeElement : null;
		return contains(event?.target) || contains(activeElement);
	}

	/**
	 * Delete/Backspace guard: only the owning viewer, text entry and tool-owned
	 * insertions/drags keep the key; everything else deletes its own selection.
	 */
	handleDeleteKeyDown(event) {
		if (!event || (event.key !== 'Delete' && event.key !== 'Backspace')) return;
		if (this._isDestroyed) return;
		if (!this.ownsDeleteEvent(event)) return;

		const activeElement = typeof document !== 'undefined' ? document.activeElement : null;
		if (!canDeleteSelection(this.inputHandler, event.target, activeElement)) return;
		// Insertion tools disable navigation controls while they own the pointer.
		if (this.controls && this.controls.enabled === false) return;

		event.preventDefault();
		this.deleteSelection();
	}

	/**
	 * Removes the selected scene objects through their owning Scene API, reports
	 * each removal, then clears selection, outlines and the transformation gizmo.
	 */
	deleteSelection(): Array<Volume | PolygonClipVolume | Profile | Measure | ClipVolume | Annotation> {
		const handler = this.inputHandler;
		if (!handler || !this.scene) return [];

		const selection = Array.isArray(handler.selection) ? [...handler.selection] : [];
		const removed = [];

		for (const object of selection) {
			let didRemove = false;

			if (object instanceof Volume) {
				this.scene.removeVolume(object);
				didRemove = !this.scene.volumes.includes(object);
			} else if (object instanceof PolygonClipVolume) {
				this.scene.removePolygonClipVolume(object);
				// ClippingTool only detaches polygons from its volume scene; the
				// marker scene owns the rendered node.
				object.removeFromParent?.();
				didRemove = !this.scene.polygonClipVolumes.includes(object) && object.parent == null;
			} else if (object instanceof Profile) {
				this.scene.removeProfile(object);
				didRemove = !this.scene.profiles.includes(object);
			} else if (object instanceof Measure) {
				this.scene.removeMeasurement(object);
				didRemove = !this.scene.measurements.includes(object);
			} else if (object instanceof ClipVolume) {
				object.removeFromParent?.();
				didRemove = object.parent == null;
			} else if (this.scene.annotations?.children?.includes(object)) {
				this.scene.removeAnnotation(object);
				didRemove = !this.scene.annotations.children.includes(object);
			}

			if (didRemove) {
				removed.push(object);
				this.dispatchEvent({ type: 'object_removed', object });
			}
		}

		handler.deselectAll();
		this.transformationTool?.deactivate?.();
		return removed;
	}

	setControls(controls){
		if (controls !== this.controls) {
			this.cancelCameraAnimation('controls_changed');
			if (this.controls === this.cesiumControls && controls !== this.cesiumControls) {
				this.cesiumControls?.destroy();
				this.cesiumControls = null;
				this.inputHandler?.setCesiumMode?.(null);
			}
			if (this.controls) {
				this.controls.enabled = false;
				this.inputHandler.removeInputListener(this.controls);
			}

			this.controls = controls;
			this.controls.enabled = true;
			this.inputHandler.addInputListener(this.controls);

			this.dispatchEvent({ type: 'controls_changed', controls });
		}
	}

	getControls () {

		if(this.renderer.xr.isPresenting){
			return this.vrControls;
		}else{
			return this.controls;
		}
		
	}

	getMinNodeSize () {
		return this.minNodeSize;
	};

	setMinNodeSize (value) {
		if (this.minNodeSize !== value) {
			this.minNodeSize = value;
			this.dispatchEvent({'type': 'minnodesize_changed', 'viewer': this});
		}
	};

	getBackground () {
		return this.background;
	}

	setBackground(bg){
		if (this.background === bg) {
			return;
		}

		if(bg === "skybox"){
			this.skybox = Utils.loadSkybox(resolveResourceUrl('textures/skybox2/'));
		}

		this.background = bg;
		this.store.setState({ background: bg });
		this.dispatchEvent({'type': 'background_changed', 'viewer': this});
	}

	setDescription (value) {
		this.description = value;
		const el = this.descriptionContainer || this.renderArea?.querySelector('#potree_description');
		if (el) {
			el.innerHTML = value;
		}
	}

	getDescription(){
		return this.description;
	}

	setShowBoundingBox (value) {
		if (this.showBoundingBox !== value) {
			this.showBoundingBox = value;
			this.dispatchEvent({'type': 'show_boundingbox_changed', 'viewer': this});
		}
	};

	getShowBoundingBox () {
		return this.showBoundingBox;
	};

	setMoveSpeed (value) {
		if (this.moveSpeed !== value) {
			this.moveSpeed = value;
			this.dispatchEvent({'type': 'move_speed_changed', 'viewer': this, 'speed': value});
		}
	};

	getMoveSpeed () {
		return this.moveSpeed;
	};

	setWeightClassification (w) {
		for (let i = 0; i < this.scene.pointclouds.length; i++) {
			this.scene.pointclouds[i].material.weightClassification = w;
			this.dispatchEvent({'type': 'attribute_weights_changed' + i, 'viewer': this});
		}
	};

	setFreeze (value) {
		value = Boolean(value);
		if (this.freeze !== value) {
			this.freeze = value;
			this.dispatchEvent({'type': 'freeze_changed', 'viewer': this});
		}
	};

	getFreeze () {
		return this.freeze;
	};

	getClipTask(){
		return this.clipTask;
	}

	getClipMethod(){
		return this.clipMethod;
	}

	setClipTask(value){
		if(this.clipTask !== value){

			this.clipTask = value;
			// SHOW_INSIDE changes which nodes are visible, not just their pixels.
			markVisibilityDirty();

			this.dispatchEvent({
				type: "cliptask_changed",
				viewer: this});
		}
	}

	setClipMethod(value){
		if(this.clipMethod !== value){

			this.clipMethod = value;
			markVisibilityDirty();

			this.dispatchEvent({
				type: "clipmethod_changed",
				viewer: this});
		}
	}

	setElevationGradientRepeat(value){
		if(this.elevationGradientRepeat !== value){

			this.elevationGradientRepeat = value;

			this.dispatchEvent({
				type: "elevation_gradient_repeat_changed", 
				viewer: this});
		}
	}

	setPointBudget (value) {
		if (runtime.pointBudget !== value) {
			runtime.pointBudget = parseInt(value);
			this.store.setState({ pointBudget: parseInt(value) });
			this.dispatchEvent({'type': 'point_budget_changed', 'viewer': this});
		}
	};

	getPointBudget () {
		return runtime.pointBudget;
	};

	// `loadSettingsFromURL()` calls these for the documented query parameters
	// (`?pointSize`, `?material`, `?pointSizing`, `?quality`, `?opacity`). They
	// were never implemented, so any of those parameters threw a TypeError
	// inside the constructor. Each one applies to every cloud currently in the
	// scene; clouds attached later keep their own defaults.
	setPointSize (size) {
		const value = Number(size);
		if (!Number.isFinite(value)) return;
		for (const pointcloud of this.scene.pointclouds) {
			pointcloud.material.size = value;
		}
		this.dispatchEvent({'type': 'point_size_changed', 'viewer': this});
	};

	setPointSizing (sizing) {
		const map = {
			fixed: PointSizeType.FIXED,
			attenuated: PointSizeType.ATTENUATED,
			adaptive: PointSizeType.ADAPTIVE,
		};
		const type = map[String(sizing).trim().toLowerCase()];
		if (type === undefined) return;
		for (const pointcloud of this.scene.pointclouds) {
			pointcloud.material.pointSizeType = type;
		}
		this.dispatchEvent({'type': 'point_sizing_changed', 'viewer': this});
	};

	setOpacity (opacity) {
		const value = Number(opacity);
		if (!Number.isFinite(value)) return;
		for (const pointcloud of this.scene.pointclouds) {
			pointcloud.material.opacity = Math.min(1, Math.max(0, value));
		}
		this.dispatchEvent({'type': 'opacity_changed', 'viewer': this});
	};

	setMaterial (kind) {
		// Colour modes are attribute names in this renderer; resolve each kind
		// against the attributes the dataset actually carries.
		const aliases = {
			rgb: ['rgba', 'rgb'],
			rgba: ['rgba', 'rgb'],
			elevation: ['elevation'],
			height: ['elevation'],
			intensity: ['intensity'],
			'intensity gradient': ['intensity'],
			classification: ['classification'],
			'return number': ['return number', 'returnNumber', 'returns'],
			returnnumber: ['return number', 'returnNumber', 'returns'],
			source: ['source', 'sourceId', 'point source id', 'pointSourceId'],
			'gps time': ['gps-time', 'gps time', 'gpsTime'],
			gpstime: ['gps-time', 'gps time', 'gpsTime'],
			normals: ['normal', 'normal_oct16', 'normal_spheremapped', 'normal_floats', 'normalx'],
			normal: ['normal', 'normal_oct16', 'normal_spheremapped', 'normal_floats', 'normalx'],
			phong: ['normal'],
			indices: ['indices'],
			composite: ['rgba', 'rgb'],
		};
		const wanted = aliases[String(kind).trim().toLowerCase()];
		if (!wanted) return;
		for (const pointcloud of this.scene.pointclouds) {
			const attributes = pointcloud.pcoGeometry?.pointAttributes?.attributes;
			if (!Array.isArray(attributes)) continue;
			const available = attributes.map((attribute) => String(attribute.name).toLowerCase());
			for (const name of wanted) {
				const lower = name.toLowerCase();
				// Legacy source names resolve to the renderer's `normal` / `gps-time` attribute.
				const target = ['normalx', 'normal_oct16', 'normal_spheremapped', 'normal_floats'].includes(lower)
					? 'normal'
					: lower === 'gpstime' ? 'gps-time' : name;
				if (available.includes(lower) || available.includes(target)) {
					pointcloud.material.activeAttributeName = target;
					break;
				}
			}
		}
		this.dispatchEvent({'type': 'material_changed', 'viewer': this});
	};

	setQuality (quality) {
		const value = String(quality).trim().toLowerCase();
		this.useHQ = value === 'splats' || value === 'splat' || value === 'hq';
		if (!this.useHQ && this.hqRenderer) {
			this.hqRenderer.dispose();
			this.hqRenderer = null;
		}
		this.dispatchEvent({'type': 'quality_changed', 'viewer': this});
	};

	setShowAnnotations (value) {
		if (this.showAnnotations !== value) {
			this.showAnnotations = value;
			this.dispatchEvent({'type': 'show_annotations_changed', 'viewer': this});
		}
	}

	getShowAnnotations () {
		return this.showAnnotations;
	}
	
	setDEMCollisionsEnabled(value){
		if(this.useDEMCollisions !== value){
			this.useDEMCollisions = value;
			this.dispatchEvent({'type': 'use_demcollisions_changed', 'viewer': this});
		};
	};

	getDEMCollisionsEnabled () {
		return this.useDEMCollisions;
	};

	setEDLEnabled (value) {
		value = Boolean(value) && Features.SHADER_EDL.isSupported();

		if (this.useEDL !== value) {
			this.useEDL = value;
			if (!value && this.edlRenderer) {
				this.edlRenderer.dispose?.();
				this.edlRenderer = null;
			}
			this.store.setState({ edlEnabled: value });
			this.dispatchEvent({'type': 'use_edl_changed', 'viewer': this});
		}
	};

	getEDLEnabled () {
		return this.useEDL;
	};

	setEDLRadius (value) {
		if (this.edlRadius !== value) {
			this.edlRadius = value;
			this.dispatchEvent({'type': 'edl_radius_changed', 'viewer': this});
		}
	};

	getEDLRadius () {
		return this.edlRadius;
	};

	setEDLStrength (value) {
		if (this.edlStrength !== value) {
			this.edlStrength = value;
			this.dispatchEvent({'type': 'edl_strength_changed', 'viewer': this});
		}
	};

	getEDLStrength () {
		return this.edlStrength;
	};

	setEDLOpacity (value) {
		if (this.edlOpacity !== value) {
			this.edlOpacity = value;
			this.dispatchEvent({'type': 'edl_opacity_changed', 'viewer': this});
		}
	};

	getEDLOpacity () {
		return this.edlOpacity;
	};

	setFOV (value) {
		if (this.fov !== value) {
			this.fov = value;
			this.store.setState({ fov: value });
			this.dispatchEvent({'type': 'fov_changed', 'viewer': this});
		}
	};

	getFOV () {
		return this.fov;
	};

	disableAnnotations () {
		this.scene.annotations.traverse(annotation => {
			const dom = annotation.domElement?.[0] || annotation.domElement;
			if (dom?.style) {
				dom.style.pointerEvents = 'none';
			}
		});
	};

	enableAnnotations () {
		this.scene.annotations.traverse(annotation => {
			const dom = annotation.domElement?.[0] || annotation.domElement;
			if (dom?.style) {
				dom.style.pointerEvents = 'auto';
			}
		});
	}

	setClassifications(classifications){
		this.classifications = classifications;
		this._classificationVersion++;

		this.dispatchEvent({'type': 'classifications_changed', 'viewer': this});
	}

	setClassificationVisibility (key, value) {
		if (!this.classifications[key]) {
			this.classifications[key] = {visible: value, name: 'no name'};
			this._classificationVersion++;
			this.dispatchEvent({'type': 'classification_visibility_changed', 'viewer': this});
		} else if (this.classifications[key].visible !== value) {
			this.classifications[key].visible = value;
			this._classificationVersion++;
			this.dispatchEvent({'type': 'classification_visibility_changed', 'viewer': this});
		}
	}

	toggleAllClassificationsVisibility(){

		let numVisible = 0;
		let numItems = 0;
		for(const key of Object.keys(this.classifications)){
			if(this.classifications[key].visible){
				numVisible++;
			}
			numItems++;
		}

		let visible = true;
		if(numVisible === numItems){
			visible = false;
		}

		let somethingChanged = false;

		for(const key of Object.keys(this.classifications)){
			if(this.classifications[key].visible !== visible){
				this.classifications[key].visible = visible;
				somethingChanged = true;
			}
		}

		if(somethingChanged){
			this._classificationVersion++;
			this.dispatchEvent({'type': 'classification_visibility_changed', 'viewer': this});
		}
	}

	setFilterReturnNumberRange(from, to){
		this.filterReturnNumberRange = [from, to];
		this.dispatchEvent({'type': 'filter_return_number_range_changed', 'viewer': this});
	}

	setFilterNumberOfReturnsRange(from, to){
		this.filterNumberOfReturnsRange = [from, to];
		this.dispatchEvent({'type': 'filter_number_of_returns_range_changed', 'viewer': this});
	}

	setFilterGPSTimeRange(from, to){
		this.filterGPSTimeRange = [from, to];
		this.dispatchEvent({'type': 'filter_gps_time_range_changed', 'viewer': this});
	}

	setFilterPointSourceIDRange(from, to){
		this.filterPointSourceIDRange = [from, to]
		this.dispatchEvent({'type': 'filter_point_source_id_range_changed', 'viewer': this});
	}

	setLengthUnit (value) {
		switch (value) {
			case 'm':
				this.lengthUnit = LengthUnits.METER;
				this.lengthUnitDisplay = LengthUnits.METER;
				break;
			case 'ft':
				this.lengthUnit = LengthUnits.FEET;
				this.lengthUnitDisplay = LengthUnits.FEET;
				break;
			case 'ft (US)':
				this.lengthUnit = LengthUnits.FEET_US;
				this.lengthUnitDisplay = LengthUnits.FEET_US;
				break;
			case 'in':
				this.lengthUnit = LengthUnits.INCH;
				this.lengthUnitDisplay = LengthUnits.INCH;
				break;
		}

		this.dispatchEvent({ 'type': 'length_unit_changed', 'viewer': this, value: value});
	};

	setLengthUnitAndDisplayUnit(lengthUnitValue, lengthUnitDisplayValue) {
		switch (lengthUnitValue) {
			case 'm':
				this.lengthUnit = LengthUnits.METER;
				break;
			case 'ft':
				this.lengthUnit = LengthUnits.FEET;
				break;
			case 'ft (US)':
				this.lengthUnit = LengthUnits.FEET_US;
				break;
			case 'in':
				this.lengthUnit = LengthUnits.INCH;
				break;
		}

		switch (lengthUnitDisplayValue) {
			case 'm':
				this.lengthUnitDisplay = LengthUnits.METER;
				break;
			case 'ft':
				this.lengthUnitDisplay = LengthUnits.FEET;
				break;
			case 'ft (US)':
				this.lengthUnitDisplay = LengthUnits.FEET_US;
				break;
			case 'in':
				this.lengthUnitDisplay = LengthUnits.INCH;
				break;
		}

		this.dispatchEvent({ 'type': 'length_unit_changed', 'viewer': this, value: lengthUnitValue });
	};

	/** Current fly-to lifecycle: running/cancelled/completed and the last reason. */
	getCameraAnimationState() {
		return { ...this._cameraAnimationState };
	};

	isCameraAnimationRunning() {
		return this._cameraAnimation !== null;
	};

	/**
	 * Stops the active fly-to without moving the camera further. Idempotent.
	 * Returns whether an animation was running. `reason` is reported in the
	 * `focusing_cancelled` event and in `getCameraAnimationState()`.
	 */
	cancelCameraAnimation(reason = 'cancelled') {
		const animation = this._cameraAnimation;
		if (!animation) return false;

		this._cameraAnimation = null;
		animation.tween?.stop?.();
		TWEEN.remove(animation.tween);
		this._detachCameraAnimationInput?.();
		this._detachCameraAnimationInput = null;
		this._cameraAnimationState = {
			running: false,
			cancelled: true,
			completed: false,
			reason,
		};
		this.dispatchEvent({ type: 'focusing_cancelled', target: this, reason });
		return true;
	};

	/** User camera input (drag/wheel/touch/key) cancels a fly-to, not a tool action. */
	_attachCameraAnimationInputCancel() {
		const inputHandler = this.inputHandler;
		const controls = this.getControls?.();
		const cancel = () => { this.cancelCameraAnimation('input'); };
		const controlEvents = ['start', 'drag', 'mousewheel', 'dblclick', 'touchstart', 'touchmove'];
		const inputEvents = ['keydown'];
		const attached: [any, string][] = [];
		const attach = (target, events) => {
			if (!target?.addEventListener) return;
			for (const type of events) {
				target.addEventListener(type, cancel);
				attached.push([target, type]);
			}
		};

		attach(controls, controlEvents);
		attach(inputHandler, inputEvents);

		return () => {
			for (const [target, type] of attached) target.removeEventListener(type, cancel);
		};
	};

	_finishCameraAnimation(tween) {
		const animation = this._cameraAnimation;
		if (tween && animation?.tween !== tween) return;
		if (!tween && !this._cameraAnimationState.running) return;

		this._cameraAnimation = null;
		this._detachCameraAnimationInput?.();
		this._detachCameraAnimationInput = null;
		this._cameraAnimationState = {
			running: false,
			cancelled: false,
			completed: true,
			reason: 'completed',
		};
		// A preset/fit replaced the Cesium-owned camera; push the final pose back
		// so the next Cesium frame does not undo it.
		this.cesiumControls?.syncToCesium?.();
		this.dispatchEvent({ type: 'focusing_finished', target: this });
	};

	zoomTo(node, factor, animationDuration = 0){
		if (!node || this._isDestroyed) return;

		// New fly-to supersedes the old one instead of stacking tweens.
		this.cancelCameraAnimation('superseded');

		let view = this.scene.view;

		let camera = this.scene.cameraP.clone();
		camera.rotation.copy(this.scene.cameraP.rotation);
		camera.rotation.order = "ZXY";
		camera.rotation.x = Math.PI / 2 + view.pitch;
		camera.rotation.z = view.yaw;
		camera.updateMatrix();
		camera.updateMatrixWorld();
		camera.zoomTo(node, factor);

		let bs;
		if (node.boundingSphere) {
			bs = node.boundingSphere;
		} else if (node.geometry && node.geometry.boundingSphere) {
			bs = node.geometry.boundingSphere;
		} else {
			bs = node.boundingBox.getBoundingSphere(new THREE.Sphere());
		}
		bs = bs.clone().applyMatrix4(node.matrixWorld);

		let startPosition = view.position.clone();
		let endPosition = camera.position.clone();
		let startTarget = view.getPivot();
		let endTarget = bs.center.clone();

		// Orthographic scale is view.radius (frustum [-r, r] x [-r/aspect, r/aspect]);
		// the perspective clone's sphere-fit distance is the wrong lever there.
		if (this.scene.cameraMode === CameraMode.ORTHOGRAPHIC) {
			const aspect = Math.max(1e-6, this.scene.cameraP.aspect || 1);
			const radius = Math.max(1e-6, bs.radius * factor) * Math.max(1, aspect);
			endTarget = bs.center.clone();
			endPosition = endTarget.clone().sub(view.direction.multiplyScalar(radius));
		}

		this._cameraAnimationState = {
			running: true,
			cancelled: false,
			completed: false,
			reason: null,
		};
		this.dispatchEvent({ type: 'focusing_started', target: this });

		if (!(animationDuration > 0)) {
			view.position.copy(endPosition);
			view.lookAt(endTarget);
			this._finishCameraAnimation(null);
			return;
		}

		let easing = TWEEN.Easing.Quartic.Out;
		const progress = { x: 0 };
		const tween = new TWEEN.Tween(progress)
			.to({ x: 1 }, animationDuration)
			.easing(easing);

		tween.onUpdate(() => {
			const t = progress.x;
			view.position.set(
				startPosition.x + (endPosition.x - startPosition.x) * t,
				startPosition.y + (endPosition.y - startPosition.y) * t,
				startPosition.z + (endPosition.z - startPosition.z) * t
			);
			view.lookAt(
				startTarget.x + (endTarget.x - startTarget.x) * t,
				startTarget.y + (endTarget.y - startTarget.y) * t,
				startTarget.z + (endTarget.z - startTarget.z) * t
			);
		});
		tween.onComplete(() => {
			view.position.copy(endPosition);
			view.lookAt(endTarget);
			this._finishCameraAnimation(tween);
		});

		this._cameraAnimation = { tween, progress };
		this._detachCameraAnimationInput = this._attachCameraAnimationInputCancel();
		tween.start();
	};

	moveToGpsTimeVicinity(time){
		const result = Utils.findClosestGpsTime(time, this);

		if (!result?.node.pointcloud) {
			return;
		}

		const box  = result.node.pointcloud.deepestNodeAt(result.position).getBoundingBox();
		const diameter = box.min.distanceTo(box.max);

		const camera = this.scene.getActiveCamera();
		const offset = camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(diameter);
		const newCamPos = result.position.clone().sub(offset);

		this.scene.view.position.copy(newCamPos);
		this.scene.view.lookAt(result.position);
	}

	showAbout () {
		const el = this.renderArea?.querySelector('#about-panel');
		if (el) {
			el.style.display = el.style.display === 'none' ? 'block' : 'none';
		}
	};

	getBoundingBox (pointclouds: PointCloudOctree[] = this.scene.pointclouds): THREE.Box3 {
		return this.scene.getBoundingBox(pointclouds);
	};

	getGpsTimeExtent(){
		const range = [Infinity, -Infinity];

		for(const pointcloud of this.scene.pointclouds){
			const attributes = pointcloud.pcoGeometry.pointAttributes.attributes;
			const aGpsTime = attributes.find(a => a.name === "gps-time");

			if(aGpsTime){
				range[0] = Math.min(range[0], aGpsTime.range[0]);
				range[1] = Math.max(range[1], aGpsTime.range[1]);
			}
		}

		return range;
	}

	fitToScreen (factor = 1, animationDuration = 0) {
		let box = this.getBoundingBox(this.scene.pointclouds);

		let node = new THREE.Object3D();
		node.boundingBox = box;

		this.zoomTo(node, factor, animationDuration);
		this.controls.stop();
	};

	toggleNavigationCube() {
		this.navigationCube.visible = !this.navigationCube.visible;
	}

	setView(view) {
		if(!view) return;

		switch(view) {
			case "F":
				this.setFrontView();
				break;
			case "B":
				this.setBackView();
				break;
			case "L":
				this.setLeftView();
				break;
			case "R":
				this.setRightView();
				break;
			case "U":
				this.setTopView();
				break;
			case "D":
				this.setBottomView();
				break;
		}
	}
	
	setTopView(){
		this.scene.view.yaw = 0;
		this.scene.view.pitch = -Math.PI / 2;

		this.fitToScreen();
	};
	
	setBottomView(){
		this.scene.view.yaw = -Math.PI;
		this.scene.view.pitch = Math.PI / 2;
		
		this.fitToScreen();
	};

	setFrontView(){
		this.scene.view.yaw = 0;
		this.scene.view.pitch = 0;

		this.fitToScreen();
	};
	
	setBackView(){
		this.scene.view.yaw = Math.PI;
		this.scene.view.pitch = 0;
		
		this.fitToScreen();
	};

	setLeftView(){
		this.scene.view.yaw = -Math.PI / 2;
		this.scene.view.pitch = 0;

		this.fitToScreen();
	};

	setRightView () {
		this.scene.view.yaw = Math.PI / 2;
		this.scene.view.pitch = 0;

		this.fitToScreen();
	};

	flipYZ () {
		this.isFlipYZ = !this.isFlipYZ;

		// TODO flipyz
		console.log('TODO');
	}
	
	setCameraMode(mode){
		this.cancelCameraAnimation('camera_mode_changed');
		this.scene.cameraMode = mode;

		for(let pointcloud of this.scene.pointclouds) {
			pointcloud.material.useOrthographicCamera = mode == CameraMode.ORTHOGRAPHIC;
		}

		this.store.setState({ cameraMode: mode === CameraMode.PERSPECTIVE ? 'perspective' : 'orthographic' });
		this.dispatchEvent({ type: 'camera_changed', viewer: this });
	}

	getProjection(){
		const pointcloud = this.scene.pointclouds[0];

		if(pointcloud){
			return pointcloud.projection;
		}else{
			return null;
		}
	}

	async loadProject(url){

		const response = await fetch(url);
	
		const text = await response.text();
		const json = JSON5.parse(text);
		// const json = JSON.parse(text);

		if(json.type === "Potree"){
			loadProject(this, json);
		}
	}

	saveProject(){
		return saveProject(this);
	}
	
	loadSettingsFromURL(){
		if(Utils.getParameterByName("pointSize")){
			this.setPointSize(parseFloat(Utils.getParameterByName("pointSize")));
		}
		
		if(Utils.getParameterByName("FOV")){
			this.setFOV(parseFloat(Utils.getParameterByName("FOV")));
		}
		
		if(Utils.getParameterByName("opacity")){
			this.setOpacity(parseFloat(Utils.getParameterByName("opacity")));
		}
		
		if(Utils.getParameterByName("edlEnabled")){
			let enabled = Utils.getParameterByName("edlEnabled") === "true";
			this.setEDLEnabled(enabled);
		}

		if (Utils.getParameterByName('edlRadius')) {
			this.setEDLRadius(parseFloat(Utils.getParameterByName('edlRadius')));
		}

		if (Utils.getParameterByName('edlStrength')) {
			this.setEDLStrength(parseFloat(Utils.getParameterByName('edlStrength')));
		}

		if (Utils.getParameterByName('pointBudget')) {
			this.setPointBudget(parseFloat(Utils.getParameterByName('pointBudget')));
		}

		if (Utils.getParameterByName('showBoundingBox')) {
			let enabled = Utils.getParameterByName('showBoundingBox') === 'true';
			if (enabled) {
				this.setShowBoundingBox(true);
			} else {
				this.setShowBoundingBox(false);
			}
		}

		if (Utils.getParameterByName('material')) {
			let material = Utils.getParameterByName('material');
			this.setMaterial(material);
		}

		if (Utils.getParameterByName('pointSizing')) {
			let sizing = Utils.getParameterByName('pointSizing');
			this.setPointSizing(sizing);
		}

		if (Utils.getParameterByName('quality')) {
			let quality = Utils.getParameterByName('quality');
			this.setQuality(quality);
		}

		if (Utils.getParameterByName('position')) {
			let value = Utils.getParameterByName('position');
			value = value.replace('[', '').replace(']', '');
			let tokens = value.split(';');
			let x = parseFloat(tokens[0]);
			let y = parseFloat(tokens[1]);
			let z = parseFloat(tokens[2]);

			this.scene.view.position.set(x, y, z);
		}

		if (Utils.getParameterByName('target')) {
			let value = Utils.getParameterByName('target');
			value = value.replace('[', '').replace(']', '');
			let tokens = value.split(';');
			let x = parseFloat(tokens[0]);
			let y = parseFloat(tokens[1]);
			let z = parseFloat(tokens[2]);

			this.scene.view.lookAt(new THREE.Vector3(x, y, z));
		}

		if (Utils.getParameterByName('background')) {
			let value = Utils.getParameterByName('background');
			this.setBackground(value);
		}

		// if(Utils.getParameterByName("elevationRange")){
		//	let value = Utils.getParameterByName("elevationRange");
		//	value = value.replace("[", "").replace("]", "");
		//	let tokens = value.split(";");
		//	let x = parseFloat(tokens[0]);
		//	let y = parseFloat(tokens[1]);
		//
		//	this.setElevationRange(x, y);
		//	//this.scene.view.target.set(x, y, z);
		// }
	};

	// ------------------------------------------------------------------------------------
	// Viewer Internals
	// ------------------------------------------------------------------------------------

	createControls () {
		{ // create FIRST PERSON CONTROLS
			this.fpControls = new FirstPersonControls(this);
			this.fpControls.enabled = false;
			this.fpControls.addEventListener('start', this.disableAnnotations.bind(this));
			this.fpControls.addEventListener('end', this.enableAnnotations.bind(this));
		}

		// { // create GEO CONTROLS
		//	this.geoControls = new GeoControls(this.scene.camera, this.renderer.domElement);
		//	this.geoControls.enabled = false;
		//	this.geoControls.addEventListener("start", this.disableAnnotations.bind(this));
		//	this.geoControls.addEventListener("end", this.enableAnnotations.bind(this));
		//	this.geoControls.addEventListener("move_speed_changed", (event) => {
		//		this.setMoveSpeed(this.geoControls.moveSpeed);
		//	});
		// }

		{ // create ORBIT CONTROLS
			this.orbitControls = new OrbitControls(this);
			this.orbitControls.enabled = false;
			this.orbitControls.addEventListener('start', this.disableAnnotations.bind(this));
			this.orbitControls.addEventListener('end', this.enableAnnotations.bind(this));
		}

		{ // create EARTH CONTROLS
			this.earthControls = new EarthControls(this);
			this.earthControls.enabled = false;
			this.earthControls.addEventListener('start', this.disableAnnotations.bind(this));
			this.earthControls.addEventListener('end', this.enableAnnotations.bind(this));
		}

		{ // create DEVICE ORIENTATION CONTROLS
			this.deviceControls = new DeviceOrientationControls(this);
			this.deviceControls.enabled = false;
			this.deviceControls.addEventListener('start', this.disableAnnotations.bind(this));
			this.deviceControls.addEventListener('end', this.enableAnnotations.bind(this));
		}

		{ // create VR CONTROLS
			this.vrControls = new VRControls(this);
			this.vrControls.enabled = false;
			this.vrControls.addEventListener('start', this.disableAnnotations.bind(this));
			this.vrControls.addEventListener('end', this.enableAnnotations.bind(this));
		}


	};

	toggleSidebar () {
		// Legacy API compatibility: toggle the floating layers drawer instead of
		// reserving canvas width. The render area is never resized.
		const open = this.store.getState().activePanel !== 'layers';
		this.store.setState({
			activePanel: open ? 'layers' : null,
			layersTab: this.store.getState().layersTab || 'scene',
		});
	};

	toggleMap () {
		if (this.mapView) {
			this.mapView.toggle();
		}
	};

	onGUILoaded(callback: () => void): void {
		if(this.guiLoaded){
			callback();
		}else{
			this.guiLoadTasks.push(callback);
		}
	}

	promiseGuiLoaded(): Promise<void> {
		return new Promise( resolve => {
			if(this.guiLoaded){
				resolve();
			}else{
				this.guiLoadTasks.push(resolve);
			}
		});
	}

	/**
	 * Attach a Cesium viewer for camera-driven navigation.
	 *
	 * `cesiumLib` is injected (no `window.Cesium`). `options` is the only place
	 * a CRS may be overridden; passing none uses `projection` exactly as given.
	 * Returns the created controls, or `null` when the Viewer is destroyed.
	 */
	setCesiumViewer(cesiumViewer, projection, cesiumLib?, options: CesiumProjectionOptions = {}): CesiumControls | null {
		if (this._isDestroyed) return null;

		this.cancelCameraAnimation('cesium_handoff');

		// Re-attaching must not leak the previous controller/listeners.
		if (this.cesiumControls) {
			this.cesiumControls.destroy();
			this.cesiumControls = null;
		}

		const resolvedProjection = this._resolveCesiumProjection(projection, options);

		const controls = new CesiumControls(this, cesiumViewer, resolvedProjection, cesiumLib);
		this.cesiumControls = controls;
		controls.setScene(this.scene);

		// Switch to Cesium controls
		this.setControls(controls);

		// Make Potree canvas transparent to pointer events so Cesium receives mouse/touch navigation
		if (this.renderer?.domElement) {
			this.renderer.domElement.style.pointerEvents = 'none';
		}

		// Link InputHandler to CesiumControls for tool <-> SSC toggling
		if (this.inputHandler) {
			this.inputHandler.setCesiumMode(controls);
		}

		// Make Potree background transparent to see Cesium globe behind
		this.setBackground(null);
		if (this.renderer) {
			this.renderer.setClearColor(0x000000, 0);
		}

		return controls;
	}

	_resolveCesiumProjection(projection, options: CesiumProjectionOptions = {}) {
		if (!options || (!options.sceneCRS && options.utmZone == null)) {
			return projection;
		}

		let crs = options.sceneCRS;
		if (!crs) {
			if (!options.datum) {
				throw new TypeError(
					'Viewer.setCesiumViewer: options.datum is required with utmZone; ' +
					'pass options.sceneCRS for full EPSG/datum control'
				);
			}
			const zone = Math.floor(options.utmZone!);
			if (!(zone >= 1 && zone <= 60)) {
				throw new RangeError(`Viewer.setCesiumViewer: invalid UTM zone ${options.utmZone}`);
			}
			crs = `+proj=utm +zone=${zone}${options.south ? ' +south' : ''} +datum=${options.datum} +units=m +no_defs`;
		}

		const transformer = proj4('EPSG:4326', crs);
		return {
			toMap: projection.toMap,
			toScene: {
				forward(lonlat) {
					return transformer.forward(lonlat);
				},
			},
		};
	}

	/**
	 * Idempotent, complete teardown: render loop, DOM/window listeners, WebGL
	 * context, scene resources, Cesium controls, profile window, store listeners
	 * and the Viewer-owned DOM subtree.
	 */
	destroy() {
		if (this._isDestroyed) return;
		this._isDestroyed = true;

		// Ends the active fly-to before the camera/scene it writes to is released.
		this.cancelCameraAnimation('destroy');

		// Tools still hold canvas listeners and a drag on the scene about to be
		// released; end them before teardown.
		this.dispatchEvent({ type: 'cancel_insertions' });
		if (this.inputHandler) this.inputHandler.drag = null;

		this._detachSceneListeners?.(this.scene);
		this._detachSceneListeners = null;

		if (this._onDeleteKeyDown && typeof document !== 'undefined') {
			document.removeEventListener('keydown', this._onDeleteKeyDown);
			this._onDeleteKeyDown = null;
		}

		if (this.renderer?.setAnimationLoop) {
			this.renderer.setAnimationLoop(null);
		}

		if (this._resizeObserver) {
			this._resizeObserver.disconnect();
			this._resizeObserver = null;
		}

		if (this._dragAndDropCleanup) {
			this._dragAndDropCleanup();
			this._dragAndDropCleanup = null;
		}

		const canvas = this.renderer?.domElement;
		if (canvas) {
			if (this._onCanvasMouseDown) {
				canvas.removeEventListener('mousedown', this._onCanvasMouseDown);
				this._onCanvasMouseDown = null;
			}
			if (this._onContextLost) {
				canvas.removeEventListener('webglcontextlost', this._onContextLost);
				this._onContextLost = null;
			}
		}

		if (this.cesiumControls) {
			try {
				this.cesiumControls.destroy();
			} catch (err) {
				console.warn('Potree: Cesium controls cleanup failed', err);
			}
			this.cesiumControls = null;
		}

		if (this.deviceControls) {
			try {
				this.deviceControls.dispose();
			} catch (err) {
				console.warn('Potree: device orientation cleanup failed', err);
			}
			this.deviceControls = null;
		}

		if (this.controls) {
			try {
				this.controls.enabled = false;
				this.inputHandler?.removeInputListener?.(this.controls);
			} catch (err) {
				console.warn('Potree: controls cleanup failed', err);
			}
			this.controls = null;
		}

		if (this.inputHandler) {
			this.inputHandler.cesiumControls = null;
			this.inputHandler.enabled = false;
		}

		for (const window of [this.profileWindow, this.profileWindowController]) {
			window?.destroy?.();
		}
		this.profileWindow = null;
		this.profileWindowController = null;

		this.floatingToolbar?.destroy?.();
		this.floatingToolbar = null;

		this.hqRenderer?.dispose?.();
		this.hqRenderer = null;

		if (this.markerScene) {
			for (const child of this.markerScene.children) {
				child.geometry?.dispose?.();
				child.material?.dispose?.();
			}
			this.markerScene.clear();
			this.markerScene = null;
		}

		if (this.scene) {
			try {
				this.scene.removeAllPointClouds?.();
				this.scene.annotations?.dispose?.();
			} catch (err) {
				console.warn('Potree: scene cleanup failed', err);
			}
		}

		if (this.store) {
			this.store.listeners?.clear?.();
			this.store.keyListeners?.clear?.();
		}

		if (this.renderer) {
			try {
				this.renderer.dispose();
				this.renderer.forceContextLoss?.();
			} catch (err) {
				console.warn('Potree: renderer cleanup failed', err);
			}
		}
		canvas?.remove();

		this.stats?.dom?.remove();
		this.stats = null;

		if (this.renderArea) {
			this.renderArea.replaceChildren();
			if (this._addedContainerClass) {
				this.renderArea.classList.remove('potree_container');
				this._addedContainerClass = false;
			}
		}

		this.scene = null;
		this.sceneVR = null;
		this.overlay = null;
		this.overlayCamera = null;
		this.pRenderer = null;
		this.potreeRenderer = null;
		this.edlRenderer?.dispose?.();
		this.edlRenderer = null;
		this.mapView = null;
		this.elMessages = null;
		this.descriptionContainer = null;
		this.annotationContainer = null;
		this.quickButtonsContainer = null;
		this.renderArea = null;
	}

	loadGUI(callback?: () => void): Promise<void> {
		if(callback){
			this.onGUILoaded(callback);
		}

		let sidebarContainer = this.renderArea?.querySelector('#potree_sidebar_container');

		const initGuiDom = () => {
			if (sidebarContainer) {
				// Legacy containers receive the overlay stylesheet; never reserve canvas width.
				sidebarContainer.style.height = '100%';
			}

			let imgMenuToggle = document.createElement('img');
			imgMenuToggle.src = resolveResourceUrl('icons/menu_button.svg');
			imgMenuToggle.onclick = this.toggleSidebar.bind(this);
			imgMenuToggle.classList.add('potree_menu_toggle');

			let imgMapToggle = document.createElement('img');
			imgMapToggle.src = resolveResourceUrl('icons/map_icon.png');
			imgMapToggle.style.display = 'none';
			imgMapToggle.onclick = _e => { this.toggleMap(); };
			imgMapToggle.id = 'potree_map_toggle';

			let elButtons = this.quickButtonsContainer || this.renderArea?.querySelector("#potree_quick_buttons");
			if (elButtons) {
				elButtons.appendChild(imgMenuToggle);
				elButtons.appendChild(imgMapToggle);
			}

			if (!this.floatingToolbar) {
				this.floatingToolbar = new FloatingToolbar(this);
			}

			VRButton.createButton(this.renderer).then(vrButton => {
				if(vrButton == null){
					return;
				}

				this.renderer.xr.enabled = true;
				let element = vrButton.element;
				element.style.position = "";
				element.style.bottom = "";
				element.style.left = "";
				element.style.margin = "4px";
				element.style.fontSize = "100%";
				element.style.width = "2.5em";
				element.style.height = "2.5em";
				element.style.padding = "0";
				element.style.textShadow = "black 2px 2px 2px";
				element.style.display = "block";

				if (elButtons) elButtons.appendChild(element);

				vrButton.onStart(() => {
					this.dispatchEvent({type: "vr_start"});
				});

				vrButton.onEnd(() => {
					this.dispatchEvent({type: "vr_end"});
				});
			});

			this.mapView = new MapView(this);
			this.mapView.init();

			this.profileWindow = new ProfileWindow(this);
			this.profileWindowController = new ProfileWindowController(this);

			this.guiLoaded = true;
			for (let task of this.guiLoadTasks) {
				task();
			}
			this.guiLoadTasks = [];
		};

		initGuiDom();

		return this.promiseGuiLoaded();
	}

	/**
	 * Not supported in 2.0.0-alpha.1: this build ships no UI translations.
	 * Kept for legacy Potree call-site compatibility; warns once and leaves the
	 * current language unchanged.
	 */
	setLanguage (lang: string): void {
		if (languageSupportWarned) return;
		languageSupportWarned = true;
		console.warn(`[Potree] Viewer.setLanguage('${lang}') is not supported: this build ships no translations.`);
	}

	setServer (server) {
		this.server = server;
	}

	initDragAndDrop(){
		function allowDrag(e) {
			e.dataTransfer.dropEffect = 'copy';
			e.preventDefault();
		}

		let dropHandler = async (event) => {
			console.log(event);
			event.preventDefault();

			for(const item of event.dataTransfer.items){
				console.log(item);

				if(item.kind !== "file"){
					continue;
				}

				const file = item.getAsFile();

				const isJson5 = file.name.toLowerCase().endsWith(".json5");
				const isGeoPackage = file.name.toLowerCase().endsWith(".gpkg");

				if(isJson5){
					try{

						const text = await file.text();
						const json = JSON5.parse(text);

						if(json.type === "Potree"){
							loadProject(this, json);
						}
					}catch(e){
						console.error("failed to parse the dropped file as JSON");
						console.error(e);
					}
				}else if(isGeoPackage){
					const hasPointcloud = this.scene.pointclouds.length > 0;

					if(!hasPointcloud){
						let msg = "At least one point cloud is needed that specifies the ";
						msg += "coordinate reference system before loading vector data.";
						console.error(msg);
					}else{

						proj4.defs("WGS84", "+proj=longlat +ellps=WGS84 +datum=WGS84 +no_defs");
						proj4.defs("pointcloud", this.getProjection());
						let transform = proj4("WGS84", "pointcloud");

						const buffer = await file.arrayBuffer();

						const params = {
							transform: transform,
							source: file.name,
						};
						
						const geo = await GeoPackageLoader.loadBuffer(buffer, params);
						this.scene.addGeopackage(geo);
					}
				}
				
			}
		};


		document.body.addEventListener("dragenter", allowDrag);
		document.body.addEventListener("dragover", allowDrag);
		document.body.addEventListener("drop", dropHandler);

		this._dragAndDropCleanup = () => {
			document.body.removeEventListener("dragenter", allowDrag);
			document.body.removeEventListener("dragover", allowDrag);
			document.body.removeEventListener("drop", dropHandler);
		};
	}

	initThree () {

		console.log(`initializing three.js ${THREE.REVISION}`);

		let width = this.renderArea?.clientWidth || 800;
		let height = this.renderArea?.clientHeight || 600;

		let contextAttributes: WebGLContextAttributes = {
			alpha: true,
			depth: true,
			stencil: false,
			antialias: false,
			preserveDrawingBuffer: true,
			powerPreference: "high-performance",
		};

		let canvas = document.createElement("canvas");

		// three r163+ only supports WebGL2. Request it with the custom attributes
		// and let three create the context itself if this probe fails.
		const context = canvas.getContext('webgl2', contextAttributes) as WebGL2RenderingContext | null;

		this.renderer = new THREE.WebGLRenderer({
			alpha: true, 
			premultipliedAlpha: false,
			canvas: canvas,
			context: context || undefined,
			powerPreference: "high-performance",
			preserveDrawingBuffer: true,
		});
		this.renderer.sortObjects = false;
		this.renderer.setSize(width, height);
		this.renderer.autoClear = false;

		if (this.renderArea) {
			this.renderArea.appendChild(this.renderer.domElement);
		}

		this.renderer.domElement.tabIndex = 2222;
		this.renderer.domElement.style.position = 'absolute';
		this._onCanvasMouseDown = () => {
			this.renderer.domElement.focus();
		};
		this.renderer.domElement.addEventListener('mousedown', this._onCanvasMouseDown);

		let gl = this.renderer.getContext();
		if (gl) {
			gl.getExtension('EXT_frag_depth');
			gl.getExtension('WEBGL_depth_texture');
			gl.getExtension('WEBGL_color_buffer_float');
			gl.getExtension('EXT_color_buffer_float');

			if (gl.createVertexArray == null) {
				let extVAO = gl.getExtension('OES_vertex_array_object');
				if (extVAO) {
					gl.createVertexArray = extVAO.createVertexArrayOES.bind(extVAO);
					gl.bindVertexArray = extVAO.bindVertexArrayOES.bind(extVAO);
				}
			}
		}

		if (typeof ResizeObserver !== 'undefined' && this.renderArea) {
			this._resizeObserver = new ResizeObserver(() => {
				if (!this.renderArea || !this.renderer) return;
				const w = this.renderArea.clientWidth;
				const h = this.renderArea.clientHeight;
				if (w > 0 && h > 0) {
					this.renderer.setSize(w, h);
					if (this.scene?.cameraP) {
						this.scene.cameraP.aspect = w / h;
						this.scene.cameraP.updateProjectionMatrix();
					}
				}
			});
			this._resizeObserver.observe(this.renderArea);
		}
	}

	updateAnnotations () {

		if(!this.visibleAnnotations){
			this.visibleAnnotations = new Set();
		}

		// The global annotation switch must change real DOM hit-targets and POV
		// sprites, not just the stored flag.
		this.scene?.annotations?.setAnnotationsShown?.(this.showAnnotations !== false);

		// Both cameras stay matrix-current for tools/raycasts even when no
		// annotation exists; a camera-mode switch must not expose stale matrices.
		this.scene.cameraP.updateMatrixWorld();
		this.scene.cameraO.updateMatrixWorld();

		if (!this.showAnnotations) {
			return;
		}
		if (this.scene.annotations.children.length === 0) return;

		this.scene.annotations.updateBounds();
		
		let renderAreaSize = this.renderer.getSize(new THREE.Vector2());

		// oxlint-disable-next-line no-this-alias -- annotation traversal callback keeps the viewer that dispatched it
		let viewer = this;

		let visibleNow = [];
		this.scene.annotations.traverse(annotation => {

			if (annotation === this.scene.annotations) {
				return true;
			}

			if (annotation.hasView?.() && annotation.cameraPosition && annotation.cameraTarget) {
				if (!annotation.marker) {
					const w = 0.6;
					const h = 0.4;
					const geometry = new LineGeometry();
					geometry.setPositions([
						0, 0, 0, w, -h, 1,
						0, 0, 0, w, h, 1,
						0, 0, 0, -w, h, 1,
						0, 0, 0, -w, -h, 1,
						-w, h, 1, w, h, 1,
						w, h, 1, w, -h, 1,
					]);
					annotation.marker = new Line2(geometry, new LineMaterial({
						color: 0xffffff,
						linewidth: 2,
						resolution: new THREE.Vector2(1000, 1000),
					}));
					annotation.marker.up.set(0, 0, 1);

					if (!this.markerScene) {
						this.markerScene = new THREE.Scene();
						this.addEventListener('render.pass.perspective_overlay', () => {
							this.renderer.clearDepth();
							this.renderer.render(this.markerScene, this.scene.getActiveCamera());
						});
					}
					this.markerScene.add(annotation.marker);
				}

				const camera = this.scene.getActiveCamera();
				const markerDistance = camera.position.distanceTo(annotation.cameraPosition);
				const perPixel = camera.isPerspectiveCamera
					? 2 * markerDistance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / renderAreaSize.y
					: ((camera.top - camera.bottom) / camera.zoom) / renderAreaSize.y;

				annotation.marker.visible = annotation.visible;
				annotation.marker.material.color.set(annotation.isHighlighted ? 0xffff00 : 0xffffff);
				annotation.marker.position.copy(annotation.cameraPosition);
				annotation.marker.lookAt(annotation.cameraTarget);
				annotation.marker.scale.setScalar(perPixel * 32);
				annotation.marker.material.resolution.set(renderAreaSize.x, renderAreaSize.y);
			}

			if (!annotation.visible) {
				return false;
			}

			annotation.scene = this.scene;

			let element = annotation.domElement;

			let position = annotation.position.clone();
			position.add(annotation.offset);
			if (!position) {
				position = annotation.boundingBox.getCenter(new THREE.Vector3());
			}

			let distance = viewer.scene.cameraP.position.distanceTo(position);
			let radius = annotation.boundingBox.getBoundingSphere(new THREE.Sphere()).radius;

			let screenPos = new THREE.Vector3();
			let screenSize = 0;

			{
				// SCREEN POS
				screenPos.copy(position).project(this.scene.getActiveCamera());
				screenPos.x = renderAreaSize.x * (screenPos.x + 1) / 2;
				screenPos.y = renderAreaSize.y * (1 - (screenPos.y + 1) / 2);


				// SCREEN SIZE
				if(viewer.scene.cameraMode == CameraMode.PERSPECTIVE) {
					let fov = Math.PI * viewer.scene.cameraP.fov / 180;
					let slope = Math.tan(fov / 2.0);
					let projFactor =  0.5 * renderAreaSize.y / (slope * distance);
					screenSize = radius * projFactor;
				} else {
					screenSize = Utils.projectedRadiusOrtho(radius, viewer.scene.cameraO.projectionMatrix, renderAreaSize.x, renderAreaSize.y);
				}
			}

			let zIndex = 10000000 - distance * (10000000 / this.scene.cameraP.far);
			if (annotation.descriptionVisible) {
				zIndex += 10000000;
			}

			if (element.style) {
				element.style.left = screenPos.x + "px";
				element.style.top = screenPos.y + "px";
				element.style.zIndex = String(Math.floor(zIndex));
			} else if (typeof (element as any).css === 'function') {
				(element as any).css("left", screenPos.x + "px");
				(element as any).css("top", screenPos.y + "px");
				(element as any).css("z-index", Math.floor(zIndex));
			}

			if(annotation.children.length > 0){
				let expand = screenSize > annotation.collapseThreshold || annotation.boundingBox.containsPoint(this.scene.getActiveCamera().position);
				annotation.expand = expand;

				if (!expand) {
					//annotation.display = (screenPos.z >= -1 && screenPos.z <= 1);
					let inFrustum = (screenPos.z >= -1 && screenPos.z <= 1);
					if(inFrustum){
						visibleNow.push(annotation);
					}
				}

				return expand;
			} else {
				//annotation.display = (screenPos.z >= -1 && screenPos.z <= 1);
				let inFrustum = (screenPos.z >= -1 && screenPos.z <= 1);
				if(inFrustum){
					visibleNow.push(annotation);
				}
			}
			
		});

		let notVisibleAnymore = new Set(this.visibleAnnotations);
		for(let annotation of visibleNow){
			annotation.display = true;
			
			notVisibleAnymore.delete(annotation);
		}
		this.visibleAnnotations = visibleNow;

		for(let annotation of notVisibleAnymore){
			annotation.display = false;
		}

	}

	/** World bounds for near/far only: recomputed when a cloud transform changes. */
	private _updateFrameBoundingBox(): THREE.Box3 {
		const clouds = this.scene.pointclouds;
		let dirty = this._bboxClouds.length !== clouds.length;
		if (!dirty) {
			for (let i = 0; i < clouds.length; i++) {
				if (this._bboxClouds[i] !== clouds[i]) { dirty = true; break; }
				const e = clouds[i].matrixWorld.elements;
				const base = i * 16;
				for (let j = 0; j < 16; j++) {
					if (this._bboxMatrices[base + j] !== e[j]) { dirty = true; break; }
				}
				if (dirty) break;
				const box = (clouds[i] as any).pcoGeometry?.tightBoundingBox ?? clouds[i].boundingBox;
				const minMax = [
					box?.min.x ?? Infinity, box?.min.y ?? Infinity, box?.min.z ?? Infinity,
					box?.max.x ?? -Infinity, box?.max.y ?? -Infinity, box?.max.z ?? -Infinity,
				];
				const bbase = i * 6;
				for (let j = 0; j < 6; j++) {
					if (this._bboxMinMax[bbase + j] !== minMax[j]) { dirty = true; break; }
				}
				if (dirty) break;
			}
		}
		if (dirty) {
			this._frameBoundingBox.copy(this.getBoundingBox());
			this._bboxClouds.length = 0;
			this._bboxMatrices.length = 0;
			this._bboxMinMax.length = 0;
			for (const cloud of clouds) {
				this._bboxClouds.push(cloud);
				const e = cloud.matrixWorld.elements;
				for (let j = 0; j < 16; j++) this._bboxMatrices.push(e[j]);
				const box = (cloud as any).pcoGeometry?.tightBoundingBox ?? cloud.boundingBox;
				this._bboxMinMax.push(
					box?.min.x ?? Infinity, box?.min.y ?? Infinity, box?.min.z ?? Infinity,
					box?.max.x ?? -Infinity, box?.max.y ?? -Infinity, box?.max.z ?? -Infinity,
				);
			}
		}
		return this._frameBoundingBox;
	}

	updateMaterialDefaults(pointcloud){
		// PROBLEM STATEMENT:
		// * [min, max] of intensity, source id, etc. are computed as point clouds are loaded
		// * the point cloud material won't know the range it should use until some data is loaded
		// * users can modify the range at runtime, but sensible default ranges should be 
		//   applied even if no GUI is present
		// * display ranges shouldn't suddenly change even if the actual range changes over time.
		//   e.g. the root node has intensity range [1, 478]. One of the descendants increases range to 
		//   [0, 2047]. We should not automatically change to the new range because that would result
		//   in sudden and drastic changes of brightness. We should adjust the min/max of the sidebar slider.

		const material = pointcloud.material;

		// Arena4D (`.vpc`) clouds have no point-attribute table; do not assume the
		// PointCloudOctree API here or the first visible frame throws.
		const attIntensity = typeof pointcloud.getAttribute === 'function'
			? pointcloud.getAttribute('intensity')
			: null;
		
		if(attIntensity != null && material.intensityRange[0] === Infinity){
			material.intensityRange = [...attIntensity.range];
		}

		// const attIntensity = pointcloud.getAttribute("intensity");
		// if(attIntensity && material.intensityRange[0] === Infinity){
		// 	material.intensityRange = [...attIntensity.range];
		// }

		// let attributes = pointcloud.getAttributes();

		// for(let attribute of attributes.attributes){
		// 	if(attribute.range){
		// 		let range = [...attribute.range];
		// 		material.computedRange.set(attribute.name, range);
		// 		//material.setRange(attribute.name, range);
		// 	}
		// }


	}

	update(delta, timestamp){

		if(runtime.measureTimings) performance.mark("update-start");

		this.dispatchEvent({
			type: 'update_start',
			delta: delta,
			timestamp: timestamp});

		
		const scene = this.scene;
		const camera = scene.getActiveCamera();
		const visiblePointClouds = this._visibleClouds;
		visiblePointClouds.length = 0;
		for (const pc of this.scene.pointclouds) {
			if (pc.visible) visiblePointClouds.push(pc);
		}

		runtime.pointLoadLimit = runtime.pointBudget * 2;

		const lTarget = camera.getWorldDirection(this._lightTarget).multiplyScalar(1000).add(camera.position);
		this.scene.directionalLight.position.copy(camera.position);
		this.scene.directionalLight.lookAt(lTarget);

		const classificationVersion = this._classificationVersion;
		for (let pointcloud of visiblePointClouds) {

			pointcloud.showBoundingBox = this.showBoundingBox;
			pointcloud.generateDEM = this.generateDEM;
			pointcloud.minimumNodePixelSize = this.minNodeSize;

			let material = pointcloud.material;

			material.uniforms.uFilterReturnNumberRange.value = this.filterReturnNumberRange;
			material.uniforms.uFilterNumberOfReturnsRange.value = this.filterNumberOfReturnsRange;
			material.uniforms.uFilterGPSTimeClipRange.value = this.filterGPSTimeRange;
			material.uniforms.uFilterPointSourceIDClipRange.value = this.filterPointSourceIDRange;

			if (this._classificationApplied.get(material) !== classificationVersion) {
				material.classification = this.classifications;
				material.recomputeClassification();
				this._classificationApplied.set(material, classificationVersion);
			}

			this.updateMaterialDefaults(pointcloud);
		}

		{
			if(this.showBoundingBox){
				let bbRoot = this.scene.scene.getObjectByName("potree_bounding_box_root");
				if(!bbRoot){
					let node = new THREE.Object3D();
					node.name = "potree_bounding_box_root";
					this.scene.scene.add(node);
					bbRoot = node;
				}

				let visibleBoxes = [];
				for(let pointcloud of this.scene.pointclouds){
					for(let node of pointcloud.visibleNodes.filter(vn => vn.boundingBoxNode !== undefined)){
						let box = node.boundingBoxNode;
						visibleBoxes.push(box);
					}
				}

				bbRoot.children = visibleBoxes;
			}
		}

		{ // update clip boxes before visibility so culling uses current clips
			let boxes = [];

			// volumes with clipping enabled
			boxes.push(...this.scene.volumes.filter(v => (v.clip && v instanceof BoxVolume)));

			// profile segments
			for(let profile of this.scene.profiles){
				boxes.push(...profile.boxes);
			}

			let clipBoxes = boxes.filter((box) => {
				box.updateMatrixWorld();
				return box.matrixWorld.determinant() !== 0;
			}).map( box => {
				let boxInverse = box.matrixWorld.clone().invert();
				let boxPosition = box.getWorldPosition(new THREE.Vector3());

				return {box: box, inverse: boxInverse, position: boxPosition};
			});

			let clipPolygons = this.scene.polygonClipVolumes.filter(vol => vol.initialized);

			// Visibility culling needs a refresh whenever the clip inputs change.
			const signature = [
				this.clipTask,
				this.clipMethod,
				...clipBoxes.map(b => b.inverse.elements.join(',')),
				...clipPolygons.map(p => `${p.markers?.length ?? 0}:${p.initialized ? 1 : 0}`),
			].join('|');
			if (signature !== this._clipSignature) {
				this._clipSignature = signature;
				markVisibilityDirty();
			}

			// set clip volumes in material
			for(let pointcloud of visiblePointClouds){
				pointcloud.material.setClipBoxes(clipBoxes);
				pointcloud.material.setClipPolygons(clipPolygons, this.clippingTool.maxPolygonVertices);
				pointcloud.material.clipTask = this.clipTask;
				pointcloud.material.clipMethod = this.clipMethod;
			}
		}

		if (!this.freeze) {
			let result = updatePointClouds(scene.pointclouds, camera, this.renderer);


			// DEBUG - ONLY DISPLAY NODES THAT INTERSECT MOUSE
			//if(false){ 

			//	let renderer = viewer.renderer;
			//	let mouse = viewer.inputHandler.mouse;

			//	let nmouse = {
			//		x: (mouse.x / renderer.domElement.clientWidth) * 2 - 1,
			//		y: -(mouse.y / renderer.domElement.clientHeight) * 2 + 1
			//	};

			//	let pickParams = {};

			//	//if(params.pickClipped){
			//	//	pickParams.pickClipped = params.pickClipped;
			//	//}

			//	pickParams.x = mouse.x;
			//	pickParams.y = renderer.domElement.clientHeight - mouse.y;

			//	let raycaster = new THREE.Raycaster();
			//	raycaster.setFromCamera(nmouse, camera);
			//	let ray = raycaster.ray;

			//	for(let pointcloud of scene.pointclouds){
			//		let nodes = pointcloud.nodesOnRay(pointcloud.visibleNodes, ray);
			//		pointcloud.visibleNodes = nodes;

			//	}
			//}

			// const tStart = performance.now();
			// const worldPos = new THREE.Vector3();
			// const camPos = viewer.scene.getActiveCamera().getWorldPosition(new THREE.Vector3());
			// let lowestDistance = Infinity;
			// let numNodes = 0;

			// viewer.scene.scene.traverse(node => {
			// 	node.getWorldPosition(worldPos);

			// 	const distance = worldPos.distanceTo(camPos);

			// 	lowestDistance = Math.min(lowestDistance, distance);

			// 	numNodes++;

			// 	if(Number.isNaN(distance)){
			// 		console.error(":(");
			// 	}
			// });
			// const duration = (performance.now() - tStart).toFixed(2);

			// Potree.debug.computeNearDuration = duration;
			// Potree.debug.numNodes = numNodes;

			//console.log(lowestDistance.toString(2), duration);

			const campos = camera.position;
			let closestImage = Infinity;
			for(const images of this.scene.orientedImages){
				for(const image of images.images){
					const distance = image.mesh.position.distanceTo(campos);

					closestImage = Math.min(closestImage, distance);
				}
			}

			if(result.lowestSpacing !== Infinity){
				let near = result.lowestSpacing * 10.0;
				const frameBox = this._updateFrameBoundingBox();
				let far = -this._bboxScratch.copy(frameBox).applyMatrix4(camera.matrixWorldInverse).min.z;

				far = Math.max(far * 1.5, 10000);
				near = Math.min(100.0, Math.max(0.01, near));
				near = Math.min(near, closestImage);
				far = Math.max(far, near + 10000);

				if(near === Infinity){
					near = 0.1;
				}
				
				camera.near = near;
				camera.far = far;
			}else{
				// don't change near and far in this case
			}

			if(this.scene.cameraMode == CameraMode.ORTHOGRAPHIC) {
				camera.near = -camera.far;
			}
		} 
		
		this.scene.cameraP.fov = this.fov;
		
		let controls = this.getControls();
		if (controls === this.deviceControls) {
			this.controls.setScene(scene);
			this.controls.update(delta);

			this.scene.cameraP.position.copy(scene.view.position);
			this.scene.cameraO.position.copy(scene.view.position);
		} else if (controls !== null) {
			controls.setScene(scene);
			controls.update(delta);

			// Cesium owns camera position/orientation while it is the active control;
			// rewriting here discarded its up vector every frame.
			if (!controls.directCamera) {
				if(typeof debugDisabled === "undefined" ){
					this.scene.cameraP.position.copy(scene.view.position);
					this.scene.cameraP.rotation.order = "ZXY";
					this.scene.cameraP.rotation.x = Math.PI / 2 + this.scene.view.pitch;
					this.scene.cameraP.rotation.z = this.scene.view.yaw;
				}

				this.scene.cameraO.position.copy(scene.view.position);
				this.scene.cameraO.rotation.order = "ZXY";
				this.scene.cameraO.rotation.x = Math.PI / 2 + this.scene.view.pitch;
				this.scene.cameraO.rotation.z = this.scene.view.yaw;
			}
		}
		
		camera.updateMatrix();
		camera.updateMatrixWorld();
		camera.matrixWorldInverse.copy(camera.matrixWorld).invert();

		{
			if(this._previousCamera === undefined){
				this._previousCamera = this.scene.getActiveCamera().clone();
			}

			if(!this._previousCamera.matrixWorld.equals(camera.matrixWorld)
				|| !this._previousCamera.projectionMatrix.equals(camera.projectionMatrix)){
				this.dispatchEvent({
					type: "camera_changed",
					previous: this._previousCamera,
					camera: camera
				});
			}

			this._previousCamera.copy(camera);
		}


		{
			for(let pointcloud of visiblePointClouds){
				pointcloud.material.elevationGradientRepeat = this.elevationGradientRepeat;
			}
		}
		
		{ // update navigation cube
			this.navigationCube.update(camera.rotation);
		}

		this.updateAnnotations();
		
		if(this.mapView){
			this.mapView.update(delta);
			if(this.mapView.sceneProjection){
				const elToggle = this.renderArea?.querySelector("#potree_map_toggle");
				if (elToggle) elToggle.style.display = "block";
				
			}
		}

		TWEEN.update(timestamp);

		this.dispatchEvent({
			type: 'update',
			delta: delta,
			timestamp: timestamp});
			
		if(runtime.measureTimings) {
			performance.mark("update-end");
			performance.measure("update", "update-start", "update-end");
		}
	}

	getPRenderer(){
		if(this.useHQ){
			if (!this.hqRenderer) {
				this.hqRenderer = new HQSplatRenderer(this);
			}
			this.hqRenderer.useEDL = this.useEDL;

			return this.hqRenderer;
		}else{
			if (this.useEDL && Features.SHADER_EDL.isSupported()) {
				if (!this.edlRenderer) {
					this.edlRenderer = new EDLRenderer(this);
				}

				return this.edlRenderer;
			} else {
				if (!this.potreeRenderer) {
					this.potreeRenderer = new PotreeRenderer(this);
				}

				return this.potreeRenderer;
			}
		}
	}

	renderVR(){

		let renderer = this.renderer;

		renderer.setClearColor(0x550000, 0);
		renderer.clear();

		let xr = renderer.xr;
		let dbg = new THREE.PerspectiveCamera();
		let xrCameras = xr.getCamera(dbg);

		if(xrCameras.cameras.length !== 2){
			return;
		}

		let makeCam = this.vrControls.getCamera.bind(this.vrControls);

		{ // clear framebuffer
			if(viewer.background === "skybox"){
				renderer.setClearColor(0xff0000, 1);
			}else if(viewer.background === "gradient"){
				renderer.setClearColor(0x112233, 1);
			}else if(viewer.background === "black"){
				renderer.setClearColor(0x000000, 1);
			}else if(viewer.background === "white"){
				renderer.setClearColor(0xFFFFFF, 1);
			}else{
				renderer.setClearColor(0x000000, 0);
			}

			renderer.clear();
		}

		// render background
		if(this.background === "skybox"){
			let {skybox} = this;

			let cam = makeCam();
			skybox.camera.rotation.copy(cam.rotation);
			skybox.camera.fov = cam.fov;
			skybox.camera.aspect = cam.aspect;
			
			// let dbg = new THREE.Object3D();
			let dbg = skybox.parent;
			// dbg.up.set(0, 0, 1);
			dbg.rotation.x = Math.PI / 2;

			// skybox.camera.parent = dbg;
			// dbg.children.push(skybox.camera);

			dbg.updateMatrix();
			dbg.updateMatrixWorld();

			skybox.camera.updateMatrix();
			skybox.camera.updateMatrixWorld();
			skybox.camera.updateProjectionMatrix();

			renderer.render(skybox.scene, skybox.camera);
			// renderer.render(skybox.scene, cam);
		}else if(this.background === "gradient"){
			// renderer.render(this.scene.sceneBG, this.scene.cameraBG);
		}

		this.renderer.xr.getSession().updateRenderState({
			depthNear: 0.1,
			depthFar: 10000
		});
		
		let cam = null;
		let view = null;

		{ // render world scene
			cam = makeCam();
			cam.position.z -= 0.8 * cam.scale.x;
			cam.parent = null;
			// cam.near = 0.05;
			cam.near = viewer.scene.getActiveCamera().near;
			cam.far = viewer.scene.getActiveCamera().far;
			cam.updateMatrix();
			cam.updateMatrixWorld();

			this.scene.scene.updateMatrix();
			this.scene.scene.updateMatrixWorld();
			this.scene.scene.matrixAutoUpdate = false;

			let camWorld = cam.matrixWorld.clone();
			view = camWorld.clone().invert();
			this.scene.scene.matrix.copy(view);
			this.scene.scene.matrixWorld.copy(view);

			cam.matrix.identity();
			cam.matrixWorld.identity();
			cam.matrixWorldInverse.identity();

			renderer.render(this.scene.scene, cam);

			this.scene.scene.matrixWorld.identity();

		}
		
		for(let pointcloud of this.scene.pointclouds){

			let viewport = xrCameras.cameras[0].viewport;

			pointcloud.material.useEDL = false;
			pointcloud.screenHeight = viewport.height;
			pointcloud.screenWidth = viewport.width;

			// automatically switch to paraboloids because they cause far less flickering in VR, 
			// when point sizes are larger than around 2 pixels
			// if(Features.SHADER_INTERPOLATION.isSupported()){
			// 	pointcloud.material.shape = Potree.PointShape.PARABOLOID;
			// }
		}
		
		// render point clouds
		for(let xrCamera of xrCameras.cameras){

			let v = xrCamera.viewport;
			renderer.setViewport(v.x, v.y, v.width, v.height);

			// xrCamera.fov = 90;

			{ // estimate VR fov
				let proj = xrCamera.projectionMatrix;
				let inv = proj.clone().invert();

				let p1 = new THREE.Vector4(0, 1, -1, 1).applyMatrix4(inv);
				let rad = p1.y
				let fov = 180 * (rad / Math.PI);

				xrCamera.fov = fov;
			}

			for(let pointcloud of this.scene.pointclouds){
				const {material} = pointcloud;
				material.useEDL = false;
			}

			let vrWorld = view.clone().invert();
			vrWorld.multiply(xrCamera.matrixWorld);
			let vrView = vrWorld.clone().invert();

			this.pRenderer.render(this.scene.scenePointCloud, xrCamera, null, {
				viewOverride: vrView,
			});

		}

		{ // render VR scene
			let cam = makeCam();
			cam.parent = null;

			renderer.render(this.sceneVR, cam);
		}

		renderer.resetState();

	}

	renderDefault(){
		if (!this.renderArea || this.renderArea.clientWidth <= 0 || this.renderArea.clientHeight <= 0) {
			return;
		}

		let pRenderer = this.getPRenderer();

		{ // resize
			const width = Math.max(1, this.scaleFactor * this.renderArea.clientWidth);
			const height = Math.max(1, this.scaleFactor * this.renderArea.clientHeight);
			const currentSize = this.renderer.getSize(new THREE.Vector2());

			if (currentSize.x !== width || currentSize.y !== height) {
				this.renderer.setSize(width, height);
			}
			const aspect = width / height;

			const scene = this.scene;

			scene.cameraP.aspect = aspect;
			scene.cameraP.updateProjectionMatrix();

			let frustumScale = this.scene.view.radius;
			scene.cameraO.left = -frustumScale;
			scene.cameraO.right = frustumScale;
			scene.cameraO.top = frustumScale * 1 / aspect;
			scene.cameraO.bottom = -frustumScale * 1 / aspect;
			scene.cameraO.updateProjectionMatrix();

			scene.cameraScreenSpace.top = 1/aspect;
			scene.cameraScreenSpace.bottom = -1/aspect;
			scene.cameraScreenSpace.updateProjectionMatrix();
		}

		pRenderer.clear();

		pRenderer.render(this.renderer);
		this.renderer.render(this.overlay, this.overlayCamera);
	}
	
	render(){
		if(runtime.measureTimings) performance.mark("render-start");

		try{

			const vrActive = this.renderer.xr.isPresenting;

			if(vrActive){
				this.renderVR();
			}else{
				this.renderDefault();
			}

		}catch(e){
			this.onCrash(e);
		}
		
		if(runtime.measureTimings){
			performance.mark("render-end");
			performance.measure("render", "render-start", "render-end");
		}
	}

	resolveTimings(timestamp){
		if(runtime.measureTimings){
			if(!this.toggle){
				this.toggle = timestamp;
			}
			let duration = timestamp - this.toggle;
			if(duration > 1000.0){
			
				let measures = performance.getEntriesByType("measure");
				
				let names = new Set();
				for(let measure of measures){
					names.add(measure.name);
				}
				
				let groups = new Map();
				for(let name of names){
					groups.set(name, {
						measures: [],
						sum: 0,
						n: 0,
						min: Infinity,
						max: -Infinity
					});
				}
				
				for(let measure of measures){
					let group = groups.get(measure.name);
					group.measures.push(measure);
					group.sum += measure.duration;
					group.n++;
					group.min = Math.min(group.min, measure.duration);
					group.max = Math.max(group.max, measure.duration);
				}

				for(let [_name, group] of groups){
					group.mean = group.sum / group.n;
					group.measures.sort( (a, b) => a.duration - b.duration );
					
					if(group.n === 1){
						group.median = group.measures[0].duration;
					}else if(group.n > 1){
						group.median = group.measures[parseInt(group.n / 2)].duration;
					}
					
				}
				
				let cn = Array.from(names).reduce( (a, i) => Math.max(a, i.length), 0) + 5;
				let cmin = 10;
				let cmed = 10;
				let cmax = 10;
				let csam = 6;
				
				let message = ` ${"NAME".padEnd(cn)} |` 
					+ ` ${"MIN".padStart(cmin)} |`
					+ ` ${"MEDIAN".padStart(cmed)} |`
					+ ` ${"MAX".padStart(cmax)} |`
					+ ` ${"SAMPLES".padStart(csam)} \n`;
				message += ` ${"-".repeat(message.length) }\n`;
				
				names = Array.from(names).sort();
				for(let name of names){
					let group = groups.get(name);
					let min = group.min.toFixed(3);
					let median = group.median.toFixed(3);
					let max = group.max.toFixed(3);
					let n = group.n;
					
					message += ` ${name.padEnd(cn)} |`
						+ ` ${min.padStart(cmin)} |`
						+ ` ${median.padStart(cmed)} |`
						+ ` ${max.padStart(cmax)} |`
						+ ` ${n.toString().padStart(csam)}\n`;
				}
				message += `\n`;
				console.log(message);
				
				performance.clearMarks();
				performance.clearMeasures();
				this.toggle = timestamp;
			}
		}
	}

	loop(timestamp){

		if (this._isDestroyed) return;

		if(this.stats){
			this.stats.begin();
		}

		if(runtime.measureTimings){
			performance.mark("loop-start");
		}

		this.update(this.clock.getDelta(), timestamp);
		this.render();

		if(runtime.measureTimings){
			performance.mark("loop-end");
			performance.measure("loop", "loop-start", "loop-end");
		}
		
		this.resolveTimings(timestamp);

		runtime.framenumber++;

		if(this.stats){
			this.stats.end();
		}
	}

	loadPointCloud(
		url: string,
		name?: string,
		callback?: (res: LoadPointCloudResult) => void,
		options?: LoadPointCloudOptions,
	): Promise<LoadPointCloudResult> {
		return loadPointCloud(url, name, callback, options).then((res: LoadPointCloudResult) => {
			if(res.pointcloud && !this._isDestroyed && this.scene){
				this.scene.addPointCloud(res.pointcloud);
			}else if(res.pointcloud){
				// The viewer was destroyed (or lost its scene) while loading; nothing
				// in the scene owns the finished tree, so release it here.
				res.pointcloud.dispose?.();
			}
			return res;
		});
	}

	postError(content, params = {}){
		let message = this.postMessage(content, params);
		if (message?.element) {
			message.element.classList.add("potree_message_error");
		}
		return message;
	}

	postMessage(content, params = {}){
		let message = new Message(content);
		const el = message.element;

		el.style.opacity = '0';
		el.style.transition = 'opacity 200ms ease, transform 200ms ease';
		el.style.transform = 'translateY(10px)';

		const removeMessage = () => {
			el.style.opacity = '0';
			el.style.transform = 'translateY(10px)';
			setTimeout(() => {
				el.remove();
				let index = this.messages.indexOf(message);
				if (index >= 0) {
					this.messages.splice(index, 1);
				}
			}, 200);
		};

		if (message.elClose) {
			message.elClose.addEventListener('click', removeMessage);
		}

		if (this.elMessages) {
			this.elMessages.prepend(el);
		}

		requestAnimationFrame(() => {
			el.style.opacity = '1';
			el.style.transform = 'translateY(0)';
		});

		this.messages.push(message);

		if (params.duration !== undefined) {
			setTimeout(removeMessage, params.duration);
		}

		return message;
	}
};

/**
 * Typed overloads for the events `Viewer` itself dispatches. The generic
 * `EventDispatcher` signature remains available for custom event names.
 */
export interface Viewer {
	addEventListener<K extends keyof ViewerEventMap>(type: K, listener: (event: ViewerEventMap[K]) => void): void;
	addEventListener(type: string, listener: (event: EventRecord) => void): void;
}
