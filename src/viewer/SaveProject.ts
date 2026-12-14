import { PointSizeType } from '../core/types.js';
import { BoxVolume, SphereVolume } from '../core/tools/Volume.js';
import { ClipVolume } from '../core/tools/ClipVolume.js';

function createPointcloudData(pointcloud: any): any {
	const material = pointcloud.material;
	const ranges: Array<{ name: string; value: any }> = [];

	if (material.ranges) {
		for (const [name, value] of material.ranges) {
			ranges.push({ name, value });
		}
	}

	if (typeof material.elevationRange?.[0] === 'number') {
		ranges.push({
			name: 'elevationRange',
			value: material.elevationRange
		});
	}
	if (typeof material.intensityRange?.[0] === 'number') {
		ranges.push({
			name: 'intensityRange',
			value: material.intensityRange
		});
	}

	const entry = Object.entries(PointSizeType).find((e) => e[1] === material.pointSizeType);
	const pointSizeTypeName = entry ? entry[0] : 'ATTENUATED';

	const jsonMaterial = {
		activeAttributeName: material.activeAttributeName,
		ranges: ranges,
		size: material.size,
		minSize: material.minSize,
		pointSizeType: pointSizeTypeName,
		matcap: material.matcap
	};

	return {
		name: pointcloud.name,
		url: pointcloud.pcoGeometry?.url || '',
		position: pointcloud.position.toArray(),
		rotation: pointcloud.rotation.toArray(),
		scale: pointcloud.scale.toArray(),
		material: jsonMaterial
	};
}

function createProfileData(profile: any): any {
	return {
		uuid: profile.uuid,
		name: profile.name,
		points: profile.points.map((p: any) => p.toArray()),
		height: profile.height,
		width: profile.width
	};
}

/**
 * Stable volume type for project files. `constructor.name` is minified in the
 * published bundle (e.g. `Pe`), which made SphereVolume load back as BoxVolume.
 */
function volumeType(volume: unknown): string {
	if (volume instanceof SphereVolume) return 'SphereVolume';
	if (volume instanceof BoxVolume) return 'BoxVolume';
	if (volume instanceof ClipVolume) return 'ClipVolume';
	return 'Volume';
}

function createVolumeData(volume: any): any {
	return {
		uuid: volume.uuid,
		type: volumeType(volume),
		name: volume.name,
		position: volume.position.toArray(),
		rotation: volume.rotation.toArray(),
		scale: volume.scale.toArray(),
		visible: volume.visible,
		clip: volume.clip
	};
}

interface Vec3Like {
	toArray(): number[];
}

interface Matrix4Like {
	elements: ArrayLike<number>;
}

interface PolygonClipVolumeLike {
	uuid: string;
	name: string;
	initialized?: boolean;
	visible?: boolean;
	markers?: Array<{ position: Vec3Like }>;
	viewMatrix?: Matrix4Like;
	projMatrix?: Matrix4Like;
	camera?: {
		type?: string;
		position: Vec3Like;
		quaternion: Vec3Like;
		rotation?: { order?: string };
	};
}

/**
 * Polygon clip volumes carry a frozen camera and NDC marker positions; the shader
 * rebuilds `proj * view * world` from these exact matrices. Save the matrices
 * verbatim so a round-trip cannot drift through `updateProjectionMatrix()`.
 */
function createPolygonClipVolumeData(volume: PolygonClipVolumeLike): unknown {
	const camera = volume.camera;

	return {
		uuid: volume.uuid,
		name: volume.name,
		initialized: Boolean(volume.initialized),
		visible: volume.visible !== false,
		markers: (volume.markers || []).map((marker) => marker.position.toArray()),
		viewMatrix: volume.viewMatrix ? Array.from(volume.viewMatrix.elements) : null,
		projMatrix: volume.projMatrix ? Array.from(volume.projMatrix.elements) : null,
		camera: camera ? {
			type: camera.type || 'PerspectiveCamera',
			position: camera.position.toArray(),
			quaternion: camera.quaternion.toArray(),
			rotationOrder: camera.rotation?.order || 'XYZ'
		} : null
	};
}

function createCameraAnimationData(animation: any): any {
	const controlPoints = animation.controlPoints.map((cp: any) => ({
		position: cp.position.toArray(),
		target: cp.target.toArray()
	}));

	return {
		uuid: animation.uuid,
		name: animation.name,
		duration: animation.duration,
		t: animation.t,
		curveType: animation.curveType,
		visible: animation.visible,
		controlPoints: controlPoints
	};
}

