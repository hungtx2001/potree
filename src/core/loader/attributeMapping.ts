/**
 * Mapping between dataset metadata (EPT schema, COPC/LAS header, extra bytes)
 * and the attribute table the renderer/UI expect.
 *
 * Kept free of THREE so workers and unit tests can share it.
 */
import {
	PointAttribute,
	PointAttributes,
	PointAttributeTypes,
	hasNormalAttribute,
	PointAttributeType,
} from './PointAttributes.js';

export interface EptSchemaDimension {
	name: string;
	type: 'signed' | 'unsigned' | 'float' | string;
	size: number;
	scale?: number;
	offset?: number;
}

export interface LasExtraByte {
	name: string;
	type?: string;
	size?: number;
	length?: number;
}

/** LAS point record formats that carry a GPS time (LAS 1.0-1.4). */
const LAS_GPS_TIME_FORMATS = new Set([1, 3, 6, 7, 8, 10]);
/** LAS point record formats that carry RGB. */
const LAS_COLOR_FORMATS = new Set([2, 3, 5, 7, 8, 10]);

export function lasHasGpsTime(pointFormatId: number): boolean {
	return LAS_GPS_TIME_FORMATS.has(pointFormatId);
}

export function lasHasColor(pointFormatId: number): boolean {
	return LAS_COLOR_FORMATS.has(pointFormatId);
}

/** Byte offset of the GPS time double inside a legacy LAS 1.0-1.2 record. */
export function legacyLasGpsOffset(pointFormatId: number): number | null {
	switch (pointFormatId) {
		case 1: return 20;
		case 3: return 20;
		default: return null;
	}
}

function eptDimensionType(dim: EptSchemaDimension): PointAttributeType {
	if (dim.type === 'float') {
		return dim.size === 8 ? PointAttributeTypes.DATA_TYPE_DOUBLE : PointAttributeTypes.DATA_TYPE_FLOAT;
	}
	if (dim.type === 'signed') {
		switch (dim.size) {
			case 1: return PointAttributeTypes.DATA_TYPE_INT8;
			case 2: return PointAttributeTypes.DATA_TYPE_INT16;
			case 4: return PointAttributeTypes.DATA_TYPE_INT32;
			default: return PointAttributeTypes.DATA_TYPE_INT64;
		}
	}
	switch (dim.size) {
		case 1: return PointAttributeTypes.DATA_TYPE_UINT8;
		case 2: return PointAttributeTypes.DATA_TYPE_UINT16;
		case 4: return PointAttributeTypes.DATA_TYPE_UINT32;
		default: return PointAttributeTypes.DATA_TYPE_UINT64;
	}
}

function extraByteType(eb: LasExtraByte): PointAttributeType {
	const size = eb.size ?? eb.length ?? 4;
	const type = String(eb.type ?? '');
	if (type === 'float' || type === 'f') {
		return size === 8 ? PointAttributeTypes.DATA_TYPE_DOUBLE : PointAttributeTypes.DATA_TYPE_FLOAT;
	}
	if (type === 'signed' || type === 'int') {
		switch (size) {
			case 1: return PointAttributeTypes.DATA_TYPE_INT8;
			case 2: return PointAttributeTypes.DATA_TYPE_INT16;
			case 4: return PointAttributeTypes.DATA_TYPE_INT32;
			default: return PointAttributeTypes.DATA_TYPE_INT64;
		}
	}
	switch (size) {
		case 1: return PointAttributeTypes.DATA_TYPE_UINT8;
		case 2: return PointAttributeTypes.DATA_TYPE_UINT16;
		case 4: return PointAttributeTypes.DATA_TYPE_UINT32;
		default: return PointAttributeTypes.DATA_TYPE_UINT64;
	}
}

const EPT_STANDARD = new Set([
	'X', 'Y', 'Z',
	'Intensity', 'Classification', 'ReturnNumber', 'NumberOfReturns', 'PointSourceId',
	'GpsTime', 'Red', 'Green', 'Blue',
	'NormalX', 'NormalY', 'NormalZ',
]);

/**
 * Attribute table for an EPT dataset: standard dimensions get their renderer
 * name, every other schema dimension is exposed as an extra attribute so the
 * material can select it.
 */
