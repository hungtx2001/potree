import * as THREE from 'three';

export interface ExportablePoint {
	x: number;
	y: number;
	z: number;
	intensity?: number;
	classification?: number;
	color?: [number, number, number];
	mileage?: number;
	returnNumber?: number;
	numberOfReturns?: number;
	pointSourceID?: number;
}

export interface ExportableMeasurement {
	type: string;
	name?: string;
	points: ExportablePoint[];
	closed?: boolean;
	showDistances?: boolean;
	showArea?: boolean;
	edgeLabels?: { position: { x: number; y: number; z: number }; text: string }[];
	areaLabel?: { position: { x: number; y: number; z: number }; text: string };
}

/** A position in WGS84: [longitude degrees, latitude degrees, ellipsoidal height metres]. */
export type Wgs84Position = readonly [number, number, number];

/**
 * Converts a source-CRS scene coordinate to WGS84.
 * Receives the scene x, y, z (metres) and returns [lon, lat, height] in degrees/metres.
 */
export type GeoJSONTransform = (x: number, y: number, z: number) => Wgs84Position;

/** Minimal structural interface for a proj4 converter (avoids importing proj4 here). */
export interface Proj4ConverterLike {
	forward(coords: number[]): number[];
}

/** Minimal structural interface for the proj4 module: `proj4(from, to)` returns a converter. */
export interface Proj4Like {
	(from: string, to: string): Proj4ConverterLike;
}

export interface GeoJSONOptions {
	/**
	 * Mandatory for projected/scene coordinates. Injected by the caller, e.g.
	 * `(x, y, z) => { const [lon, lat] = proj4('EPSG:32632', 'WGS84', [x, y]); return [lon, lat, z]; }`.
	 */
	transform?: GeoJSONTransform;
	/** Set to true when the input is already WGS84 lon/lat/height. Enables the identity transform. */
	geographic?: boolean;
	/** Decimal places for longitude/latitude. RFC 7946 recommends at most 6. Default 7 (~1 cm). */
	precision?: number;
	/** Decimal places for the height, in metres. Default 3 (1 mm). */
	heightPrecision?: number;
	/** Source CRS label, recorded on each feature's properties for traceability. */
	sourceCrs?: string;
}

export interface CSVOptions {
	delimiter?: string;
	precision?: number;
	includeHeader?: boolean;
}

export interface DXFOptions {
	mode?: '2d' | '3d';
	layerName?: string;
	/** Drawing units for $INSUNITS. 6 = metres (default), 1 = inches, 2 = feet. */
	units?: number;
}

export interface LASOptions {
	/** Quantisation scale in metres per axis. Preserved from the source dataset when supplied. */
	scale?: number | [number, number, number];
	/** Quantisation offset per axis. Preserved from the source dataset when supplied. */
	offset?: { x: number; y: number; z: number } | [number, number, number];
	creationDayOfYear?: number;
	creationYear?: number;
	systemIdentifier?: string;
	generatingSoftware?: string;
}

const WGS84_BOUNDS = {
	lon: 180,
	lat: 90,
};

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

/** RFC 4180 field escaping. */
export function escapeCSVField(value: string, delimiter: string): string {
	const needsQuotes = value.includes(delimiter) || value.includes('"') || value.includes('\n') || value.includes('\r');
	if (!needsQuotes) return value;
	return `"${value.replace(/"/g, '""')}"`;
}

function roundTo(value: number, digits: number): number {
	if (!Number.isFinite(value)) return value;
	const rounded = Number(value.toFixed(digits));
	// Normalise negative zero so output is deterministic.
	return Object.is(rounded, -0) ? 0 : rounded;
}

function isFinitePoint(p: { x: number; y: number; z: number }): boolean {
	return Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
}

/** Signed area of a lon/lat ring (positive = counter-clockwise, RFC 7946 exterior winding). */
function signedRingArea(ring: readonly Wgs84Position[]): number {
	let area = 0;
	for (let i = 0; i < ring.length - 1; i++) {
		const a = ring[i];
		const b = ring[i + 1];
		area += a[0] * b[1] - b[0] * a[1];
	}
	return area / 2;
}

/**
 * Universal CAD, GIS & Point Cloud Data Exporter (Pure TypeScript, Headless, Zero jQuery)
 */
