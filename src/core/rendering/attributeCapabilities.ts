/**
 * Filter/uniform capability detection for the point cloud shader.
 *
 * Defines are derived from the attributes a geometry actually carries, so a
 * missing attribute disables its cull instead of leaving an unbound shader
 * input to cull the whole cloud. Legacy Potree 1.x and modern attribute names
 * both resolve to the same capability.
 */

export interface NormalizationMetadata {
	offset?: number;
	scale?: number;
}

export const RETURN_NUMBER_NAMES = ['return number', 'returnNumber', 'returns'];
export const NUMBER_OF_RETURNS_NAMES = ['number of returns', 'numberOfReturns'];
export const SOURCE_ID_NAMES = ['source id', 'point source id', 'pointSourceId'];
export const GPS_TIME_NAMES = ['gps-time', 'gps time', 'gpsTime'];
export const CLASSIFICATION_NAMES = ['classification'];

function hasAny(attributes: Record<string, unknown> | null | undefined, names: string[]): boolean {
	if (!attributes) return false;
	for (const name of names) {
		if (attributes[name] !== undefined) return true;
	}
	return false;
}

/** `#define` lines for every filter the geometry can actually evaluate. */
export function filterDefines(attributes: Record<string, unknown> | null | undefined): string[] {
	const defines: string[] = [];
	if (hasAny(attributes, GPS_TIME_NAMES)) defines.push('#define clip_gps_enabled');
	if (hasAny(attributes, RETURN_NUMBER_NAMES)) defines.push('#define clip_return_number_enabled');
	if (hasAny(attributes, NUMBER_OF_RETURNS_NAMES)) defines.push('#define clip_number_of_returns_enabled');
	if (hasAny(attributes, SOURCE_ID_NAMES)) defines.push('#define clip_point_source_id_enabled');
	// The classification LUT cull must only run when the attribute exists.
	if (hasAny(attributes, CLASSIFICATION_NAMES)) defines.push('#define has_classification');
	return defines;
}

/**
 * Shader uniforms that map a node-relative attribute to `[0, 1]` over the
 * dataset range: `normalized = (value + offset) * scale`.
 */
export function normalizationUniforms(
	metadata: NormalizationMetadata | null | undefined,
	globalRange: [number, number] | null | undefined
): { scale: number; offset: number } {
	const metaOffset = metadata?.offset;
	const metaScale = metadata?.scale;
	const nodeOffset = typeof metaOffset === 'number' && Number.isFinite(metaOffset) ? metaOffset : 0;
	const nodeScale = typeof metaScale === 'number' && Number.isFinite(metaScale) && metaScale !== 0 ? metaScale : 1;
	const rawSize = globalRange ? globalRange[1] - globalRange[0] : 0;
	const globalSize = Number.isFinite(rawSize) && rawSize > 0 ? rawSize : 1;
	const globalMin = globalRange && Number.isFinite(globalRange[0]) ? globalRange[0] : 0;

	return {
		scale: 1 / (nodeScale * globalSize),
		offset: (nodeOffset - globalMin) * nodeScale,
	};
}

/** Map an absolute filter range into the shader's dataset-normalized range. */
export function normalizeFilterRange(
	filter: [number, number],
	globalRange: [number, number] | null | undefined
): [number, number] {
	const rawSize = globalRange ? globalRange[1] - globalRange[0] : 0;
	if (!globalRange || !Number.isFinite(rawSize) || rawSize <= 0) return filter;
	const globalMin = Number.isFinite(globalRange[0]) ? globalRange[0] : 0;
	return [(filter[0] - globalMin) / rawSize, (filter[1] - globalMin) / rawSize];
}
