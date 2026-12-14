import type { ReactNode } from 'react';

export interface ToggleOption {
	value: string;
	label: string;
	id?: string;
	icon?: ReactNode;
}

export interface ToggleGroupProps {
	options: ToggleOption[];
	value?: string;
	defaultValue?: string;
	title?: string;
	onChange?: (value: string) => void;
	className?: string;
}

export interface SliderProps {
	min?: number;
	max?: number;
	step?: number;
	value?: number;
	defaultValue?: number;
	values?: [number, number];
	defaultValues?: [number, number];
	range?: boolean;
	onChange?: (value: number | [number, number]) => void;
	onSlide?: (value: number | [number, number]) => void;
	className?: string;
}

export interface ColorPickerProps {
	value?: string;
	defaultValue?: string;
	onChange?: (hex: string) => void;
	className?: string;
}

export interface SceneTreeNode {
	id: string;
	parentId?: string | null;
	text: string;
	icon?: ReactNode;
	data?: any;
	visible?: boolean;
	/** Optional trailing actions rendered before the label. */
	actions?: ReactNode;
	children?: SceneTreeNode[];
}

export interface SceneTreeProps {
	nodes: SceneTreeNode[];
	selectedId?: string | null;
	onSelect?: (node: SceneTreeNode) => void;
	onToggleVisibility?: (node: SceneTreeNode, visible: boolean) => void;
	className?: string;
}

export interface ToolbarAction {
	id: string;
	title?: string;
	icon?: ReactNode;
	label?: string;
	type?: 'button' | 'toggle' | 'divider';
	group?: string;
	active?: boolean;
	disabled?: boolean;
	visible?: boolean;
	onClick?: (viewer: any, event?: React.MouseEvent) => void;
}

export interface ToolbarItem {
	id: string;
	title?: string;
	icon?: ReactNode;
	label?: string;
	active?: boolean;
	disabled?: boolean;
	visible?: boolean;
	danger?: boolean;
	/** Render a divider instead of a button. */
	separator?: boolean;
	onClick?: (viewer: any, event?: React.MouseEvent) => void;
}

/** A toolbar group: either opens a second sub-bar of items or runs directly. */
export interface ToolbarGroup {
	id: string;
	title?: string;
	icon?: ReactNode;
	label?: string;
	active?: boolean;
	disabled?: boolean;
	visible?: boolean;
	/** Render a divider instead of a button. */
	separator?: boolean;
	/** Items rendered in the secondary bar; a group with no items executes directly. */
	items?: ToolbarItem[];
	onClick?: (viewer: any, event?: React.MouseEvent) => void;
}

export interface FloatingToolbarProps {
	viewer?: any;
	/** Flat custom action bar (legacy mode). When present it takes precedence over groups. */
	actions?: ToolbarAction[];
	/** Grouped toolbar mode. Omit groups and actions for the default viewer toolbar. */
	groups?: ToolbarGroup[];
	openGroup?: string | null;
	onOpenGroupChange?: (id: string | null) => void;
	position?: 'top-center' | 'top-left' | 'top-right' | 'bottom-center' | 'bottom-left' | 'bottom-right';
	className?: string;
}

export interface PotreeViewerProps {
	pointcloudUrl?: string;
	pointcloudName?: string;
	className?: string;
	style?: React.CSSProperties;
	toolbar?: boolean;
	showSidebar?: boolean;
	// Structural viewer doubles are allowed by tests; keep the wide signature.
	onViewerReady?: (viewer: any) => void;
	onPointcloudLoaded?: (pointcloud: any) => void;
}