export class Exporters {
	/**
	 * Wraps an injected proj4 module into a [lon, lat, height] transform.
	 * Example: `Exporters.createGeoJSONTransform(proj4, { from: 'EPSG:32632' })`.
	 */
	static createGeoJSONTransform(
		proj4: Proj4Like,
		options: { from: string; to?: string; heightOffset?: number }
	): GeoJSONTransform {
		const to = options.to ?? 'WGS84';
		const heightOffset = options.heightOffset ?? 0;
		const converter = proj4(options.from, to);

		return (x, y, z) => {
			const projected = converter.forward([x, y]);
			if (!projected || projected.length < 2 || !Number.isFinite(projected[0]) || !Number.isFinite(projected[1])) {
				throw new Error(`Exporters: projection from ${options.from} to ${to} produced an invalid coordinate for (${x}, ${y})`);
			}
			return [projected[0], projected[1], z + heightOffset];
		};
	}

	/**
	 * Exports polyline or polygon measurements to an RFC 7946 GeoJSON FeatureCollection.
	 *
	 * RFC 7946 positions are `[longitude, latitude, altitude?]` in WGS84 degrees and metres.
	 * Scene coordinates are projected, so a transform **must** be supplied unless
	 * `geographic: true`. This function is a pure (headless) function.
	 */
	static toGeoJSON(
		objects: (ExportableMeasurement | { type: string; name?: string; points: ExportablePoint[] })[],
		options: GeoJSONOptions = {}
	): string {
		const precision = options.precision ?? 7;
		const heightPrecision = options.heightPrecision ?? 3;

		let transform: GeoJSONTransform;
		if (options.transform) {
			transform = options.transform;
		} else if (options.geographic) {
			transform = (x, y, z) => [x, y, z];
		} else {
			throw new Error(
				'Exporters.toGeoJSON: scene coordinates are projected and cannot be written as GeoJSON. ' +
					'Pass options.transform (e.g. Exporters.createGeoJSONTransform(proj4, { from: "EPSG:xxxx" })) ' +
					'or options.geographic = true when the input is already WGS84.'
			);
		}

		const project = (p: { x: number; y: number; z: number }): Wgs84Position => {
			if (!isFinitePoint(p)) {
				throw new Error(`Exporters.toGeoJSON: non-finite coordinate (${p.x}, ${p.y}, ${p.z})`);
			}
			const [lon, lat, height] = transform(p.x, p.y, p.z);
			if (!Number.isFinite(lon) || !Number.isFinite(lat) || !Number.isFinite(height)) {
				throw new Error(`Exporters.toGeoJSON: transform returned a non-finite position for (${p.x}, ${p.y}, ${p.z})`);
			}
			if (Math.abs(lon) > WGS84_BOUNDS.lon || Math.abs(lat) > WGS84_BOUNDS.lat) {
				throw new Error(
					`Exporters.toGeoJSON: transform produced (${lon}, ${lat}) outside WGS84 bounds; ` +
						'it must return [longitude, latitude, height].'
				);
			}
			return [roundTo(lon, precision), roundTo(lat, precision), roundTo(height, heightPrecision)];
		};

		const features: Record<string, unknown>[] = [];

		for (let idx = 0; idx < objects.length; idx++) {
			const obj = objects[idx];
			const pts = obj.points;
			if (!pts || pts.length === 0) continue;

			const name = obj.name || `${obj.type}_${idx + 1}`;
			const properties: Record<string, unknown> = { name, type: obj.type };
			if (options.sourceCrs) properties.sourceCrs = options.sourceCrs;

			const positions = pts.map(project);

			if (positions.length === 1) {
				features.push({
					type: 'Feature',
					id: idx + 1,
					properties,
					geometry: { type: 'Point', coordinates: positions[0] },
				});
			} else if (obj.type === 'Area' || obj.type === 'Polygon' || (obj as ExportableMeasurement).closed) {
				const ring = Exporters.buildClosedRing(positions);
				features.push({
					type: 'Feature',
					id: idx + 1,
					properties,
					geometry: { type: 'Polygon', coordinates: [ring] },
				});
			} else {
				features.push({
					type: 'Feature',
					id: idx + 1,
					properties,
					geometry: { type: 'LineString', coordinates: positions },
				});
			}

			const m = obj as ExportableMeasurement;
			if (m.showDistances && m.edgeLabels) {
				for (const label of m.edgeLabels) {
					if (!isFinitePoint(label.position)) {
						throw new Error('Exporters.toGeoJSON: edge label has a non-finite position');
					}
					features.push({
						type: 'Feature',
						geometry: { type: 'Point', coordinates: project(label.position) },
						properties: { distance: label.text, parent: name },
					});
				}
			}

			if (m.showArea && m.areaLabel) {
				if (!isFinitePoint(m.areaLabel.position)) {
					throw new Error('Exporters.toGeoJSON: area label has a non-finite position');
				}
				features.push({
					type: 'Feature',
					geometry: { type: 'Point', coordinates: project(m.areaLabel.position) },
					properties: { area: m.areaLabel.text, parent: name },
				});
			}
		}

		return JSON.stringify({ type: 'FeatureCollection', features }, null, 2);
	}

