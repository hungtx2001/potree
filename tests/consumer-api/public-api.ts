/**
 * Compile-only consumer fixture. `npx tsc --noEmit` checks it; Vitest ignores it.
 * It exercises the documented entry points through the tsconfig path aliases.
 */
import type {
	EventRecord,
	LoadPointCloudOptions,
	LoadPointCloudResult,
	LoadedPointCloud,
	Viewer,
	ViewerArgs,
	ViewerEvent,
	ViewerEventMap,
} from '@hungtx2001/potree';
import { CameraMode, Scene, Viewer as ViewerClass, loadPointCloud } from '@hungtx2001/potree';
import type { PotreeViewerProps, UsePotreeOptions, UsePotreeResult } from '@hungtx2001/potree/react';
import type { CesiumControls, CesiumPotreeOverlayProps } from '@hungtx2001/potree/cesium';

declare const viewer: Viewer;

viewer.addEventListener('pointcloud_added', (event) => {
	const pointcloud: LoadedPointCloud = event.pointcloud;
	void pointcloud;
});

viewer.addEventListener('focusing_cancelled', (event) => {
	const reason: string = event.reason;
	void reason;
});

viewer.addEventListener('custom_event', (event) => {
	const record: EventRecord = event;
	void record;
});

// @ts-expect-error -- a known event name must carry its own payload type.
viewer.addEventListener('pointcloud_added', (event: ViewerEventMap['pointcloud_removed']) => {
	void event;
});

const viewerArgs: ViewerArgs = {
	useDefaultRenderLoop: false,
	onPointCloudLoaded: (event) => {
		const loaded: LoadedPointCloud = event.pointcloud;
		void loaded;
	},
};

const remover: ViewerEvent = { type: 'cancel_insertions', target: viewer };
void remover;
void viewerArgs;
void viewer.setPointBudget(1_000_000);
void viewer.destroy();
const scene: Scene = viewer.scene;
void scene;
void new ViewerClass(null);
const mode: CameraMode = CameraMode.ORTHOGRAPHIC;
void mode;
const loadOptions: LoadPointCloudOptions = { signal: new AbortController().signal };
const loading: Promise<LoadPointCloudResult> = loadPointCloud(
	'/data/metadata.json',
	'site',
	undefined,
	loadOptions,
);
void loading.then((result) => {
	const pointcloud: LoadedPointCloud | undefined = result.pointcloud;
	if (pointcloud) {
		scene.addPointCloud(pointcloud);
		pointcloud.dispose();
	}
});

const props: PotreeViewerProps = {
	pointcloudUrl: '/data/metadata.json',
	toolbar: false,
	showSidebar: true,
	onPointcloudLoaded: (pointcloud) => void pointcloud,
};
void props;

declare const useOptions: UsePotreeOptions;
declare const useResult: UsePotreeResult;
void useOptions;
void useResult;

declare const cesiumControls: CesiumControls;
declare const overlayProps: CesiumPotreeOverlayProps;
void cesiumControls;
void overlayProps;
