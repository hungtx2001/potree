import { describe, expect, it } from 'vitest';
import { workerPool } from '../../src/core/runtime/runtime.js';

describe('WorkerPool reuse', () => {
	it('drops the previous consumer handlers when a worker is returned', () => {
		const worker = {
			onmessage: () => {},
			onerror: () => {},
		} as unknown as Worker;

		workerPool.returnWorker('inline-test-worker', worker);
		expect(worker.onmessage).toBeNull();
		expect(worker.onerror).toBeNull();
		// Do not leave the fake worker in the shared pool for other tests.
		workerPool.workers['inline-test-worker'] = [];
	});
});
