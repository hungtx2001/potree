import * as THREE from 'three';

interface Point2 {
	x: number;
	y: number;
}

function pointInPolygon(point: Point2, polygon: Point2[]): boolean {
	let inside = false;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const a = polygon[i];
		const b = polygon[j];
		const straddles = (a.y > point.y) !== (b.y > point.y);
		if (straddles && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) {
			inside = !inside;
		}
	}
	return inside;
}

function segmentsIntersect(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
	const cross = (o: Point2, p: Point2, q: Point2) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
	const d1 = cross(c, d, a);
	const d2 = cross(c, d, b);
	const d3 = cross(a, b, c);
	const d4 = cross(a, b, d);
	return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export class PolygonClipVolume extends THREE.Object3D {
	public static counter: number = 0;
	public camera: THREE.Camera;
	public viewMatrix: THREE.Matrix4;
	public projMatrix: THREE.Matrix4;
	public markers: THREE.Mesh[] = [];
	public initialized: boolean = false;
	public outline: THREE.LineLoop | null = null;

	private _selected = false;

	constructor(camera: THREE.Camera) {
		super();

		PolygonClipVolume.counter = (PolygonClipVolume.counter === undefined) ? 0 : PolygonClipVolume.counter + 1;
		this.name = 'polygon_clip_volume_' + PolygonClipVolume.counter;

		this.camera = camera.clone();
		this.camera.rotation.copy(camera.rotation);
		this.camera.rotation.order = camera.rotation.order;
		this.camera.updateMatrixWorld();
		if ((this.camera as any).updateProjectionMatrix) {
			(this.camera as any).updateProjectionMatrix();
		}
		this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();

		this.viewMatrix = this.camera.matrixWorldInverse.clone();
		this.projMatrix = this.camera.projectionMatrix.clone();

		this.markers = [];
		this.initialized = false;
	}

	/**
	 * Markers are stored in the insertion camera's normalized device coordinates
	 * because the clip polygon is evaluated in that fixed screen space. Selection
	 * feedback therefore projects them back into world space; it is not local
	 * geometry that can be transformed.
	 */
	get selected(): boolean {
		return this._selected;
	}

	set selected(value: boolean) {
		this._selected = value;
		this.updateOutline();
	}

	addMarker(position?: THREE.Vector3): void {
		const marker = new THREE.Mesh();
		if (position) marker.position.copy(position);
		let cancel: () => void;

		const drag = (e: any) => {
			const size = e.viewer.renderer.getSize(new THREE.Vector2());
			const projectedPos = new THREE.Vector3(
				2.0 * (e.drag.end.x / size.width) - 1.0,
				-2.0 * (e.drag.end.y / size.height) + 1.0,
				0
			);

			marker.position.copy(projectedPos);
		};

		const drop = () => {
			cancel();
		};

		cancel = () => {
			(marker as any).removeEventListener?.('drag', drag);
			(marker as any).removeEventListener?.('drop', drop);
		};

		(marker as any).addEventListener?.('drag', drag);
		(marker as any).addEventListener?.('drop', drop);

		this.markers.push(marker);
	}

	removeLastMarker(): void {
		if (this.markers.length > 0) {
			this.markers.splice(this.markers.length - 1, 1);
		}
		if (this._selected) this.updateOutline();
	}

	/** World-space polygon at the insertion camera's NDC z = 0 plane. */
	private worldPoints(): THREE.Vector3[] {
		const invProj = this.projMatrix.clone().invert();
		const invView = this.viewMatrix.clone().invert();

		return this.markers.map((marker) => {
			const point = new THREE.Vector4(marker.position.x, marker.position.y, 0, 1).applyMatrix4(invProj);
			point.divideScalar(point.w || 1);
			return new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(invView);
		});
	}

	/** Visible when selected: world outline of the screen-space clip polygon. */
	updateOutline(): void {
		const points = this.markers.length > 2 ? this.worldPoints() : [];

		if (!this.outline) {
			const geometry = new THREE.BufferGeometry();
			const material = new THREE.LineBasicMaterial({
				color: 0xffff00,
				depthTest: false,
				transparent: true,
				opacity: 0.9,
			});
			this.outline = new THREE.LineLoop(geometry, material);
			this.outline.name = 'polygon_clip_outline';
			this.outline.renderOrder = 999;
			this.add(this.outline);
		}

		this.outline.geometry.dispose();
		this.outline.geometry = new THREE.BufferGeometry().setFromPoints(points);
		this.outline.visible = this._selected && points.length > 2;
	}

	/**
	 * Picking tests the ray against the clip prism in the insertion camera's NDC
	 * space: project the ray into that screen space and test the resulting 2D
	 * segment against the stored polygon. This works after the camera moves,
	 * unlike a raycast against marker positions (which are NDC, not world).
	 */
	raycast(raycaster: THREE.Raycaster, intersects: THREE.Intersection[]): void {
		if (this.markers.length < 3) return;

		const viewProj = new THREE.Matrix4().multiplyMatrices(this.projMatrix, this.viewMatrix);
		const ray = raycaster.ray;
		const far = ray.origin.clone().addScaledVector(ray.direction, 1e7);

		const originH = new THREE.Vector4(ray.origin.x, ray.origin.y, ray.origin.z, 1).applyMatrix4(viewProj);
		const farH = new THREE.Vector4(far.x, far.y, far.z, 1).applyMatrix4(viewProj);

		if (originH.w <= 1e-6 && farH.w <= 1e-6) return;
		if (originH.w <= 1e-6 || farH.w <= 1e-6) {
			const t = (1e-6 - originH.w) / (farH.w - originH.w);
			const clipped = originH.clone().lerp(farH, t);
			if (originH.w <= 1e-6) {
				originH.copy(clipped);
			} else {
				farH.copy(clipped);
			}
		}

		const a = { x: originH.x / originH.w, y: originH.y / originH.w };
		const b = { x: farH.x / farH.w, y: farH.y / farH.w };
		const polygon = this.markers.map((marker) => ({ x: marker.position.x, y: marker.position.y }));

		let hit: Point2 | null = null;
		if (pointInPolygon(a, polygon)) {
			hit = a;
		} else if (pointInPolygon(b, polygon)) {
			hit = b;
		} else {
			for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
				if (segmentsIntersect(a, b, polygon[j], polygon[i])) {
					// Midpoint of the ray's NDC segment is a stable pick point.
					hit = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
					break;
				}
			}
		}

		if (!hit) return;

		const invProj = this.projMatrix.clone().invert();
		const invView = this.viewMatrix.clone().invert();
		const ndc = new THREE.Vector4(hit.x, hit.y, 0, 1).applyMatrix4(invProj);
		ndc.divideScalar(ndc.w || 1);
		const point = new THREE.Vector3(ndc.x, ndc.y, ndc.z).applyMatrix4(invView);

		intersects.push({
			distance: raycaster.ray.origin.distanceTo(point),
			object: this,
			point,
		});
	}
}
