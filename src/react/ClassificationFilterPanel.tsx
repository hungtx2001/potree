import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Viewer } from '../viewer/viewer.js';

export interface ClassificationClass {
	code: number;
	name: string;
	color: string;
	visible: boolean;
}

export interface ClassificationFilterPanelProps {
	viewer?: Viewer | null;
	className?: string;
	style?: React.CSSProperties;
	onVisibilityChange?: (code: number, visible: boolean) => void;
}

interface ClassificationEntryLike {
	visible?: boolean;
	name?: string;
	color?: { x: number; y: number; z: number; w?: number };
}

function entryColor(entry: ClassificationEntryLike | undefined, fallback = '#9ca3af'): string {
	const color = entry?.color;
	if (!color || typeof color !== 'object') return fallback;
	const channel = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 255);
	return `rgb(${channel(color.x)}, ${channel(color.y)}, ${channel(color.z)})`;
}

function readClasses(viewer: Viewer | null | undefined): ClassificationClass[] {
	const classifications = viewer?.classifications;
	if (!classifications) return [];
	return Object.keys(classifications)
		.map((key) => Number(key))
		.filter((code) => Number.isFinite(code))
		.sort((a, b) => a - b)
		.map((code) => {
			const entry = classifications[code] as ClassificationEntryLike | undefined;
			return {
				code,
				name: entry?.name || `Class ${code}`,
				color: entryColor(entry),
				visible: entry?.visible !== false,
			};
		});
}

function readRange(viewer: Viewer | null | undefined, key: 'filterReturnNumberRange' | 'filterNumberOfReturnsRange'): [number, number] {
	const range = viewer?.[key];
	if (Array.isArray(range) && range.length === 2) return [Number(range[0]), Number(range[1])];
	return [0, 7];
}

