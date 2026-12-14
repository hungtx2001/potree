#!/usr/bin/env node
/**
 * Print the WebGL renderer used by the Playwright Chromium build.
 *
 *   node scripts/gpu-probe.mjs                 # SwiftShader (software) unless
 *                                              # POTREE_BROWSER_GPU=1
 *   POTREE_BROWSER_GPU=1 node scripts/gpu-probe.mjs --require-hardware
 *
 * `--require-hardware` exits 1 when the renderer reports SwiftShader/llvmpipe
 * or a software GL string. Used by docs/release/GPU-ACCEPTANCE.md to prove a
 * physical GPU run is not software WebGL.
 */
import { chromium } from '@playwright/test';

const requireHardware = process.argv.includes('--require-hardware');
const hardware = process.env.POTREE_BROWSER_GPU === '1';

const browser = await chromium.launch({
	channel: 'chromium',
	args: hardware
		? ['--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-gpu-vsync']
		: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

try {
	const page = await browser.newPage();
	const info = await page.evaluate(() => {
		const canvas = document.createElement('canvas');
		const gl = canvas.getContext('webgl2');
		if (!gl) return { webgl2: false };
		const ext = gl.getExtension('WEBGL_debug_renderer_info');
		return {
			webgl2: true,
			renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
			vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
			version: gl.getParameter(gl.VERSION),
		};
	});
	console.log(JSON.stringify(info, null, 2));

	const software = !info.webgl2 || /swiftshader|llvmpipe|software|basic render/i.test(String(info.renderer));
	if (requireHardware && software) {
		console.error('FAIL: software WebGL detected; this run does not satisfy physical-GPU acceptance.');
		process.exitCode = 1;
	}
} finally {
	await browser.close();
}
