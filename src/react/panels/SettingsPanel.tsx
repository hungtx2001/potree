import React, { useEffect, useState } from 'react';
import type { Viewer } from '../../viewer/viewer.js';
import { Features } from '../../core/utils/Features.js';
import { IconClose } from '../icons.js';

export interface SettingsPanelProps {
	viewer?: Viewer | null;
	onClose?: () => void;
	className?: string;
	style?: React.CSSProperties;
}

interface ViewerSettings {
	pointBudget: number;
	fov: number;
	edlEnabled: boolean;
	edlRadius: number;
	edlStrength: number;
	edlOpacity: number;
	background: string;
	showBoundingBox: boolean;
	freeze: boolean;
	moveSpeed: number;
	minNodeSize: number;
	hqEnabled: boolean;
	hqSupported: boolean;
}

const BACKGROUNDS = ['skybox', 'gradient', 'black', 'white', 'none'] as const;

const SETTINGS_EVENTS = [
	'point_budget_changed',
	'fov_changed',
	'use_edl_changed',
	'edl_radius_changed',
	'edl_strength_changed',
	'edl_opacity_changed',
	'background_changed',
	'show_boundingbox_changed',
	'freeze_changed',
	'move_speed_changed',
	'minnodesize_changed',
];

/** Read the current viewer values; never writes, so mounting cannot mutate the viewer. */
function readSettings(viewer: Viewer): ViewerSettings {
	const candidate = viewer as unknown as Record<string, unknown>;
	const call = <T,>(name: string, fallback: T): T => {
		const fn = candidate[name];
		return typeof fn === 'function' ? (fn.call(viewer) as unknown as T) : ((candidate[name] as T) ?? fallback);
	};
	return {
		pointBudget: call('getPointBudget', 1_000_000),
		fov: call('getFOV', 60),
		edlEnabled: call('getEDLEnabled', false),
		edlRadius: call('getEDLRadius', 1.4),
		edlStrength: call('getEDLStrength', 1.0),
		edlOpacity: call('getEDLOpacity', 1.0),
		background: (candidate.background as string) || 'skybox',
		showBoundingBox: call('getShowBoundingBox', false),
		freeze: call('getFreeze', false),
		moveSpeed: call('getMoveSpeed', 10),
		minNodeSize: call('getMinNodeSize', 30),
		hqEnabled: Boolean(candidate.useHQ),
		// HQSplatRenderer needs float render targets and fragment depth; the same
		// capability gate the EDL splat shaders use keeps the control honest.
		hqSupported: Features.SHADER_SPLATS.isSupported(),
	};
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({ viewer, onClose, className = '', style }) => {
	const [settings, setSettings] = useState<ViewerSettings | null>(() => (viewer ? readSettings(viewer) : null));

	useEffect(() => {
		if (!viewer) return;
		setSettings(readSettings(viewer));
		const sync = () => setSettings(readSettings(viewer));
		for (const event of SETTINGS_EVENTS) viewer.addEventListener?.(event, sync);
		return () => {
			for (const event of SETTINGS_EVENTS) viewer.removeEventListener?.(event, sync);
		};
	}, [viewer]);

	if (!viewer || !settings) {
		return null;
	}

	const update = (partial: Partial<ViewerSettings>) => setSettings((current) => (current ? { ...current, ...partial } : current));

	return (
		<aside className={`potree-drawer potree-settings-panel potree-glass ${className}`} style={style} role="dialog" aria-label="Viewer settings">
			<header className="potree-drawer-header">
				<span className="potree-drawer-title">Settings</span>
				{onClose && (
					<button type="button" className="potree-drawer-icon-btn" title="Close panel" aria-label="Close panel" onClick={onClose}>
						<IconClose size={16} />
					</button>
				)}
			</header>

			<div className="potree-drawer-body potree-settings-body">
				<section className="potree-settings-section">
					<h3>Rendering</h3>

					<label className="potree-settings-row">
						<span>Point budget</span>
						<span className="potree-settings-value">{(settings.pointBudget / 1_000_000).toFixed(1)}M</span>
						<input
							type="range"
							min={100_000}
							max={10_000_000}
							step={100_000}
							value={settings.pointBudget}
							onChange={(event) => {
								const value = Number(event.target.value);
								update({ pointBudget: value });
								viewer.setPointBudget(value);
							}}
						/>
					</label>

					<label className="potree-settings-row">
						<span>Field of view</span>
						<span className="potree-settings-value">{settings.fov}°</span>
						<input
							type="range"
							min={30}
							max={120}
							step={1}
							value={settings.fov}
							onChange={(event) => {
								const value = Number(event.target.value);
								update({ fov: value });
								viewer.setFOV(value);
							}}
						/>
					</label>

					<label className="potree-settings-row">
						<span>Min node size</span>
						<span className="potree-settings-value">{settings.minNodeSize}</span>
						<input
							type="range"
							min={0}
							max={300}
							step={5}
							value={settings.minNodeSize}
							onChange={(event) => {
								const value = Number(event.target.value);
								update({ minNodeSize: value });
								viewer.setMinNodeSize(value);
							}}
						/>
					</label>

					<label className="potree-settings-row">
						<span>Move speed</span>
						<span className="potree-settings-value">{settings.moveSpeed.toFixed(1)}</span>
						<input
							type="range"
							min={1}
							max={1000}
							step={1}
							value={settings.moveSpeed}
							onChange={(event) => {
								const value = Number(event.target.value);
								update({ moveSpeed: value });
								viewer.setMoveSpeed(value);
							}}
						/>
					</label>

					<label className="potree-settings-row potree-settings-check">
						<input
							type="checkbox"
							checked={settings.showBoundingBox}
							onChange={(event) => {
								const value = event.target.checked;
								update({ showBoundingBox: value });
								viewer.setShowBoundingBox(value);
							}}
						/>
						<span>Show bounding box</span>
					</label>

					<label className="potree-settings-row potree-settings-check">
						<input
							type="checkbox"
							checked={settings.freeze}
							onChange={(event) => {
								const value = event.target.checked;
								update({ freeze: value });
								viewer.setFreeze(value);
							}}
						/>
						<span>Freeze view</span>
					</label>

					<label className="potree-settings-row potree-settings-check">
						<input
							type="checkbox"
							checked={settings.hqEnabled}
							disabled={!settings.hqSupported}
							aria-describedby={settings.hqSupported ? undefined : 'potree-hq-unsupported-reason'}
							onChange={(event) => {
								const value = event.target.checked;
								update({ hqEnabled: value });
								// `viewer.useHQ` is the renderer switch read by getPRenderer;
								// the legacy sidebar set the same field.
								viewer.useHQ = value;
							}}
						/>
						<span>Splat quality (HQ)</span>
					</label>
					{!settings.hqSupported && (
						<p
							id="potree-hq-unsupported-reason"
							className="potree-settings-hint"
							style={{ margin: 0, color: 'var(--potree-text-muted)', fontSize: '11px', lineHeight: 1.4 }}
						>
							HQ splat rendering is not supported by this browser build (float render targets or fragment depth
							unavailable).
						</p>
					)}
				</section>

				<section className="potree-settings-section">
					<h3>Eye-dome lighting</h3>
					<label className="potree-settings-row potree-settings-check">
						<input
							type="checkbox"
							checked={settings.edlEnabled}
							onChange={(event) => {
								const value = event.target.checked;
								update({ edlEnabled: value });
								viewer.setEDLEnabled(value);
							}}
						/>
						<span>Enable EDL</span>
					</label>

					<label className="potree-settings-row">
						<span>Radius</span>
						<span className="potree-settings-value">{settings.edlRadius.toFixed(1)}</span>
						<input
							type="range"
							min={0.5}
							max={4}
							step={0.1}
							value={settings.edlRadius}
							onChange={(event) => {
								const value = Number(event.target.value);
								update({ edlRadius: value });
								viewer.setEDLRadius(value);
							}}
						/>
					</label>

					<label className="potree-settings-row">
						<span>Strength</span>
						<span className="potree-settings-value">{settings.edlStrength.toFixed(1)}</span>
						<input
							type="range"
							min={0.1}
							max={3}
							step={0.1}
							value={settings.edlStrength}
							onChange={(event) => {
								const value = Number(event.target.value);
								update({ edlStrength: value });
								viewer.setEDLStrength(value);
							}}
						/>
					</label>

					<label className="potree-settings-row">
						<span>Opacity</span>
						<span className="potree-settings-value">{settings.edlOpacity.toFixed(2)}</span>
						<input
							type="range"
							min={0}
							max={1}
							step={0.05}
							value={settings.edlOpacity}
							onChange={(event) => {
								const value = Number(event.target.value);
								update({ edlOpacity: value });
								viewer.setEDLOpacity(value);
							}}
						/>
					</label>
				</section>

				<section className="potree-settings-section">
					<h3>Background</h3>
					<div className="potree-drawer-segmented">
						{BACKGROUNDS.map((background) => (
							<button
								key={background}
								type="button"
								className={settings.background === background ? 'active' : ''}
								aria-pressed={settings.background === background}
								onClick={() => {
									update({ background });
									viewer.setBackground(background);
								}}
							>
								{background}
							</button>
						))}
					</div>
				</section>

				<section className="potree-settings-section potree-settings-about">
					<h3>About</h3>
					<p>
						Potree is a WebGL point cloud viewer for large datasets, developed at TU Wien. Author: Markus
						Schütz. License: FreeBSD (2-clause BSD).
					</p>
					<p>
						<a href="https://github.com/potree/potree" target="_blank" rel="noreferrer">
							github.com/potree/potree
						</a>
					</p>
				</section>
			</div>
		</aside>
	);
};