export const ClassificationFilterPanel: React.FC<ClassificationFilterPanelProps> = ({
	viewer,
	className = '',
	style,
	onVisibilityChange,
}) => {
	const [classes, setClasses] = useState<ClassificationClass[]>(() => readClasses(viewer));
	const [returnRange, setReturnRange] = useState<[number, number]>(() => readRange(viewer, 'filterReturnNumberRange'));
	const [numberOfReturnsRange, setNumberOfReturnsRange] = useState<[number, number]>(() =>
		readRange(viewer, 'filterNumberOfReturnsRange')
	);
	// Viewer visibility events fire synchronously for every class; suppress re-reading
	// partially applied state while a batch (All/None/Invert) is in flight.
	const applyingBatch = useRef(false);

	useEffect(() => {
		if (!viewer) return;
		const sync = () => {
			if (applyingBatch.current) return;
			setClasses(readClasses(viewer));
			setReturnRange(readRange(viewer, 'filterReturnNumberRange'));
			setNumberOfReturnsRange(readRange(viewer, 'filterNumberOfReturnsRange'));
		};
		sync();
		const events = [
			'classifications_changed',
			'classification_visibility_changed',
			'filter_return_number_range_changed',
			'filter_number_of_returns_range_changed',
		];
		for (const event of events) viewer.addEventListener?.(event, sync);
		viewer.scene?.addEventListener?.('pointcloud_added', sync);
		return () => {
			for (const event of events) viewer.removeEventListener?.(event, sync);
			viewer.scene?.removeEventListener?.('pointcloud_added', sync);
		};
	}, [viewer]);

	const setVisibility = useCallback(
		(code: number, visible: boolean) => {
			viewer?.setClassificationVisibility?.(code, visible);
			setClasses((current) => current.map((entry) => (entry.code === code ? { ...entry, visible } : entry)));
			onVisibilityChange?.(code, visible);
		},
		[viewer, onVisibilityChange]
	);

	const applyAll = (next: ClassificationClass[]) => {
		applyingBatch.current = true;
		try {
			for (const entry of next) viewer?.setClassificationVisibility?.(entry.code, entry.visible);
		} finally {
			applyingBatch.current = false;
		}
		setClasses(next);
	};

	const setAll = (visible: boolean) => {
		applyAll(classes.map((entry) => ({ ...entry, visible })));
	};

	const invert = () => {
		applyAll(classes.map((entry) => ({ ...entry, visible: !entry.visible })));
	};

	const updateRange = (
		key: 'filterReturnNumberRange' | 'filterNumberOfReturnsRange',
		index: 0 | 1,
		value: number
	) => {
		if (key === 'filterReturnNumberRange') {
			const next: [number, number] = index === 0 ? [value, returnRange[1]] : [returnRange[0], value];
			if (next[0] > next[1]) return;
			setReturnRange(next);
			viewer?.setFilterReturnNumberRange?.(next[0], next[1]);
		} else {
			const next: [number, number] = index === 0 ? [value, numberOfReturnsRange[1]] : [numberOfReturnsRange[0], value];
			if (next[0] > next[1]) return;
			setNumberOfReturnsRange(next);
			viewer?.setFilterNumberOfReturnsRange?.(next[0], next[1]);
		}
	};

	const visibleCount = classes.filter((entry) => entry.visible).length;

	return (
		<div className={`potree-classification-panel ${className}`} style={style}>
			<div className="potree-drawer-section-head">
				<span className="potree-drawer-section-title">ASPRS classification</span>
				<span className="potree-drawer-status">
					{visibleCount}/{classes.length} visible
				</span>
			</div>

			<div className="potree-drawer-segmented">
				<button type="button" onClick={() => setAll(true)}>
					All
				</button>
				<button type="button" onClick={() => setAll(false)}>
					None
				</button>
				<button type="button" onClick={invert}>
					Invert
				</button>
			</div>

			<div className="potree-classification-list" role="group" aria-label="Classification visibility">
				{classes.map((entry) => (
					<label key={entry.code} className={`potree-classification-row ${entry.visible ? '' : 'muted'}`}>
						<input
							type="checkbox"
							checked={entry.visible}
							onChange={() => setVisibility(entry.code, !entry.visible)}
						/>
						<span className="potree-classification-swatch" style={{ backgroundColor: entry.color }} />
						<span className="potree-classification-name">{entry.name}</span>
						<span className="potree-classification-code">#{entry.code}</span>
					</label>
				))}
				{classes.length === 0 && <div className="potree-drawer-status">No active point cloud.</div>}
			</div>

			<div className="potree-drawer-section-head">
				<span className="potree-drawer-section-title">Return filters</span>
			</div>

			<div className="potree-settings-row potree-range-row">
				<span>Return number</span>
				<div className="potree-range-inputs">
					<input
						type="number"
						min={0}
						max={7}
						value={returnRange[0]}
						aria-label="Minimum return number"
						onChange={(event) => updateRange('filterReturnNumberRange', 0, Number(event.target.value))}
					/>
					<span>–</span>
					<input
						type="number"
						min={0}
						max={7}
						value={returnRange[1]}
						aria-label="Maximum return number"
						onChange={(event) => updateRange('filterReturnNumberRange', 1, Number(event.target.value))}
					/>
				</div>
			</div>

			<div className="potree-settings-row potree-range-row">
				<span>Number of returns</span>
				<div className="potree-range-inputs">
					<input
						type="number"
						min={0}
						max={7}
						value={numberOfReturnsRange[0]}
						aria-label="Minimum number of returns"
						onChange={(event) => updateRange('filterNumberOfReturnsRange', 0, Number(event.target.value))}
					/>
					<span>–</span>
					<input
						type="number"
						min={0}
						max={7}
						value={numberOfReturnsRange[1]}
						aria-label="Maximum number of returns"
						onChange={(event) => updateRange('filterNumberOfReturnsRange', 1, Number(event.target.value))}
					/>
				</div>
			</div>
		</div>
	);
};
