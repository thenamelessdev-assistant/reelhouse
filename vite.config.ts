import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	// hls.js is one large chunk, loaded only when a converted stream plays.
	build: { chunkSizeWarningLimit: 700 },
	plugins: [sveltekit({ adapter: adapter(), version: { pollInterval: 0 } })]
});
