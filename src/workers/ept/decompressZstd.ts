/**
 * zstd-codec wrapper shared by EptZstandardDecoderWorker and tests.
 *
 * The package resolves its WASM binding from a data: URI embedded in
 * `lib/zstd-codec-binding-wasm.js`, so bundling zstd-codec into the worker
 * keeps decoding self-contained (no external .wasm fetch, no CSP unsafe-eval
 * beyond the worker itself). The codec instance is created once per worker.
 */
import { ZstdCodec, type ZstdCodecInstance } from 'zstd-codec';

let codecPromise: Promise<ZstdCodecInstance> | null = null;

export function getZstdCodec(): Promise<ZstdCodecInstance> {
	if (!codecPromise) {
		const { promise, resolve, reject } = Promise.withResolvers<ZstdCodecInstance>();
		codecPromise = promise;
		try {
			ZstdCodec.run(resolve);
		} catch (error) {
			reject(error);
		}
		// Allow a retry after a failed initialization instead of caching the rejection forever.
		promise.catch(() => {
			codecPromise = null;
		});
	}
	return codecPromise;
}

export async function decompressZstd(input: Uint8Array): Promise<Uint8Array> {
	const codec = await getZstdCodec();
	const streaming = new codec.Streaming();
	try {
		const output = streaming.decompress(input);
		return new Uint8Array(output.buffer, output.byteOffset, output.byteLength);
	} finally {
		streaming.close?.();
	}
}