	/**
	 * Normalises a position list into a closed, counter-clockwise LinearRing (RFC 7946 §3.1.6).
	 * Drops consecutive duplicates, guarantees the first == last position and at least 4 positions.
	 */
	static buildClosedRing(positions: Wgs84Position[]): Wgs84Position[] {
		const ring: Wgs84Position[] = [];
		for (const position of positions) {
			const previous = ring[ring.length - 1];
			if (previous && previous[0] === position[0] && previous[1] === position[1] && previous[2] === position[2]) {
				continue;
			}
			ring.push(position);
		}

		if (ring.length > 0) {
			const first = ring[0];
			const last = ring[ring.length - 1];
			if (first[0] !== last[0] || first[1] !== last[1]) {
				ring.push(first);
			}
		}

		if (ring.length > 0 && ring.length < 4) {
			throw new Error(
				`Exporters.toGeoJSON: polygon ring needs at least 4 positions after removing duplicates, got ${ring.length}`
			);
		}

		if (signedRingArea(ring) < 0) {
			ring.reverse();
		}

		return ring;
	}

	/**
	 * Exports cross-section or point cloud points to CSV.
	 * Coordinates are written as X, Y, Z in the source CRS (scene metres); mileage is optional.
	 */
	static toCSV(points: ExportablePoint[], options: CSVOptions = {}): string {
		const delimiter = options.delimiter ?? ',';
		const precision = options.precision ?? 3;
		const includeHeader = options.includeHeader ?? true;

		const optionalColumns: { header: string; has: (p: ExportablePoint) => boolean; value: (p: ExportablePoint) => string }[] = [
			{
				header: 'ReturnNumber',
				has: (p) => p.returnNumber !== undefined,
				value: (p) => (p.returnNumber === undefined ? '' : String(p.returnNumber)),
			},
			{
				header: 'NumberOfReturns',
				has: (p) => p.numberOfReturns !== undefined,
				value: (p) => (p.numberOfReturns === undefined ? '' : String(p.numberOfReturns)),
			},
			{
				header: 'PointSourceID',
				has: (p) => p.pointSourceID !== undefined,
				value: (p) => (p.pointSourceID === undefined ? '' : String(p.pointSourceID)),
			},
			{
				header: 'Red',
				has: (p) => p.color !== undefined,
				value: (p) => (p.color === undefined ? '' : String(p.color[0])),
			},
			{
				header: 'Green',
				has: (p) => p.color !== undefined,
				value: (p) => (p.color === undefined ? '' : String(p.color[1])),
			},
			{
				header: 'Blue',
				has: (p) => p.color !== undefined,
				value: (p) => (p.color === undefined ? '' : String(p.color[2])),
			},
		];

		const activeOptional = optionalColumns.filter((column) => points.some(column.has));

		const headers = ['Mileage', 'X', 'Y', 'Z', 'Intensity', 'Classification', ...activeOptional.map((c) => c.header)];

		const formatNumber = (value: number | undefined): string => {
			if (value === undefined || Number.isNaN(value)) return '';
			return Number.isFinite(value) ? value.toFixed(precision) : '';
		};

		const rows = points.map((p) => {
			const cells = [
				formatNumber(p.mileage),
				formatNumber(p.x),
				formatNumber(p.y),
				formatNumber(p.z),
				p.intensity === undefined ? '' : String(p.intensity),
				p.classification === undefined ? '' : String(p.classification),
				...activeOptional.map((column) => column.value(p)),
			];
			return cells.map((cell) => escapeCSVField(cell, delimiter)).join(delimiter);
		});

		const lines = includeHeader ? [headers.map((h) => escapeCSVField(h, delimiter)).join(delimiter), ...rows] : rows;
		return lines.join('\r\n');
	}

