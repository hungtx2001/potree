import { decodeEptLazChunk } from './ept/decodeEptLaz.js';
import { workerScope } from './workerScope.js';

const scope = workerScope();

scope.onmessage = async (event: MessageEvent) => {
	try {
		const { message, transferables } = await decodeEptLazChunk(event.data);
		scope.postMessage(message, transferables);
	} catch (error) {
		scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
	}
};
