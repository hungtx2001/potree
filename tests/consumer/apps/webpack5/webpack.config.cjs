const fs = require('node:fs');
const path = require('node:path');

module.exports = {
	mode: 'production',
	entry: path.resolve(__dirname, 'src/main.js'),
	output: {
		path: path.resolve(__dirname, '../../dist/webpack5'),
		filename: 'bundle.js',
		clean: true,
		publicPath: 'auto',
	},
	resolve: {
		// Webpack 5.113+ auto-discovers a parent tsconfig.json and would apply
		// this repo's `paths` aliases (src/**) inside an independent consumer.
		tsconfig: false,
		// The consumer imports the built package, not its TypeScript declarations.
		extensions: ['.js', '.json', '.wasm'],
		mainFields: ['browser', 'module', 'main'],
		conditionNames: ['import', 'module', 'browser', 'default'],
		byDependency: {
			esm: {
				extensions: ['.js', '.json', '.wasm'],
				mainFields: ['browser', 'module', 'main'],
				conditionNames: ['import', 'module', 'browser', 'default'],
			},
		},
	},
	module: {
		rules: [{ test: /\.css$/, use: ['style-loader', 'css-loader'] }],
	},
	experiments: { topLevelAwait: true, typescript: false },
	plugins: [
		{
			apply(compiler) {
				const { Compilation, sources } = compiler.webpack;
				compiler.hooks.thisCompilation.tap('emit-index-html', (compilation) => {
					compilation.hooks.processAssets.tap(
						{ name: 'emit-index-html', stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL },
						() => {
							const html = fs.readFileSync(path.resolve(__dirname, 'index.html'));
							compilation.emitAsset('index.html', new sources.RawSource(html));
						}
					);
				});
			},
		},
	],
	stats: 'errors-warnings',
};
