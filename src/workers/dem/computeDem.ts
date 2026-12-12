/**
 * Pure DEM rasterizer shared by DEMWorker and tests.
 */

export interface DemBoundingBox {
	min: number[];
	max: number[];
}

export interface DemDecodeInput {
	boundingBox: DemBoundingBox;
	position: ArrayBuffer | Float32Array;
}

export interface DemResult {
	dem: { width: number; height: number; data: ArrayBuffer };
}

export function computeDem(input: DemDecodeInput): DemResult {
	const { boundingBox } = input;
	const position = input.position instanceof Float32Array
		? input.position
		: new Float32Array(input.position);

	const width = 64;
	const height = 64;
	const numPoints = Math.floor(position.length / 3);

	const boxSize = {
		x: boundingBox.max[0] - boundingBox.min[0],
		y: boundingBox.max[1] - boundingBox.min[1],
	};

	const dem = new Float32Array(width * height);
	dem.fill(-Infinity);

	for (let i = 0; i < numPoints; i++) {
		const x = position[3 * i + 0];
		const y = position[3 * i + 1];
		const z = position[3 * i + 2];

		const dx = boxSize.x === 0 ? 0 : x / boxSize.x;
		const dy = boxSize.y === 0 ? 0 : y / boxSize.y;

		const ix = Math.trunc(Math.min(width * dx, width - 1));
		const iy = Math.trunc(Math.min(height * dy, height - 1));
		dem[ix + width * iy] = z;
	}

	return { dem: { width, height, data: dem.buffer } };
}
