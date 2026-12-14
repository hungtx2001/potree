export enum CameraMode {
	PERSPECTIVE = 0,
	ORTHOGRAPHIC = 1,
	VR = 2,
}

export enum PointSizeType {
	FIXED = 0,
	ATTENUATED = 1,
	ADAPTIVE = 2,
}

export enum PointShape {
	SQUARE = 0,
	CIRCLE = 1,
	PARABOLOID = 2,
}

export enum PointColorType {
	RGB = 0,
	COLOR = 1,
	DEPTH = 2,
	HEIGHT = 3,
	// oxlint-disable-next-line no-duplicate-enum-values -- legacy name kept for numeric compatibility
	ELEVATION = 3,
	INTENSITY = 4,
	INTENSITY_GRADIENT = 5,
	LOD = 6,
	// oxlint-disable-next-line no-duplicate-enum-values -- legacy name kept for numeric compatibility
	LEVEL_OF_DETAIL = 6,
	POINT_INDEX = 7,
	CLASSIFICATION = 8,
	RETURN_NUMBER = 9,
	SOURCE = 10,
	NORMAL = 11,
	PHONG = 12,
	RGB_HEIGHT = 13,
	GPS_TIME = 14,
	COMPOSITE = 15,
}

export enum ClipTask {
	NONE = 0,
	HIGHLIGHT = 1,
	SHOW_INSIDE = 2,
	SHOW_OUTSIDE = 3,
}

// Values are the GLSL protocol constants in pointcloud.vert
// (`CLIPMETHOD_INSIDE_ANY`/`CLIPMETHOD_INSIDE_ALL`).
export enum ClipMethod {
	INSIDE_ANY = 0,
	INSIDE_ALL = 1,
}

export enum ElevationGradientRepeat {
	CLAMP = 0,
	REPEAT = 1,
	MIRRORED_REPEAT = 2,
}

/** Unit definition used by measurement labels: numeric factor and display suffix. */
export interface LengthUnit {
	code: string;
	unitspermeter: number;
}

/** Reference `src/defines.js` LengthUnits; `FEET_US` is the US survey foot (3937/1200). */
export const LengthUnits = {
	METER: { code: 'm', unitspermeter: 1.0 },
	FEET: { code: 'ft', unitspermeter: 3.28084 },
	FEET_US: { code: 'ft (US)', unitspermeter: 3937 / 1200 },
	INCH: { code: '\u2033', unitspermeter: 39.3701 },
} as const satisfies Record<string, LengthUnit>;
export type LengthUnits = (typeof LengthUnits)[keyof typeof LengthUnits];

export const MOUSE = {
	LEFT: 0b0001,
	RIGHT: 0b0010,
	MIDDLE: 0b0100,
} as const;
export type MOUSE = (typeof MOUSE)[keyof typeof MOUSE];

export enum TreeType {
	OCTREE = 0,
	KDTREE = 1,
}

export const KeyCodes = {
	LEFT: 37,
	UP: 38,
	RIGHT: 39,
	BOTTOM: 40,
	DELETE: 46,

	A: 'A'.charCodeAt(0),
	S: 'S'.charCodeAt(0),
	D: 'D'.charCodeAt(0),
	W: 'W'.charCodeAt(0),
	Q: 'Q'.charCodeAt(0),
	E: 'E'.charCodeAt(0),
	R: 'R'.charCodeAt(0),
	F: 'F'.charCodeAt(0),
} as const;
export type KeyCodes = (typeof KeyCodes)[keyof typeof KeyCodes];

export { PointAttribute, PointAttributes, PointAttributeTypes, type PointAttributeType } from './loader/PointAttributes.js';

import type { PointCloudOctree } from './octree/PointCloudOctree.js';
import type { PointCloudArena4D } from './arena4d/PointCloudArena4D.js';

/** Point cloud tree returned by any supported loader (`loadPointCloud`, VPC). */
export type LoadedPointCloud = PointCloudOctree | PointCloudArena4D;

export interface LoadPointCloudResult {
	type: 'pointcloud_loaded' | 'loading_failed';
	pointcloud?: LoadedPointCloud;
	error?: Error;
}

export interface LoadPointCloudOptions {
	/** Aborts the metadata request and rejects with an `AbortError`. */
	signal?: AbortSignal;
}
