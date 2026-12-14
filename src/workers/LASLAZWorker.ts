/**
 * Full LAZ worker protocol: open / header / read / close.
 * State and decoding live in ./las/lazFile.ts.
 */
import { LazFileSession } from './las/lazFile.js';
import { workerScope } from './workerScope.js';

const scope = workerScope();

let session: LazFileSession | null = null;

const handle = async (message: Record<string, unknown>): Promise<Record<string, unknown>> => {
	switch (message.type) {
		case 'open': {
			if (session) session.close();
			session = await LazFileSession.open(message.arraybuffer as ArrayBuffer);
			return { type: 'open', status: 1 };
		}
		case 'header': {
			if (!session) throw new Error('You need to open the file before trying to read header');
			return { type: 'header', status: 1, header: session.getHeader() };
		}
		case 'read': {
			if (!session) throw new Error('You need to open the file before trying to read stuff');
			const { buffer, count, hasMoreData } = session.read(
				Number(message.count ?? 0),
				message.skip === undefined ? 1 : Number(message.skip),
			);
			return { type: 'read', status: 1, buffer, count, hasMoreData };
		}
		case 'close': {
			if (session) {
				session.close();
				session = null;
			}
			return { type: 'close', status: 1 };
		}
		default:
			throw new Error(`Unknown LAZ worker message type: ${String(message.type)}`);
	}
};

scope.onmessage = async (event: MessageEvent) => {
	const requestType = (event.data as { type?: unknown } | null)?.type;
	try {
		const response = await handle(event.data as Record<string, unknown>);
		const transfer = response.buffer instanceof ArrayBuffer ? [response.buffer] : [];
		scope.postMessage(response, transfer as Transferable[]);
	} catch (error) {
		scope.postMessage({
			type: requestType,
			status: 0,
			details: error instanceof Error ? error.message : String(error),
		});
	}
};
