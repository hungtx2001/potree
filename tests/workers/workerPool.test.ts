import { describe, expect, it, vi } from 'vitest';
import { WorkerPool, WorkerUnavailableError } from '../../src/core/runtime/WorkerPool.js';
import { workerNameFromKey } from '../../src/core/runtime/WorkerPool.js';

class FakeWorker {
	onmessage: ((event: MessageEvent) => void) | null = null;
	onerror: ((event: ErrorEvent) => void) | null = null;
	terminated = false;
	posted: unknown[] = [];

	postMessage(message: unknown): void {
		this.posted.push(message);
	}

	terminate(): void {
		this.terminated = true;
	}
}

function asWorker(worker: FakeWorker): Worker {
	// Test double: structurally implements the Worker surface the pool touches.
	return worker as unknown as Worker;
}

describe('WorkerPool', () => {
	it('throws an actionable error instead of falling back to a page-relative path', () => {
		const pool = new WorkerPool();
		pool.registerWorkerFactory('DecoderWorker', () => asWorker(new FakeWorker()));

		expect(() => pool.getWorker('EptBinaryDecoderWorker')).toThrow(WorkerUnavailableError);
		expect(() => pool.getWorker('EptBinaryDecoderWorker')).toThrow(
			/Potree worker "EptBinaryDecoderWorker" is not registered.*Registered workers: DecoderWorker/,
		);
	});

	it('uses registered factories and recycles workers with cleared handlers', () => {
		const pool = new WorkerPool();
		const created: FakeWorker[] = [];
		pool.registerWorkerFactory('LASDecoderWorker', () => {
			const worker = new FakeWorker();
			created.push(worker);
			return asWorker(worker);
		});

		const first = pool.getWorker('LASDecoderWorker');
		first.onmessage = () => {};
		pool.returnWorker('LASDecoderWorker', first);

		const second = pool.getWorker('LASDecoderWorker');
		expect(second).toBe(first);
		expect(created).toHaveLength(1);
		expect(second.onmessage).toBeNull();
		expect(second.onerror).toBeNull();
	});

	it('resolves legacy path strings through normalization but never creates a bare Worker', () => {
		const pool = new WorkerPool();
		pool.registerWorkerFactory('LASLAZWorker', () => asWorker(new FakeWorker()));

		expect(workerNameFromKey('workers/LASLAZWorker.js')).toBe('LASLAZWorker');
		expect(pool.getWorker('workers/LASLAZWorker.js')).toBeInstanceOf(FakeWorker);
	});

	it('uses setWorkerUrl as an override when a Worker global exists', () => {
		const pool = new WorkerPool();
		const urls: string[] = [];
		class StubWorker extends FakeWorker {
			constructor(url: string) {
				super();
				urls.push(url);
			}
		}
		vi.stubGlobal('Worker', StubWorker);
		try {
			pool.setWorkerUrl('DEMWorker', '/custom/DEMWorker.js');
			const worker = pool.getWorker('DEMWorker');
			expect(worker).toBeInstanceOf(StubWorker);
			expect(urls).toEqual(['/custom/DEMWorker.js']);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('discards a failed worker and terminates every pooled worker on abort', () => {
		const pool = new WorkerPool();
		const worker = new FakeWorker();
		pool.returnWorker('DecoderWorker', asWorker(worker));
		pool.discardWorker('DecoderWorker', asWorker(worker));
		expect(worker.terminated).toBe(true);
		expect(pool.workers.DecoderWorker).toHaveLength(0);

		const other = new FakeWorker();
		pool.returnWorker('DecoderWorker', asWorker(other));
		pool.terminateAll();
		expect(other.terminated).toBe(true);
		expect(pool.workers.DecoderWorker).toHaveLength(0);
	});
});