	/**
	 * Generates an AutoCAD DXF string (R12/AC1009 ASCII).
	 * Supports raw points, 2D cross sections, and polyline/polygon measurements.
	 */
	static toDXF(items: ExportablePoint[] | ExportableMeasurement[], options: DXFOptions = {}): string {
		const mode = options.mode ?? '3d';
		if (mode !== '2d' && mode !== '3d') {
			throw new Error(`Exporters.toDXF: unsupported mode '${String(mode)}'`);
		}
		const layer = Exporters.sanitizeLayerName(options.layerName ?? 'POTREE_DATA');
		const units = options.units ?? 6;

		interface DxfEntity {
			kind: 'point' | 'polyline';
			points: { x: number; y: number; z: number }[];
			closed: boolean;
		}

		// Map source coordinates into drawing coordinates; 2D mode uses mileage/chainage as X and height as Y.
		const mapPoint = (p: ExportablePoint): { x: number; y: number; z: number } => {
			if (!isFinitePoint(p)) {
				throw new Error(`Exporters.toDXF: non-finite coordinate (${p.x}, ${p.y}, ${p.z})`);
			}
			if (mode === '2d') {
				return { x: p.mileage ?? p.x, y: p.z, z: 0 };
			}
			return { x: p.x, y: p.y, z: p.z };
		};

		const entities: DxfEntity[] = [];
		for (const item of items) {
			if ('points' in item) {
				const m = item as ExportableMeasurement;
				if (m.points.length === 0) continue;
				entities.push({
					kind: m.points.length === 1 ? 'point' : 'polyline',
					points: m.points.map(mapPoint),
					closed: m.closed === true || m.type === 'Area' || m.type === 'Polygon',
				});
			} else {
				entities.push({ kind: 'point', points: [mapPoint(item as ExportablePoint)], closed: false });
			}
		}

		const min = new THREE.Vector3(Infinity, Infinity, Infinity);
		const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
		for (const entity of entities) {
			for (const p of entity.points) {
				min.min(p as THREE.Vector3);
				max.max(p as THREE.Vector3);
			}
		}
		if (!Number.isFinite(min.x)) {
			min.set(0, 0, 0);
			max.set(0, 0, 0);
		}

		const f = (value: number): string => value.toFixed(4);

		const lines: string[] = [
			'999', 'DXF created by Potree Universal Exporter',
			'0', 'SECTION',
			'2', 'HEADER',
			'9', '$ACADVER',
			'1', 'AC1009',
			'9', '$INSBASE',
			'10', '0.0', '20', '0.0', '30', '0.0',
			'9', '$EXTMIN',
			'10', f(min.x), '20', f(min.y), '30', f(min.z),
			'9', '$EXTMAX',
			'10', f(max.x), '20', f(max.y), '30', f(max.z),
			'9', '$INSUNITS',
			'70', String(units),
			'0', 'ENDSEC',
			'0', 'SECTION',
			'2', 'TABLES',
			'0', 'TABLE',
			'2', 'LAYER',
			'70', '1',
			'0', 'LAYER',
			'2', layer,
			'70', '0',
			'62', '7',
			'6', 'CONTINUOUS',
			'0', 'ENDTAB',
			'0', 'ENDSEC',
			'0', 'SECTION',
			'2', 'ENTITIES',
		];

		for (const entity of entities) {
			if (entity.kind === 'point') {
				const p = entity.points[0];
				lines.push('0', 'POINT');
				lines.push('8', layer);
				lines.push('10', f(p.x));
				lines.push('20', f(p.y));
				lines.push('30', f(p.z));
				continue;
			}

			// POLYLINE flags: 1 = closed, 8 = 3D polyline (vertices carry Z).
			const flags = (mode === '3d' ? 8 : 0) + (entity.closed ? 1 : 0);
			lines.push('0', 'POLYLINE');
			lines.push('8', layer);
			lines.push('62', '1');
			lines.push('66', '1');
			lines.push('10', '0.0', '20', '0.0', '30', '0.0');
			lines.push('70', String(flags));

			for (const p of entity.points) {
				lines.push('0', 'VERTEX');
				// VERTEX entities conventionally live on layer 0.
				lines.push('8', '0');
				lines.push('10', f(p.x));
				lines.push('20', f(p.y));
				lines.push('30', f(p.z));
				// 32 marks a 3D polyline vertex; a 2D polyline uses ordinary vertices.
				lines.push('70', mode === '3d' ? '32' : '0');
			}
			lines.push('0', 'SEQEND');
		}

		lines.push('0', 'ENDSEC');
		lines.push('0', 'EOF');

		return lines.join('\n');
	}

