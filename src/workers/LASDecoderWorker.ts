import { decodeLasPoints } from './las/decodeLas.js';
import { workerScope } from './workerScope.js';

const scope = workerScope();

scope.onmessage = (event: MessageEvent) => {
	try {
		const { message, transferables } = decodeLasPoints(event.data);
		scope.postMessage(message, transferables);
	} catch (error) {
		scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
	}
};
