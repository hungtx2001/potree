/**
 * Read-only rows for the picked-point attribute table.
 *
 * `PointCloudOctree.pick` returns `{ position, ...geometry.attributes }`; the
 * measuring tool copies those non-position keys onto the measurement point
 * while dragging. The point cloud attribute table ({ name } entries from
 * `getAttributes().attributes`) determines the display order, so project and
 * loader specific attributes keep the file's order. Values missing from the
 * point are never filled in.
 */

export interface PointAttributeTable {
	getAttributes?: () => { attributes?: Array<{ name?: unknown }> } | null;
}

export interface PointAttributeRow {
	name: string;
	/** Display text for the value, excluding colour, e.g. "6" or "1, 2, 3". */
	text: string;
	/** CSS colour for packed colour attributes, when the values are usable. */
	color?: string;
}

function pointAttributeNames(pointclouds: readonly PointAttributeTable[] | undefined, keys: readonly string[]): string[] {
	if (!pointclouds || pointclouds.length === 0 || keys.length === 0) return [];

	let best: string[] = [];
	let bestScore = 0;
	for (const pointcloud of pointclouds) {
		const attributes = pointcloud?.getAttributes?.()?.attributes;
		if (!Array.isArray(attributes)) continue;
		const names: string[] = [];
		for (const attribute of attributes) {
			if (typeof attribute?.name === 'string') names.push(attribute.name);
		}
		const lowered = names.map((name) => name.toLowerCase());
		const score = keys.reduce((total, key) => (lowered.includes(key.toLowerCase()) ? total + 1 : total), 0);
		if (score > bestScore) {
			best = names;
			bestScore = score;
		}
	}
	return best;
}

function formatScalar(value: unknown): string | null {
	if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
	if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
	return null;
}

function formatValues(value: unknown): string | null {
	const scalar = formatScalar(value);
	if (scalar !== null) return scalar;
	if (!Array.isArray(value)) return null;
	const parts: string[] = [];
	for (const item of value) {
		const text = formatScalar(item);
		if (text === null) return null;
		parts.push(text);
	}
	return parts.length > 0 ? parts.join(', ') : null;
}

function colorOf(value: unknown): string | undefined {
	if (!Array.isArray(value) || value.length < 3) return undefined;
	const channels = value.slice(0, 3);
	if (!channels.every((channel) => typeof channel === 'number' && Number.isFinite(channel) && channel >= 0 && channel <= 255)) {
		return undefined;
	}
	return `rgb(${channels.join(', ')})`;
}

/**
 * Attribute rows for one picked point. `position` is rendered by the
 * coordinate table, so it is excluded here. Only attributes the pick actually
 * returned are listed.
 */
export function getPointAttributeRows(
	point: Record<string, unknown>,
	pointclouds?: readonly PointAttributeTable[]
): PointAttributeRow[] {
	const keys = Object.keys(point).filter((name) => name !== 'position');
	if (keys.length === 0) return [];

	const declared = pointAttributeNames(pointclouds, keys);
	const ordered: string[] = [];
	const used = new Set<string>();
	for (const name of declared) {
		const key = keys.find((candidate) => candidate.toLowerCase() === name.toLowerCase() && !used.has(candidate));
		if (key) {
			used.add(key);
			ordered.push(key);
		}
	}
	for (const key of keys) {
		if (!used.has(key)) ordered.push(key);
	}

	const rows: PointAttributeRow[] = [];
	for (const name of ordered) {
		const value = point[name];
		const text = formatValues(value);
		if (text === null) continue;
		rows.push({ name, text, color: name.toLowerCase() === 'rgba' ? colorOf(value) : undefined });
	}
	return rows;
}
