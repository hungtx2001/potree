declare module 'zstd-codec' {
	export interface ZstdStreaming {
		decompress(bytes: Uint8Array): Uint8Array;
		close?(): void;
		delete?(): void;
	}
	export interface ZstdCodecInstance {
		Streaming: new () => ZstdStreaming;
		Simple: new () => { decompress(bytes: Uint8Array): Uint8Array };
	}
	export const ZstdCodec: {
		run(callback: (zstd: ZstdCodecInstance) => void): void;
	};
}
