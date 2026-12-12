/**
 * Potree 1.x binary decoder worker. Decoding lives in
 * ./potree/decodeBinaryPoints.ts so tests and the embedded Blob fallback run
 * the same code.
 */
import { decodeBinaryPoints } from './potree/decodeBinaryPoints.js';
import { workerScope } from './workerScope.js';

const scope = workerScope();

scope.onmessage = (event: MessageEvent) => {
	try {
		const { message, transferables } = decodeBinaryPoints(event.data);
		scope.postMessage(message, transferables);
	} catch (error) {
		scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
	}
};
