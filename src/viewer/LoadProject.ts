import * as THREE from 'three';
import proj4 from 'proj4';
import { Annotation } from '../core/tools/Annotation.js';
import { Measure } from '../core/tools/Measure.js';
import { CameraAnimation } from '../core/tools/CameraAnimation.js';
import { Utils } from '../core/utils/Utils.js';
import { PointSizeType } from '../core/types.js';
import { loadPointCloud as apiLoadPointCloud } from '../core/index.js';
import { OrientedImageLoader } from '../core/tools/OrientedImages.js';
import { GeoPackageLoader } from '../core/loader/GeoPackageLoader.js';
import { Profile } from '../core/tools/Profile.js';
import { BoxVolume, SphereVolume, Volume } from '../core/tools/Volume.js';
import { PolygonClipVolume } from '../core/tools/PolygonClipVolume.js';
import { ClipVolume } from '../core/tools/ClipVolume.js';
import { markVisibilityDirty } from '../core/rendering/Potree_update_visibility.js';

const volumeConstructors: Record<string, any> = {
	BoxVolume,
	SphereVolume,
	ClipVolume,
	Volume
};

function loadPointCloud(viewer: any, data: any): Promise<any> {
	const loadMaterial = (target: any) => {
		if (data.material) {
			if (data.material.activeAttributeName != null) {
				target.activeAttributeName = data.material.activeAttributeName;
			}

			if (data.material.ranges != null) {
				for (const range of data.material.ranges) {
					if (range.name === 'elevationRange') {
						target.elevationRange = range.value;
					} else if (range.name === 'intensityRange') {
						target.intensityRange = range.value;
					} else if (target.setRange) {
						target.setRange(range.name, range.value);
					}
				}
			}

			if (data.material.size != null) {
				target.size = data.material.size;
			}

			if (data.material.minSize != null) {
				target.minSize = data.material.minSize;
			}

			if (data.material.pointSizeType != null) {
				target.pointSizeType = (PointSizeType as any)[data.material.pointSizeType];
			}

			if (data.material.matcap != null) {
				target.matcap = data.material.matcap;
			}
		} else if (data.activeAttributeName != null) {
			target.activeAttributeName = data.activeAttributeName;
		}
	};

	return new Promise((resolve) => {
		const names = viewer.scene.pointclouds.map((p: any) => p.name);
		const alreadyExists = names.includes(data.name);

		if (alreadyExists) {
			resolve(null);
			return;
		}

		apiLoadPointCloud(data.url, data.name, (e: any) => {
			const { pointcloud } = e;
			if (!pointcloud) {
				resolve(null);
				return;
			}

			pointcloud.position.set(data.position[0], data.position[1], data.position[2]);
			pointcloud.rotation.set(data.rotation[0], data.rotation[1], data.rotation[2]);
			pointcloud.scale.set(data.scale[0], data.scale[1], data.scale[2]);

			loadMaterial(pointcloud.material);
			viewer.scene.addPointCloud(pointcloud);
			resolve(pointcloud);
		});
	});
}

function loadMeasurement(viewer: any, data: any): void {
	const duplicate = viewer.scene.measurements.find((measure: any) => measure.uuid === data.uuid);
	if (duplicate) return;

	const measure = new Measure();
	measure.uuid = data.uuid;
	measure.name = data.name;
	measure.showDistances = data.showDistances;
	measure.showCoordinates = data.showCoordinates;
	measure.showArea = data.showArea;
	measure.closed = data.closed;
	measure.showAngles = data.showAngles;
	measure.showHeight = data.showHeight;
	measure.showCircle = data.showCircle;
	measure.showAzimuth = data.showAzimuth;
	measure.showEdges = data.showEdges;
	if (data.kind) {
		measure.kind = data.kind;
	}
	if (data.display) {
		measure.display = data.display;
	}
	if (data.latlon) {
		measure.latlon = data.latlon;
	}

	let points = data.points;
	// The perpendicular tool stores its fitted normal as an extra point; restore it separately.
	if (data.kind === 'perpendicular' && points.length === 3) {
		measure.normalAt = new THREE.Vector3(points[0][0], points[0][1], points[0][2]);
		measure.normal = new THREE.Vector3(points[2][0], points[2][1], points[2][2])
			.sub(measure.normalAt)
			.normalize();
		points = points.slice(0, 2);
	}

	for (const point of points) {
		const pos = new THREE.Vector3(point[0], point[1], point[2]);
		measure.addMarker(pos);
	}

	viewer.scene.addMeasurement(measure);
}

