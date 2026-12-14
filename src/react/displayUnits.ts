import { LengthUnits, type LengthUnit } from '../core/types.js';

/**
 * Any object that carries the scene/display length unit pair: a `Viewer`, a
 * `Scene`, or a `Measure` (which receives the pair when it is inserted).
 */
export interface LengthUnitScope {
	lengthUnit?: unknown;
	lengthUnitDisplay?: unknown;
	scene?: unknown;
}

export interface ResolvedDisplayUnit {
	/** Unit the values are shown in. */
	unit: LengthUnit;
	/** Multiplier from stored/scene units into the display unit. */
	scale: number;
}

const METER = LengthUnits.METER;

/** Read one optional unit field without trusting the source shape. */
function readUnitField(source: unknown, key: 'lengthUnit' | 'lengthUnitDisplay'): LengthUnit | null {
	if (!source || typeof source !== 'object' || !(key in source)) return null;
	const value = (source as Record<string, unknown>)[key];
	return isLengthUnit(value) ? value : null;
}

function isLengthUnit(value: unknown): value is LengthUnit {
	if (!value || typeof value !== 'object') return false;
	const candidate = value as Partial<LengthUnit>;
	return (
		typeof candidate.code === 'string' &&
		typeof candidate.unitspermeter === 'number' &&
		Number.isFinite(candidate.unitspermeter) &&
		candidate.unitspermeter > 0
	);
}

/**
 * Resolve the scene and display units. The object's own pair wins (a
 * measurement carries the units from its insertion time), then its scene,
 * then metres. The conversion is the same one used by `Measure.update`:
 * `value / lengthUnit.unitspermeter * lengthUnitDisplay.unitspermeter`.
 */
export function resolveDisplayUnit(source?: LengthUnitScope | null): ResolvedDisplayUnit {
	const scope = source ?? {};
	const localBase = readUnitField(scope, 'lengthUnit');
	const localDisplay = readUnitField(scope, 'lengthUnitDisplay');

	if (localBase && localDisplay) {
		return { unit: localDisplay, scale: localDisplay.unitspermeter / localBase.unitspermeter };
	}

	const sceneBase = readUnitField(scope.scene, 'lengthUnit');
	const sceneDisplay = readUnitField(scope.scene, 'lengthUnitDisplay');
	const base = sceneBase ?? localBase ?? sceneDisplay ?? localDisplay ?? METER;
	const display = sceneDisplay ?? localDisplay ?? base;

	return { unit: display, scale: display.unitspermeter / base.unitspermeter };
}

/** Convert a stored/scene length into the display unit. */
export function convertLength(value: number, scale: number): number {
	return value * scale;
}

/** Format a length in the display unit; the unit code is returned separately. */
export function formatLength(value: number, scale: number, digits = 3): string {
	return convertLength(value, scale).toFixed(digits);
}

/**
 * Convert every numeric axis tick label under `g.x.axis` / `g.y.axis`.
 * `ProfileWindow.renderAxes` builds the ticks in stored units; the React
 * viewer relabels them without changing the profile data.
 */
export function applyAxisTickUnits(svg: SVGSVGElement | null, scale: number): void {
	if (!svg) return;
	const labels = svg.querySelectorAll<SVGTextElement>('g.x.axis text, g.y.axis text');
	for (const label of Array.from(labels)) {
		const raw = Number(label.textContent);
		if (!Number.isFinite(raw)) continue;
		label.textContent = convertLength(raw, scale).toFixed(1);
	}
}