	/** DXF layer names: up to 31 characters from A-Z, 0-9, `$`, `-`, `_`. */
	static sanitizeLayerName(name: string): string {
		const sanitized = name
			.toUpperCase()
			.replace(/[^A-Z0-9$_-]/g, '_')
			.slice(0, 31);
		return sanitized.length > 0 ? sanitized : 'POTREE_DATA';
	}

	/**
	 * Exports point array to standard ASPRS binary LAS 1.2 format ArrayBuffer (point format 2).
	 */
	static toLAS(points: ExportablePoint[], options: LASOptions = {}): ArrayBuffer {
		for (const p of points) {
			if (!isFinitePoint(p)) {
				throw new Error(`Exporters.toLAS: non-finite coordinate (${p.x}, ${p.y}, ${p.z})`);
			}
		}

		const numPoints = points.length;

		let minX = Infinity, minY = Infinity, minZ = Infinity;
		let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
		for (const p of points) {
			if (p.x < minX) minX = p.x;
			if (p.x > maxX) maxX = p.x;
			if (p.y < minY) minY = p.y;
			if (p.y > maxY) maxY = p.y;
			if (p.z < minZ) minZ = p.z;
			if (p.z > maxZ) maxZ = p.z;
		}
		if (numPoints === 0) {
			minX = minY = minZ = maxX = maxY = maxZ = 0;
		}

		const diagonal = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
		const defaultScale = diagonal > 1000000 ? 0.01 : 0.001;

		let scaleX = defaultScale, scaleY = defaultScale, scaleZ = defaultScale;
		const scale = options.scale;
		if (typeof scale === 'number') {
			scaleX = scaleY = scaleZ = scale;
		} else if (Array.isArray(scale)) {
			[scaleX, scaleY, scaleZ] = scale;
		}
		if (!(scaleX > 0) || !(scaleY > 0) || !(scaleZ > 0)) {
			throw new Error('Exporters.toLAS: scale must be a positive number or a 3-tuple of positive numbers');
		}

		let offsetX = minX, offsetY = minY, offsetZ = minZ;
		const offset = options.offset;
		if (Array.isArray(offset)) {
			offsetX = offset[0];
			offsetY = offset[1];
			offsetZ = offset[2];
		} else if (offset) {
			offsetX = offset.x;
			offsetY = offset.y;
			offsetZ = offset.z;
		} else if (numPoints === 0) {
			offsetX = offsetY = offsetZ = 0;
		}

		const headerSize = 227;
		const recordLength = 28; // point data record format 2 = 28 bytes
		const totalSize = headerSize + recordLength * numPoints;

		const buffer = new ArrayBuffer(totalSize);
		const view = new DataView(buffer);
		const u8View = new Uint8Array(buffer);

		const writeString = (str: string, offsetBytes: number, maxLength: number) => {
			const length = Math.min(str.length, maxLength);
			for (let i = 0; i < length; i++) {
				u8View[offsetBytes + i] = str.charCodeAt(i);
			}
		};

		writeString('LASF', 0, 4);

		// Version 1.2
		u8View[24] = 1;
		u8View[25] = 2;

		writeString(options.systemIdentifier ?? 'Potree 2.0', 26, 32);
		writeString(options.generatingSoftware ?? 'Potree Universal Engine', 58, 32);

		if (options.creationDayOfYear !== undefined) {
			view.setUint16(90, options.creationDayOfYear, true);
		}
		if (options.creationYear !== undefined) {
			view.setUint16(92, options.creationYear, true);
		}

		// Header size and offset to point data.
		view.setUint16(94, headerSize, true);
		view.setUint32(96, headerSize, true);

		// No variable length records.
		view.setUint32(100, 0, true);

		// Point data record format 2 (XYZ + intensity + returns + classification + RGB).
		u8View[104] = 2;
		view.setUint16(105, recordLength, true);

		// Number of point records and points by return.
		view.setUint32(107, numPoints, true);
		const pointsByReturn = new Uint32Array(5);
		for (const p of points) {
			// LAS 1.2 only has five legacy "points by return" counters. Returns 6-7 are
			// valid but cannot be represented; they are not folded into return 1.
			const ret = p.returnNumber ?? 1;
			if (ret >= 1 && ret <= 5) pointsByReturn[ret - 1]++;
		}
		for (let i = 0; i < 5; i++) {
			view.setUint32(111 + i * 4, pointsByReturn[i], true);
		}

		// Scale factors.
		view.setFloat64(131, scaleX, true);
		view.setFloat64(139, scaleY, true);
		view.setFloat64(147, scaleZ, true);

		// Offsets.
		view.setFloat64(155, offsetX, true);
		view.setFloat64(163, offsetY, true);
		view.setFloat64(171, offsetZ, true);

		// Max / min.
		view.setFloat64(179, maxX, true);
		view.setFloat64(187, minX, true);
		view.setFloat64(195, maxY, true);
		view.setFloat64(203, minY, true);
		view.setFloat64(211, maxZ, true);
		view.setFloat64(219, minZ, true);

		let offsetBytes = headerSize;
		for (let i = 0; i < numPoints; i++) {
			const p = points[i];

			// LAS stores signed int32 quantised coordinates; round to the nearest representable value.
			const ux = Math.round((p.x - offsetX) / scaleX);
			const uy = Math.round((p.y - offsetY) / scaleY);
			const uz = Math.round((p.z - offsetZ) / scaleZ);

			if (
				ux < INT32_MIN || ux > INT32_MAX ||
				uy < INT32_MIN || uy > INT32_MAX ||
				uz < INT32_MIN || uz > INT32_MAX
			) {
				throw new Error(
					'Exporters.toLAS: quantised coordinate exceeds the LAS int32 range; ' +
						'use a larger scale or an offset close to the point coordinates'
				);
			}

			view.setInt32(offsetBytes + 0, ux, true);
			view.setInt32(offsetBytes + 4, uy, true);
			view.setInt32(offsetBytes + 8, uz, true);

			view.setUint16(offsetBytes + 12, clampUint16(p.intensity), true);

			const returnNumber = Math.min(Math.max(p.returnNumber ?? 1, 1), 7) & 0x07;
			const numberOfReturns = Math.min(Math.max(p.numberOfReturns ?? 1, 1), 7) & 0x07;
			u8View[offsetBytes + 14] = returnNumber | (numberOfReturns << 3);

			u8View[offsetBytes + 15] = Math.min(Math.max(p.classification ?? 0, 0), 255);

			if (p.pointSourceID !== undefined) {
				view.setUint16(offsetBytes + 18, clampUint16(p.pointSourceID), true);
			}

			// LAS RGB is 16-bit per channel; 8-bit source values are expanded with v * 257.
			if (p.color) {
				view.setUint16(offsetBytes + 20, clampUint16(Math.round(p.color[0]) * 257), true);
				view.setUint16(offsetBytes + 22, clampUint16(Math.round(p.color[1]) * 257), true);
				view.setUint16(offsetBytes + 24, clampUint16(Math.round(p.color[2]) * 257), true);
			}

			offsetBytes += recordLength;
		}

		return buffer;
	}

	/**
	 * Triggers browser download of a generated text/blob file
	 */
	static downloadFile(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
		if (typeof document === 'undefined') {
			throw new Error('downloadFile is only available in browser environments.');
		}
		const blob = new Blob([content], { type: mimeType });
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = filename;
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
		URL.revokeObjectURL(url);
	}

	/**
	 * Triggers browser download of a binary file (ArrayBuffer / Uint8Array)
	 */
	static downloadBinary(filename: string, buffer: ArrayBuffer, mimeType = 'application/octet-stream'): void {
		if (typeof document === 'undefined') {
			throw new Error('downloadBinary is only available in browser environments.');
		}
		const blob = new Blob([buffer], { type: mimeType });
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = filename;
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
		URL.revokeObjectURL(url);
	}
}

function clampUint16(value: number | undefined): number {
	if (value === undefined || !Number.isFinite(value)) return 0;
	return Math.min(Math.max(Math.round(value), 0), 65535);
}
