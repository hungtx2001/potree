import * as THREE from 'three';
import { PointAttributes } from './PointAttributes.js';
import { updateAttributeRange } from './attributeMapping.js';

/** Subset of a worker decode message that this module uploads as geometry attributes. */
export interface DecodedAttributeMessage {
	gpsTime?: ArrayBuffer;
	gpsMeta?: { offset: number; range: number };
	normal?: ArrayBuffer;
	extras?: Record<string, ArrayBuffer>;
	extraRanges?: Record<string, [number, number]>;
	ranges?: Record<string, [number, number]>;
}

/**
 * Upload node-relative GPS time, normals and extra dimensions produced by the
 * EPT/COPC/LAS decoders, and merge their ranges into the dataset attribute table.
 *
 * GPS buffers hold `absolute - nodeMin` so the float32 keeps sub-unit precision;
 * the metadata lets the renderer map them back to the dataset-wide range.
 * Extra buffers hold raw values and are normalized by the renderer.
 */
export function applyDecodedAttributes(
	geometry: THREE.BufferGeometry,
	message: DecodedAttributeMessage,
	pointAttributes?: PointAttributes | null
): string[] {
	const applied: string[] = [];
	const declares = (name: string) => !pointAttributes
		|| pointAttributes.attributes.some((attribute) => attribute.name === name);

	if (message.gpsTime && message.gpsMeta && declares('gps-time')) {
		const { offset, range } = message.gpsMeta;
		const attribute = new THREE.BufferAttribute(new Float32Array(message.gpsTime), 1);
		Object.assign(attribute, { potree: { offset, scale: 1, range: [offset, offset + range] } });
		geometry.setAttribute('gps-time', attribute);
		applied.push('gps-time');
		if (pointAttributes) {
			updateAttributeRange(pointAttributes, 'gps-time', [offset, offset + range]);
		}
	}

	if (message.normal && declares('normal')) {
		geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(message.normal), 3));
		applied.push('normal');
	}

	if (message.extras) {
		for (const name in message.extras) {
			if (!declares(name)) continue;
			const range = message.extraRanges?.[name] ?? [0, 1];
			const attribute = new THREE.BufferAttribute(new Float32Array(message.extras[name]), 1);
			Object.assign(attribute, { potree: { offset: 0, scale: 1, range: [range[0], range[1]] } });
			geometry.setAttribute(name, attribute);
			applied.push(name);
			if (pointAttributes) {
				updateAttributeRange(pointAttributes, name, range);
			}
		}
	}

	if (pointAttributes && message.ranges) {
		for (const name in message.ranges) {
			updateAttributeRange(pointAttributes, name, message.ranges[name]);
		}
	}

	return applied;
}
