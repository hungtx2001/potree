export {};

declare module '@hungtx2001/potree/css';

declare global {
	interface Window {
		__assets?: {
			done: boolean;
			error: string | null;
			resourcePath: string | null;
			reactMounted: boolean;
		};
		__potreeTest?: {
			done?: boolean;
			datasets?: Array<{
				name: string;
				ok?: boolean;
				error?: string;
				timedOut?: boolean;
				nonRootLoaded?: boolean;
				maxLoadedLevel?: number;
				loadedLevels?: number[];
				[key: string]: unknown;
			}>;
			lazDirect?: { ok?: boolean; [key: string]: unknown };
			classificationFilter?: {
				ok?: boolean;
				classifiedVisible?: number;
				classifiedHidden?: number;
				classifiedRestored?: number;
				unclassifiedVisible?: number;
				unclassifiedHidden?: number;
				classifiedAttributes?: string[];
				unclassifiedAttributes?: string[];
				[key: string]: unknown;
			};
			lifecycle?: { ok?: boolean; [key: string]: unknown };
			consoleErrors?: string[];
			fatal?: string;
			[key: string]: unknown;
		};
	}
}
