// ES2024 API used by src/workers (tsconfig targets ES2022).
interface PromiseConstructor {
	withResolvers<T>(): {
		promise: Promise<T>;
		resolve: (value: T | PromiseLike<T>) => void;
		reject: (reason?: unknown) => void;
	};
}
