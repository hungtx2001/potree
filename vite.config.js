import { defineConfig } from 'vite';
import { resolve } from 'path';
import react from '@vitejs/plugin-react';
import dts from 'vite-plugin-dts';

/**
 * Scope the distributed stylesheet to `.potree_container` so importing
 * `potree/css` never leaks `:root`, theme or generic component selectors into
 * the host application. Keyframe steps and selectors already scoped are kept.
 */
function scopedPotreeCss() {
  return {
    postcssPlugin: 'potree-scoped-css',
    Once(root) {
      root.walkRules((rule) => {
        const parent = rule.parent;
        if (parent && parent.type === 'atrule' && /keyframes/i.test(parent.name)) return;
        if (!rule.selector) return;
        rule.selectors = rule.selectors.map((selector) => {
          const sel = selector.trim();
          if (!sel || sel.includes('.potree_container')) return sel;
          if (/^:root\b/.test(sel)) return sel.replace(/^:root/, '.potree_container');
          if (/^\[data-theme/.test(sel)) return `.potree_container${sel}`;
          if (/^html\b/.test(sel)) return sel.replace(/^html/, '.potree_container');
          if (/^body\b/.test(sel)) return sel.replace(/^body/, '.potree_container');
          return `.potree_container ${sel}`;
        });
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [
    react(),
    dts({
      include: ['src/**/*.ts', 'src/**/*.tsx'],
      exclude: ['src/dev-main.tsx'],
      outDir: 'dist/types',
      insertTypesEntry: true,
      // Library declarations must not depend on Node globals: with @types/node
      // installed, `setTimeout` infers `NodeJS.Timeout` and the emitted .d.ts
      // breaks browser-only consumers ("Cannot find namespace 'NodeJS'").
      tsconfigPath: './tsconfig.build.json',
    }),
  ],
  css: {
    postcss: {
      plugins: [scopedPotreeCss()],
    },
  },
  build: {
    emptyOutDir: true,
    lib: {
      entry: {
        potree: resolve(__dirname, 'src/index.ts'),
        core: resolve(__dirname, 'src/core/index.ts'),
        react: resolve(__dirname, 'src/react/index.ts'),
        cesium: resolve(__dirname, 'src/cesium/index.ts'),
        'workers/DecoderWorker': resolve(__dirname, 'src/workers/DecoderWorker.ts'),
        'workers/DecoderWorker_brotli': resolve(__dirname, 'src/workers/DecoderWorker_brotli.ts'),
        'workers/BinaryDecoderWorker': resolve(__dirname, 'src/workers/BinaryDecoderWorker.ts'),
      },
      name: 'Potree',
      formats: ['es', 'cjs'],
      fileName: (format, entryName) => `${entryName}.${format === 'es' ? 'js' : 'cjs'}`,
    },
    rollupOptions: {
      external: [
        'three',
        'three/examples/jsm/lines/Line2.js',
        'three/examples/jsm/lines/LineGeometry.js',
        'three/examples/jsm/lines/LineMaterial.js',
        'three/examples/jsm/webxr/VRButton.js',
        'three/examples/jsm/webxr/XRControllerModelFactory.js',
        '@tweenjs/tween.js',
        'proj4',
        'json5',
        'copc',
        'i18next',
        '@ngageoint/geopackage',
        'react',
        'react-dom',
        'react/jsx-runtime',
      ],
      output: {
        globals: {
          three: 'THREE',
          react: 'React',
          'react-dom': 'ReactDOM',
        },
        assetFileNames: (assetInfo) => {
          if (assetInfo.name && assetInfo.name.endsWith('.css')) {
            return 'potree.css';
          }
          return assetInfo.name || '[name][extname]';
        },
      },
    },
    sourcemap: true,
  },
});
