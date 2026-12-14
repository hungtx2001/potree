import { decodeEpt } from './ept/decodeEpt.js';
import { decompressZstd } from './ept/decompressZstd.js';
import { workerScope } from './workerScope.js';

const scope = workerScope();

scope.onmessage = async (event: MessageEvent) => {
	try {
		const decompressed = await decompressZstd(new Uint8Array(event.data.buffer));
		const { message, transferables } = decodeEpt({ ...event.data, buffer: decompressed });
		scope.postMessage(message, transferables);
	} catch (error) {
		scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
	}
};