export function attributesFromEptSchema(schema: EptSchemaDimension[]): PointAttributes {
	const attributes = new PointAttributes();
	const byName = new Map(schema.map((dim) => [dim.name, dim]));

	if (byName.has('X') && byName.has('Y') && byName.has('Z')) {
		attributes.add(PointAttribute.POSITION_CARTESIAN);
	}
	if (byName.has('Intensity')) {
		attributes.add(new PointAttribute('intensity', PointAttributeTypes.DATA_TYPE_UINT16, 1));
	}
	if (byName.has('Classification')) {
		attributes.add(new PointAttribute('classification', PointAttributeTypes.DATA_TYPE_UINT8, 1));
	}
	if (byName.has('ReturnNumber')) {
		attributes.add(new PointAttribute('return number', PointAttributeTypes.DATA_TYPE_UINT8, 1));
	}
	if (byName.has('NumberOfReturns')) {
		attributes.add(new PointAttribute('number of returns', PointAttributeTypes.DATA_TYPE_UINT8, 1));
	}
	if (byName.has('PointSourceId')) {
		attributes.add(new PointAttribute('source id', PointAttributeTypes.DATA_TYPE_UINT16, 1));
	}
	if (byName.has('GpsTime')) {
		// Uploaded as node-relative float32; the declared double is not.
		attributes.add(new PointAttribute('gps-time', PointAttributeTypes.DATA_TYPE_FLOAT, 1));
	}
	if (byName.has('Red') && byName.has('Green') && byName.has('Blue')) {
		attributes.add(new PointAttribute('rgba', PointAttributeTypes.DATA_TYPE_UINT8, 4));
	}
	if (hasNormalAttribute(byName.keys())) {
		attributes.add(new PointAttribute('normal', PointAttributeTypes.DATA_TYPE_FLOAT, 3));
	}

	for (const dim of schema) {
		if (EPT_STANDARD.has(dim.name)) continue;
		if (attributes.attributes.some((attribute) => attribute.name === dim.name)) continue;
		attributes.add(new PointAttribute(dim.name, eptDimensionType(dim), 1));
	}

	return attributes;
}

/** LAS/COPC attribute table from the point record format and extra bytes. */
export function attributesFromLasHeader(
	pointFormatId: number,
	extraBytes: LasExtraByte[] = []
): PointAttributes {
	const attributes = new PointAttributes();
	attributes.add(PointAttribute.POSITION_CARTESIAN);
	attributes.add(new PointAttribute('intensity', PointAttributeTypes.DATA_TYPE_UINT16, 1));
	attributes.add(new PointAttribute('classification', PointAttributeTypes.DATA_TYPE_UINT8, 1));
	attributes.add(new PointAttribute('return number', PointAttributeTypes.DATA_TYPE_UINT8, 1));
	attributes.add(new PointAttribute('number of returns', PointAttributeTypes.DATA_TYPE_UINT8, 1));
	attributes.add(new PointAttribute('source id', PointAttributeTypes.DATA_TYPE_UINT16, 1));
	if (lasHasGpsTime(pointFormatId)) {
		attributes.add(new PointAttribute('gps-time', PointAttributeTypes.DATA_TYPE_FLOAT, 1));
	}
	if (lasHasColor(pointFormatId)) {
		attributes.add(new PointAttribute('rgba', PointAttributeTypes.DATA_TYPE_UINT8, 4));
	}

	for (const eb of extraBytes) {
		if (['NormalX', 'NormalY', 'NormalZ'].includes(eb.name)) continue;
		if (attributes.attributes.some((attribute) => attribute.name === eb.name)) continue;
		attributes.add(new PointAttribute(eb.name, extraByteType(eb), 1));
	}
	if (hasNormalAttribute(extraBytes.map((eb) => eb.name))) {
		attributes.add(new PointAttribute('normal', PointAttributeTypes.DATA_TYPE_FLOAT, 3));
	}

	return attributes;
}

/** Add the attributes a LAS/LAZ payload actually carries if the static table lacks them. */
export function ensureLasAttributes(pointAttributes: PointAttributes, pointFormatId: number): void {
	const has = (name: string) => pointAttributes.attributes.some((attribute) => attribute.name === name);
	if (lasHasGpsTime(pointFormatId) && !has('gps-time')) {
		pointAttributes.add(new PointAttribute('gps-time', PointAttributeTypes.DATA_TYPE_FLOAT, 1));
	}
	if (lasHasColor(pointFormatId) && !has('rgba')) {
		pointAttributes.add(new PointAttribute('rgba', PointAttributeTypes.DATA_TYPE_UINT8, 4));
	}
}

export interface AttributeRangeMeta {
	offset: number;
	scale: number;
	range: [number, number];
}

/** Metadata attached to a BufferAttribute so the renderer can normalize it. */
export function bufferMetadata(range: [number, number], offset: number): AttributeRangeMeta {
	const size = range[1] - range[0];
	const scale = Number.isFinite(size) && size > 0 ? 1 / size : 1;
	return { offset, scale, range: [range[0], range[1]] };
}

/** Merge a decoded node range into the dataset-wide attribute range. */
export function updateAttributeRange(
	pointAttributes: PointAttributes,
	name: string,
	range: [number, number]
): PointAttribute | null {
	const attribute = pointAttributes.attributes.find((candidate) => candidate.name === name) ?? null;
	if (!attribute) return null;
	if (!Number.isFinite(attribute.range[0])) {
		attribute.range = [range[0], range[1]];
	} else {
		attribute.range[0] = Math.min(attribute.range[0], range[0]);
		attribute.range[1] = Math.max(attribute.range[1], range[1]);
	}
	// initialRange is an immutable snapshot used as the default display range.
	if (!attribute.initialRange) {
		attribute.initialRange = [attribute.range[0], attribute.range[1]];
	}
	return attribute;
}