function loadVolume(viewer: any, data: any): void {
	const duplicate = viewer.scene.volumes.find((v: any) => v.uuid === data.uuid);
	if (duplicate) return;

	const VolumeClass = volumeConstructors[data.type] || BoxVolume;
	const volume = new VolumeClass();

	volume.uuid = data.uuid;
	volume.name = data.name;
	volume.position.set(data.position[0], data.position[1], data.position[2]);
	// `rotation.toArray()` also stores the Euler order (ZXY for screen boxes);
	// a 3-argument set would silently fall back to XYZ and move the clip box.
	volume.rotation.fromArray(data.rotation);
	volume.scale.set(data.scale[0], data.scale[1], data.scale[2]);
	volume.visible = data.visible;
	volume.clip = data.clip;

	viewer.scene.addVolume(volume);
}

interface PolygonClipVolumeData {
	uuid: string;
	name?: string;
	initialized?: boolean;
	visible?: boolean;
	markers?: number[][];
	viewMatrix?: number[] | null;
	projMatrix?: number[] | null;
	camera?: {
		type?: string;
		position?: number[];
		quaternion?: number[];
		rotationOrder?: string;
	} | null;
}

/**
 * Restore a polygon clip volume from its saved frozen camera and NDC markers.
 * `viewMatrix`/`projMatrix` are what the renderer uploads, so they are copied
 * verbatim instead of being recomputed from the reconstructed camera.
 */
function loadPolygonClipVolume(
	viewer: { scene: { polygonClipVolumes: Array<{ uuid: string }>; addPolygonClipVolume(volume: PolygonClipVolume): void } },
	data: PolygonClipVolumeData
): void {
	const duplicate = viewer.scene.polygonClipVolumes.find((volume) => volume.uuid === data.uuid);
	if (duplicate) return;

	const camera = data.camera?.type === 'OrthographicCamera'
		? new THREE.OrthographicCamera()
		: new THREE.PerspectiveCamera();
	if (data.camera?.position) camera.position.fromArray(data.camera.position);
	if (data.camera?.quaternion) camera.quaternion.fromArray(data.camera.quaternion);
	camera.rotation.order = (data.camera?.rotationOrder || 'XYZ') as THREE.EulerOrder;
	camera.updateMatrixWorld(true);
	camera.matrixWorldInverse.copy(camera.matrixWorld).invert();

	const volume = new PolygonClipVolume(camera);
	volume.uuid = data.uuid;
	if (data.name) volume.name = data.name;
	volume.visible = data.visible !== false;
	volume.initialized = data.initialized !== false;

	if (data.viewMatrix) volume.viewMatrix.fromArray(data.viewMatrix);
	if (data.projMatrix) {
		volume.projMatrix.fromArray(data.projMatrix);
		volume.camera.projectionMatrix.copy(volume.projMatrix);
		volume.camera.projectionMatrixInverse.copy(volume.projMatrix).invert();
	}

	volume.markers = (data.markers || []).map((position) => {
		const marker = new THREE.Mesh();
		marker.position.fromArray(position);
		return marker;
	});

	viewer.scene.addPolygonClipVolume(volume);
}

function loadCameraAnimation(viewer: any, data: any): void {
	const duplicate = viewer.scene.cameraAnimations.find((a: any) => a.uuid === data.uuid);
	if (duplicate) return;

	const animation = new CameraAnimation(viewer);
	animation.uuid = data.uuid;
	animation.name = data.name;
	animation.duration = data.duration;
	animation.t = data.t;
	(animation as any).curveType = data.curveType;
	animation.visible = data.visible;
	animation.controlPoints = [];

	for (const cpdata of data.controlPoints) {
		const cp = animation.createControlPoint();
		cp.position.set(cpdata.position[0], cpdata.position[1], cpdata.position[2]);
		cp.target.set(cpdata.target[0], cpdata.target[1], cpdata.target[2]);
	}

	viewer.scene.addCameraAnimation(animation);
}

function loadOrientedImages(viewer: any, images: any): void {
	const { cameraParamsPath, imageParamsPath } = images;
	const duplicate = viewer.scene.orientedImages.find((i: any) => i.imageParamsPath === imageParamsPath);
	if (duplicate) return;

	OrientedImageLoader.load(cameraParamsPath, imageParamsPath, viewer).then((imgs: any) => {
		viewer.scene.addOrientedImages(imgs);
	});
}

function loadGeopackage(viewer: any, geopackage: any): void {
	const path = geopackage.path;
	const duplicate = viewer.scene.geopackages.find((i: any) => i.path === path);
	if (duplicate) return;

	const projection = viewer.getProjection?.();
	proj4.defs('WGS84', '+proj=longlat +ellps=WGS84 +datum=WGS84 +no_defs');
	if (projection) {
		proj4.defs('pointcloud', projection);
	}
	const transform = proj4('WGS84', 'pointcloud');
	const params = { transform };

	GeoPackageLoader.loadUrl(path, params).then((data: any) => {
		viewer.scene.addGeopackage(data);
	});
}

