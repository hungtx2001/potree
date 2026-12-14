import { createBlobDecoderWorker, createBlobBinaryDecoderWorker } from '../../workers/embeddedWorkers.js';

export type WorkerFactory = () => Worker;

/** Accept legacy path strings (`workers/LASLAZWorker.js`) as logical names. */
export function workerNameFromKey(key: string): string {
	const base = key.split('/').pop() ?? key;
	return base.replace(/\.c?js$/, '');
}

export class WorkerUnavailableError extends Error {
	public readonly workerName: string;
	public readonly registeredWorkerNames: string[];

	constructor(workerName: string, registeredWorkerNames: string[], factoryError?: unknown) {
		const registered = registeredWorkerNames.length > 0 ? registeredWorkerNames.join(', ') : '(none)';
		super(
			`Potree worker "${workerName}" is not registered. ` +
			`Register it with workerPool.registerWorkerFactory("${workerName}", () => new Worker(...)) ` +
			`or workerPool.setWorkerUrl("${workerName}", url). ` +
			`Registered workers: ${registered}.` +
			(factoryError instanceof Error ? ` Last factory error: ${factoryError.message}` : ''),
		);
		this.name = 'WorkerUnavailableError';
		this.workerName = workerName;
		this.registeredWorkerNames = registeredWorkerNames;
	}
}

export class WorkerPool {
	public workers: Record<string, Worker[]> = {};
	public workerUrls: Record<string, string> = {};
	public workerFactories: Record<string, WorkerFactory> = {};

	public registerWorkerFactory(name: string, factory: WorkerFactory): void {
		this.workerFactories[name] = factory;
	}

	public setWorkerUrl(name: string, url: string): void {
		this.workerUrls[name] = url;
	}

	/** Resolve a logical name or legacy URL/path to the key used in the maps. */
	private resolveName(key: string): string {
		if (this.workers[key] || this.workerFactories[key] || this.workerUrls[key]) return key;
		const normalized = workerNameFromKey(key);
		return normalized || key;
	}

	public getWorker(urlOrType: string): Worker {
		const key = this.resolveName(urlOrType);
		if (!this.workers[key]) {
			this.workers[key] = [];
		}

		const pooled = this.workers[key].pop();
		if (pooled) {
			// Never let a stale handler from a previous consumer receive this worker's next message.
			pooled.onmessage = null;
			pooled.onerror = null;
			return pooled;
		}

		return this.createWorker(key);
	}

	private createWorker(key: string): Worker {
		let factoryError: unknown;
		const factory = this.workerFactories[key];
		if (factory) {
			try {
				const worker = factory();
				if (worker) return worker;
			} catch (error) {
				factoryError = error;
			}
		}

		const target = this.workerUrls[key];
		if (target) {
			try {
				return new Worker(target, { type: 'module' });
			} catch (moduleError) {
				try {
					return new Worker(target);
				} catch (classicError) {
					factoryError = classicError ?? moduleError;
				}
			}
		}

		const blobWorker =
			key === 'DecoderWorker' ? createBlobDecoderWorker()
				: key === 'BinaryDecoderWorker' ? createBlobBinaryDecoderWorker()
					: null;
		if (blobWorker) return blobWorker;

		throw new WorkerUnavailableError(key, [
			...Object.keys(this.workerFactories),
			...Object.keys(this.workerUrls),
		], factoryError);
	}

	/** Return a worker to the pool for reuse, dropping the previous consumer's closures. */
	public returnWorker(urlOrType: string, worker: Worker): void {
		const key = this.resolveName(urlOrType);
		if (!this.workers[key]) {
			this.workers[key] = [];
		}
		worker.onmessage = null;
		worker.onerror = null;
		if (!this.workers[key].includes(worker)) {
			this.workers[key].push(worker);
		}
	}

	/** Terminate a worker that hit an unrecoverable error and drop it from the pool. */
	public discardWorker(urlOrType: string, worker: Worker): void {
		const key = this.resolveName(urlOrType);
		const bucket = this.workers[key];
		if (bucket) {
			const index = bucket.indexOf(worker);
			if (index !== -1) bucket.splice(index, 1);
		}
		try {
			worker.terminate();
		} catch {
			// Already terminated.
		}
	}

	/** Terminate every worker (viewer dispose / abort). */
	public terminateAll(): void {
		for (const key of Object.keys(this.workers)) {
			for (const worker of this.workers[key]) {
				try {
					worker.terminate();
				} catch {
					// Already terminated.
				}
			}
			this.workers[key] = [];
		}
	}
}
