import React from 'react';
import type { Viewer } from '../viewer/viewer.js';
import { LayersPanel, type LayersTab } from './panels/LayersPanel.js';
import '../styles/potree.css';

export interface PotreeSidebarProps {
	viewer?: Viewer | null;
	isOpen?: boolean;
	onToggle?: () => void;
	onClose?: () => void;
	onOpenProfile?: () => void;
	resourcePath?: string;
	showBranding?: boolean;
	className?: string;
	style?: React.CSSProperties;
	/** Compatibility alias for the initially selected layers tab. */
	defaultTab?: LayersTab;
}

/**
 * @deprecated Use the Layers drawer inside `PotreeViewer`, or render `LayersPanel`
 * directly. This component no longer reserves canvas width or renders its own
 * toggle; it is a thin compatibility wrapper around the 320px overlay drawer.
 */
export const PotreeSidebar: React.FC<PotreeSidebarProps> = ({
	viewer,
	isOpen = true,
	onClose,
	className = '',
	style,
	defaultTab = 'scene',
}) => {
	if (!viewer || !isOpen) return null;
	return <LayersPanel viewer={viewer} tab={defaultTab} onClose={onClose} className={className} style={style} />;
};