function loadSettings(viewer: any, data: any): void {
	if (!data) return;

	viewer.setPointBudget?.(data.pointBudget);
	viewer.setFOV?.(data.fov);
	viewer.setEDLEnabled?.(data.edlEnabled);
	viewer.setEDLRadius?.(data.edlRadius);
	viewer.setEDLStrength?.(data.edlStrength);
	viewer.setBackground?.(data.background);
	viewer.setMinNodeSize?.(data.minNodeSize);
	viewer.setShowBoundingBox?.(data.showBoundingBoxes);

	if (typeof data.clipTask === 'number') viewer.setClipTask?.(data.clipTask);
	if (typeof data.clipMethod === 'number') viewer.setClipMethod?.(data.clipMethod);
}

function loadView(viewer: any, view: any): void {
	if (!view) return;
	viewer.scene.view.position.set(view.position[0], view.position[1], view.position[2]);
	viewer.scene.view.lookAt(new THREE.Vector3(view.target[0], view.target[1], view.target[2]));
}

function loadAnnotationItem(item: any): Annotation {
	const annotation = new Annotation({
		position: item.position,
		title: item.title,
		link: item.link,
		cameraPosition: item.cameraPosition,
		cameraTarget: item.cameraTarget
	});

	annotation.description = item.description;
	annotation.uuid = item.uuid;
	if (item.offset) {
		annotation.offset.set(item.offset[0], item.offset[1], item.offset[2]);
	}
	return annotation;
}

function loadAnnotations(viewer: any, data: any): void {
	if (!data) return;

	const findDuplicate = (item: any) => {
		let duplicate: any = null;
		viewer.scene.annotations.traverse((a: any) => {
			if (a.uuid === item.uuid) {
				duplicate = a;
			}
		});
		return duplicate;
	};

	const traverse = (item: any, parent: any) => {
		const duplicate = findDuplicate(item);
		if (duplicate) return;

		const annotation = loadAnnotationItem(item);
		if (item.children) {
			for (const childItem of item.children) {
				traverse(childItem, annotation);
			}
		}
		parent.add(annotation);
	};

	for (const item of data) {
		traverse(item, viewer.scene.annotations);
	}
}

function loadProfile(viewer: any, data: any): void {
	const { name, points } = data;
	const duplicate = viewer.scene.profiles.find((p: any) => p.uuid === data.uuid);
	if (duplicate) return;

	const profile = new Profile();
	profile.name = name;
	profile.uuid = data.uuid;
	profile.setWidth(data.width);

	for (const point of points) {
		profile.addMarker(new THREE.Vector3(point[0], point[1], point[2]));
	}
	viewer.scene.addProfile(profile);
}

function loadClassification(viewer: any, data: any): void {
	if (!data) return;
	viewer.setClassifications?.(data);
}

export async function loadProject(viewer: any, data: any): Promise<void> {
	if (data.type !== 'Potree') {
		console.error('not a valid Potree project');
		return;
	}

	loadSettings(viewer, data.settings);
	loadView(viewer, data.view);

	const pointcloudPromises: Array<Promise<any>> = [];
	if (data.pointclouds) {
		for (const pointcloud of data.pointclouds) {
			const promise = loadPointCloud(viewer, pointcloud);
			pointcloudPromises.push(promise);
		}
	}

	if (data.measurements) {
		for (const measure of data.measurements) {
			loadMeasurement(viewer, measure);
		}
	}

	if (data.volumes) {
		for (const volume of data.volumes) {
			loadVolume(viewer, volume);
		}
	}

	if (data.polygonClipVolumes) {
		for (const volume of data.polygonClipVolumes) {
			loadPolygonClipVolume(viewer, volume);
		}
	}

	if (data.cameraAnimations) {
		for (const animation of data.cameraAnimations) {
			loadCameraAnimation(viewer, animation);
		}
	}

	if (data.profiles) {
		for (const profile of data.profiles) {
			loadProfile(viewer, profile);
		}
	}

	if (data.orientedImages) {
		for (const images of data.orientedImages) {
			loadOrientedImages(viewer, images);
		}
	}

	loadAnnotations(viewer, data.annotations);
	loadClassification(viewer, data.classification);

	// Restored clip volumes must be included in the next visibility pass; the
	// scene add/remove events do not invalidate the node cache on their own.
	markVisibilityDirty();

	Utils.waitAny(pointcloudPromises).then(() => {
		if (data.geopackages) {
			for (const geopackage of data.geopackages) {
				loadGeopackage(viewer, geopackage);
			}
		}
	});

	await Promise.all(pointcloudPromises);
	markVisibilityDirty();
}
