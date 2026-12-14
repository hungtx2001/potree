/**
 * Potree Modern Vector SVG Icon System (TypeScript)
 * Crisp, zero-dependency inline SVGs backed by the shared toolbar path set.
 */

import { ICON_PATHS, iconSvg, type ToolbarIconName } from './iconPaths.js';

export const icons = Object.fromEntries(
	(Object.keys(ICON_PATHS) as ToolbarIconName[]).map((name) => [name, iconSvg(name)])
) as Record<ToolbarIconName, string>;

export type IconName = ToolbarIconName;

/**
 * Render an SVG icon with customized size and class.
 */
export function getIcon(name: IconName | string, size = 18, className = ''): string {
	if (!Object.prototype.hasOwnProperty.call(ICON_PATHS, name)) {
		return iconSvg('settings', size, className);
	}
	return iconSvg(name as ToolbarIconName, size, className);
}
