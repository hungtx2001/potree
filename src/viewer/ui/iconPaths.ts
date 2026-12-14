/**
 * Shared toolbar icon paths.
 *
 * Single source of truth for the vanilla (string) and React (component) icon
 * renderers. Every glyph is authored for a 24x24 box, uses currentColor and
 * the same 1.75px stroke so the main toolbar, sub-toolbar and panels match.
 */

export const ICON_PATHS = {
	// --- generic UI ---------------------------------------------------------
	menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
	close: '<path d="M6 6l12 12M18 6 6 18"/>',
	chevronDown: '<path d="M6 9l6 6 6-6"/>',
	chevronRight: '<path d="M9 6l6 6-6 6"/>',
	arrowLeft: '<path d="M20 12H4M10 6l-6 6 6 6"/>',
	arrowRight: '<path d="M4 12h16M14 6l6 6-6 6"/>',
	maximize: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
	minimize: '<path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"/>',
	refresh: '<path d="M21 4v6h-6"/><path d="M3 20v-6h6"/><path d="M20.5 10a8.5 8.5 0 0 0-14.9-3.4L3 10M3.5 14a8.5 8.5 0 0 0 14.9 3.4L21 14"/>',
	download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5M12 15V3"/>',
	trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>',
	copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
	check: '<path d="M20 6 9 17l-5-5"/>',
	sun: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
	moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
	settings:
		'<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.6V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.6 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
	filter: '<path d="M4 5h16l-6.2 7.2V18l-3.6 2v-7.8z"/>',
	eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3.2"/>',
	eyeOff:
		'<path d="M3 3l18 18"/><path d="M10.6 6.3A10.5 10.5 0 0 1 12 6c7 0 10 6 10 6a17.6 17.6 0 0 1-3.2 3.9M6.6 7.4A16.7 16.7 0 0 0 2 12s3 6 10 6a10 10 0 0 0 4.2-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
	focus: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.5"/>',
	fit: '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
	folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z"/>',
	layers: '<path d="M12 3 3 7.5l9 4.5 9-4.5z"/><path d="M3 12l9 4.5 9-4.5"/><path d="M3 16.5 12 21l9-4.5"/>',
	cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9z"/>',
	tool: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>',
	scissors: '<circle cx="6" cy="6" r="2.8"/><circle cx="6" cy="18" r="2.8"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>',
	compass:
		'<circle cx="12" cy="12" r="8.5"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2"/><path d="m12 5.5 2.4 6.5-2.4-1.5-2.4 1.5z" fill="currentColor" fill-opacity=".22"/>',
	tag: '<path d="M4 4h16v12H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
	camera:
		'<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3.2"/>',
	pov: '<path d="M4 8V6a2 2 0 0 1 2-2h2M20 8V6a2 2 0 0 0-2-2h-2M4 16v2a2 2 0 0 0 2 2h2M20 16v2a2 2 0 0 1-2 2h-2"/><circle cx="12" cy="12" r="2.4"/><path d="M12 12h.01"/>',

	// --- measurement --------------------------------------------------------
	ruler:
		'<rect x="2.5" y="8" width="19" height="8" rx="1.5"/><path d="M7 8v3.5M11 8v2.5M15 8v3.5M19 8v2.5"/>',
	point:
		'<circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M12 2.5v4.5M12 17v4.5M2.5 12H7M17 12h4.5"/>',
	distance:
		'<path d="M4 8v8M20 8v8"/><path d="M4 12h16"/><path d="M8 9l-3 3 3 3M16 9l3 3-3 3"/>',
	area:
		'<path d="M12 3.5 20 8.5l-2.8 10H6.8L4 8.5z" fill="currentColor" fill-opacity=".12"/><path d="M8 12.5h8M7 15.5h10"/>',
	circle:
		'<circle cx="12" cy="12" r="8.5"/><path d="M12 12h6.5"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/>',
	height:
		'<path d="M4 5.5h16M4 18.5h16"/><path d="M12 5.5v13M8.8 8.8l3.2-3.3 3.2 3.3M8.8 15.2l3.2 3.3 3.2-3.3"/>',
	angle: '<path d="M4 19h16M4 19 18 6"/><path d="M11 19A7 7 0 0 0 9.7 15"/>',
	azimuth:
		'<circle cx="12" cy="12" r="8.5"/><path d="M15.6 8.4l-2.1 5.1-5.1 2.1 2.1-5.1z" fill="currentColor" fill-opacity=".22"/>',
	volume:
		'<path d="M12 3 20.5 7.7v8.6L12 21l-8.5-4.7V7.7z"/><path d="M12 12.4 20.5 7.7v8.6L12 21z" fill="currentColor" fill-opacity=".16" stroke="none"/><path d="M3.5 7.7 12 12.4l8.5-4.7M12 12.4V21"/>',
	profile: '<path d="M4 4v16h16"/><path d="M6 16.5 9.5 10l2.5 3.5 3-5.5 2 4 3-2.5"/>',

	// --- navigation ---------------------------------------------------------
	orbit:
		'<circle cx="12" cy="12" r="2"/><ellipse cx="12" cy="12" rx="9.5" ry="3.6" transform="rotate(-35 12 12)"/><ellipse cx="12" cy="12" rx="9.5" ry="3.6" transform="rotate(35 12 12)"/><circle cx="19" cy="6.5" r="1.2" fill="currentColor"/>',
	earth: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><ellipse cx="12" cy="12" rx="4.2" ry="9"/>',
	flight: '<path d="M21.5 2.5 2.8 9.7l6.3 2.6 2.6 6.3z"/><path d="M21.5 2.5 11.7 12.3"/>',
	helicopter:
		'<path d="M3 4.5h18M12 4.5V7"/><path d="M6 15v-3a2.2 2.2 0 0 1 2.2-2.2h4.6A2.2 2.2 0 0 1 15 12v3z"/><path d="M15 12.5h5M20 10.5v4M6.5 18h7M8 15l-1 3M13.5 15l1 3"/>',
	viewLeft: '<path d="M4 4v16"/><path d="M8 12h11M15 8l4 4-4 4"/>',
	viewRight: '<path d="M20 4v16"/><path d="M16 12H5M9 8l-4 4 4 4"/>',
	viewFront: '<path d="M4 20h16"/><path d="M12 4v11M8 11l4 4 4-4"/>',
	viewBack: '<path d="M4 20h16"/><path d="M12 20V9M8 13l4-4 4 4"/>',
	viewTop: '<path d="M3 14 12 9l9 5-9 5z"/><path d="M12 3v6M9.5 6.5 12 9l2.5-2.5"/>',
	viewBottom: '<path d="M3 10 12 5l9 5-9 5z"/><path d="M12 21v-6M9.5 17.5 12 15l2.5 2.5"/>',
	perspective: '<path d="M4 20 9 4M20 20 15 4M7 12h10"/>',
	orthographic: '<path d="M5 20V4M19 20V4M5 12h14M5 4h14M5 20h14"/>',

	// --- display ------------------------------------------------------------
	rgb: '<circle cx="9" cy="9.5" r="4.5"/><circle cx="15" cy="9.5" r="4.5"/><circle cx="12" cy="15" r="4.5"/>',
	elevation: '<path d="M3 18 8 8.5l4 6 3-3.5 6 7"/><path d="M3 21h18"/>',
	classification:
		'<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" fill="currentColor" fill-opacity=".25"/>',
	intensity: '<path d="M4 18v-3M9 18v-6M14 18V8M19 18V5"/>',
	returns: '<path d="M4 19a10 10 0 0 1 16 0"/><path d="M7 19a7 7 0 0 1 10 0"/><path d="M10 19a4 4 0 0 1 4 0"/>',
	normals: '<path d="M3 17 21 8"/><path d="M12 12.5V4M9 7l3-3 3 3"/>',
	edl: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" fill-opacity=".28"/>',
	sliders:
		'<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',

	// --- clipping -----------------------------------------------------------
	box: '<path d="M12 3 20.5 7.7v8.6L12 21l-8.5-4.7V7.7z"/><path d="M3.5 7.7 12 12.4l8.5-4.7M12 12.4V21"/>',
	clipVolume:
		'<path d="M12 3 20.5 7.7v8.6L12 21l-8.5-4.7V7.7z"/><path d="M3.5 7.7 12 12.4l8.5-4.7M12 12.4V21"/><path d="M4.4 10.8 19.6 16.2" stroke-dasharray="2.2 2.2"/>',
	clipPolygon:
		'<path d="M12 3.5 20 9l-3 10H7L4 9z" stroke-dasharray="2.5 2.5"/><circle cx="12" cy="3.5" r="1.3" fill="currentColor"/><circle cx="20" cy="9" r="1.3" fill="currentColor"/><circle cx="17" cy="19" r="1.3" fill="currentColor"/><circle cx="7" cy="19" r="1.3" fill="currentColor"/><circle cx="4" cy="9" r="1.3" fill="currentColor"/>',
	clipScreen:
		'<rect x="3" y="4.5" width="18" height="12" rx="1.5"/><path d="M8 20h8M12 16.5V20"/><path d="M15 6.5 9 15"/>',
	clipTaskNone: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M5 19 19 5"/>',
	clipTaskHighlight:
		'<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M5.5 16.5 16.5 5.5M5.5 12.5 12.5 5.5M5.5 8.5 8.5 5.5M9.5 18.5 18.5 9.5M13.5 18.5 18.5 13.5M17.5 18.5 18.5 17.5"/>',
	clipTaskInside:
		'<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" fill-opacity=".3"/>',
	clipTaskOutside:
		'<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="8.5" y="8.5" width="7" height="7" rx="1" stroke-dasharray="2.5 2.5"/>',
	clipMethodAny:
		'<rect x="3.5" y="6.5" width="12" height="12" rx="2" fill="currentColor" fill-opacity=".16"/><rect x="8.5" y="3.5" width="12" height="12" rx="2" fill="currentColor" fill-opacity=".16"/>',
	clipMethodAll:
		'<rect x="3.5" y="6.5" width="12" height="12" rx="2"/><rect x="8.5" y="3.5" width="12" height="12" rx="2"/><rect x="8.5" y="6.5" width="7" height="7" fill="currentColor" fill-opacity=".32" stroke="none"/>',

	// --- rotation (panels) ---------------------------------------------------
	rotateCW: '<path d="M21 2v6h-6"/><path d="M21 13a9 9 0 1 1-3-7.7L21 8"/>',
	rotateCCW: '<path d="M3 2v6h6"/><path d="M3 13a9 9 0 1 0 3-7.7L3 8"/>',
} as const;

export type ToolbarIconName = keyof typeof ICON_PATHS;

export const ICON_STROKE = 1.75;

export function iconSvg(name: ToolbarIconName, size = 20, className = ''): string {
	const body = ICON_PATHS[name] ?? ICON_PATHS.settings;
	const cls = className ? ` class="${className}"` : '';
	return `<svg${cls} width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${ICON_STROKE}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
