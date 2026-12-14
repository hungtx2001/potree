import React from 'react';
import { ICON_PATHS, ICON_STROKE, type ToolbarIconName } from '../viewer/ui/iconPaths.js';

export interface IconProps extends React.SVGProps<SVGSVGElement> {
	size?: number;
	color?: string;
}

/**
 * Build a 24x24, currentColor stroke icon from the shared toolbar path set.
 * All toolbar glyphs share one stroke width and join style.
 */
function createIcon(name: ToolbarIconName): React.FC<IconProps> {
	const Icon: React.FC<IconProps> = ({ size = 18, color = 'currentColor', ...props }) => (
		<svg
			width={size}
			height={size}
			viewBox="0 0 24 24"
			fill="none"
			stroke={color}
			strokeWidth={ICON_STROKE}
			strokeLinecap="round"
			strokeLinejoin="round"
			{...props}
			dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
		/>
	);
	Icon.displayName = `Icon(${name})`;
	return Icon;
}

// Generic UI
export const IconMenu = createIcon('menu');
export const IconClose = createIcon('close');
export const IconChevronRight = createIcon('chevronRight');
export const IconChevronDown = createIcon('chevronDown');
export const IconArrowLeft = createIcon('arrowLeft');
export const IconArrowRight = createIcon('arrowRight');
export const IconMaximize = createIcon('maximize');
export const IconMinimize = createIcon('minimize');
export const IconRefresh = createIcon('refresh');
export const IconDownload = createIcon('download');
export const IconTrash = createIcon('trash');
export const IconCopy = createIcon('copy');
export const IconCheck = createIcon('check');
export const IconSun = createIcon('sun');
export const IconMoon = createIcon('moon');
export const IconSettings = createIcon('settings');
export const IconFilter = createIcon('filter');
export const IconEye = createIcon('eye');
export const IconEyeOff = createIcon('eyeOff');
export const IconFocus = createIcon('focus');
export const IconFit = createIcon('fit');
export const IconFolder = createIcon('folder');
export const IconLayers = createIcon('layers');
export const IconCloud = createIcon('cloud');
export const IconTool = createIcon('tool');
export const IconCompass = createIcon('compass');
export const IconTag = createIcon('tag');
export const IconCamera = createIcon('camera');
export const IconPov = createIcon('pov');
export const IconScissors = createIcon('scissors');

// Measurement
export const IconRuler = createIcon('ruler');
export const IconPoint = createIcon('point');
export const IconDistance = createIcon('distance');
export const IconArea = createIcon('area');
export const IconCircle = createIcon('circle');
export const IconHeight = createIcon('height');
export const IconAngle = createIcon('angle');
export const IconAzimuth = createIcon('azimuth');
export const IconVolume = createIcon('volume');
export const IconProfile = createIcon('profile');

// Navigation
export const IconOrbit = createIcon('orbit');
export const IconEarth = createIcon('earth');
export const IconFlight = createIcon('flight');
export const IconHelicopter = createIcon('helicopter');
export const IconViewLeft = createIcon('viewLeft');
export const IconViewRight = createIcon('viewRight');
export const IconViewFront = createIcon('viewFront');
export const IconViewBack = createIcon('viewBack');
export const IconViewTop = createIcon('viewTop');
export const IconViewBottom = createIcon('viewBottom');
export const IconPerspective = createIcon('perspective');
export const IconOrthographic = createIcon('orthographic');

// Display
export const IconRgb = createIcon('rgb');
export const IconElevation = createIcon('elevation');
export const IconClassification = createIcon('classification');
export const IconIntensity = createIcon('intensity');
export const IconReturns = createIcon('returns');
export const IconNormals = createIcon('normals');
export const IconEdl = createIcon('edl');
export const IconSliders = createIcon('sliders');

// Clipping
export const IconBox = createIcon('box');
export const IconClipVolume = createIcon('clipVolume');
export const IconClipPolygon = createIcon('clipPolygon');
export const IconClipScreen = createIcon('clipScreen');
export const IconClipTaskNone = createIcon('clipTaskNone');
export const IconClipTaskHighlight = createIcon('clipTaskHighlight');
export const IconClipTaskInside = createIcon('clipTaskInside');
export const IconClipTaskOutside = createIcon('clipTaskOutside');
export const IconClipMethodAny = createIcon('clipMethodAny');
export const IconClipMethodAll = createIcon('clipMethodAll');

// Panels
export const IconRotateCW = createIcon('rotateCW');
export const IconRotateCCW = createIcon('rotateCCW');
