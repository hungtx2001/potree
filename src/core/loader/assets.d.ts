// Vite asset query imports used by bundled workers (e.g. laz-perf wasm).
declare module '*?url' {
	const url: string;
	export default url;
}