function createMeasurementData(measurement: any): any {
	const data: any = {
		uuid: measurement.uuid,
		name: measurement.name,
		points: measurement.points.map((p: any) => p.position.toArray()),
		showDistances: measurement.showDistances,
		showCoordinates: measurement.showCoordinates,
		showArea: measurement.showArea,
		closed: measurement.closed,
		showAngles: measurement.showAngles,
		showHeight: measurement.showHeight,
		showCircle: measurement.showCircle,
		showAzimuth: measurement.showAzimuth,
		showEdges: measurement.showEdges,
		color: measurement.color?.toArray?.() || [1, 1, 1]
	};

	// Reference origin/feature/webodm-sync SaveProject: measurement kind/display and the
	// perpendicular tool's fitted normal (stored as a third point) survive a save/load cycle.
	if (measurement.kind) {
		data.kind = measurement.kind;
	}
	if (measurement.display === 'latlon') {
		data.display = measurement.display;
	}
	if (measurement.latlon) {
		data.latlon = measurement.latlon;
	}
	if (measurement.kind === 'perpendicular' && measurement.normal && measurement.points.length === 2) {
		data.points.push(measurement.points[0].position.clone().add(measurement.normal).toArray());
	}

	return data;
}

function createOrientedImagesData(images: any): any {
	return {
		cameraParamsPath: images.cameraParamsPath,
		imageParamsPath: images.imageParamsPath
	};
}

function createGeopackageData(geopackage: any): any {
	return {
		path: geopackage.path
	};
}

function createAnnotationData(annotation: any): any {
	const data: any = {
		uuid: annotation.uuid,
		title: annotation.title?.toString() || '',
		description: annotation.description,
		link: annotation.link || '',
		position: annotation.position.toArray(),
		offset: annotation.offset?.toArray?.() || [0, 0, 0],
		children: []
	};

	if (annotation.cameraPosition) {
		data.cameraPosition = annotation.cameraPosition.toArray();
	}

	if (annotation.cameraTarget) {
		data.cameraTarget = annotation.cameraTarget.toArray();
	}

	if (typeof annotation.radius !== 'undefined') {
		data.radius = annotation.radius;
	}

	return data;
}

function createAnnotationsData(viewer: any): any[] {
	const map = new Map<any, any>();

	viewer.scene.annotations.traverseDescendants((a: any) => {
		const aData = createAnnotationData(a);
		map.set(a, aData);
	});

	for (const [annotation, data] of map) {
		for (const child of annotation.children) {
			const childData = map.get(child);
			if (childData) {
				data.children.push(childData);
			}
		}
	}

	return viewer.scene.annotations.children.map((a: any) => map.get(a)).filter(Boolean);
}

function createSettingsData(viewer: any): any {
	return {
		pointBudget: viewer.getPointBudget?.(),
		fov: viewer.getFOV?.(),
		edlEnabled: viewer.getEDLEnabled?.(),
		edlRadius: viewer.getEDLRadius?.(),
		edlStrength: viewer.getEDLStrength?.(),
		background: viewer.getBackground?.(),
		minNodeSize: viewer.getMinNodeSize?.(),
		showBoundingBoxes: viewer.getShowBoundingBox?.(),
		// Clip mode is project state: it decides which nodes/points survive.
		clipTask: viewer.getClipTask?.(),
		clipMethod: viewer.getClipMethod?.()
	};
}

function createViewData(viewer: any): any {
	const view = viewer.scene.view;
	return {
		position: view.position.toArray(),
		target: view.getPivot().toArray()
	};
}

function createClassificationData(viewer: any): any {
	return viewer.classifications || {};
}

export function saveProject(viewer: any): any {
	const scene = viewer.scene;

	return {
		type: 'Potree',
		version: 2.0,
		settings: createSettingsData(viewer),
		view: createViewData(viewer),
		classification: createClassificationData(viewer),
		pointclouds: scene.pointclouds.map(createPointcloudData),
		measurements: scene.measurements.map(createMeasurementData),
		volumes: scene.volumes.map(createVolumeData),
		polygonClipVolumes: (scene.polygonClipVolumes || []).map(
			(volume: PolygonClipVolumeLike) => createPolygonClipVolumeData(volume)
		),
		cameraAnimations: scene.cameraAnimations.map(createCameraAnimationData),
		profiles: scene.profiles.map(createProfileData),
		annotations: createAnnotationsData(viewer),
		orientedImages: scene.orientedImages.map(createOrientedImagesData),
		geopackages: scene.geopackages.map(createGeopackageData)
	};
}
