<script lang="ts">
	import { goto } from '$app/navigation';
	import type Hls from 'hls.js';
	import { onMount } from 'svelte';
	import { post } from '#lib/api.ts';

	interface Brief {
		id: number;
		name: string;
	}
	let { channel, previous, next }: { channel: Brief & { notes: string[] }; previous: Brief | null; next: Brief | null } = $props();

	let video: HTMLVideoElement;
	let error = $state('');
	let waiting = $state(true);
	let hls: Hls | null = null;
	// Chosen here so a start can be cancelled before the server has answered.
	let viewer: string | null = null;
	let destroyed = false;
	let attempt = 0;
	let reconnects = 0;

	const leave = () => viewer && navigator.sendBeacon(`/api/live/leave/${viewer}`);
	// randomUUID() only exists on https, and most home servers are plain http.
	const newViewer = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');

	function detach() {
		hls?.destroy();
		hls = null;
		video.removeAttribute('src');
		video.load();
		leave();
		viewer = null;
	}

	async function load() {
		const mine = ++attempt;
		detach();
		error = '';
		waiting = true;
		let started: { url: string };
		viewer = newViewer();
		try {
			started = await post(`/api/live/${channel.id}`, { viewer });
		} catch (e) {
			if (mine === attempt) fail((e as Error).message);
			return;
		}
		// The viewer moved on while the channel was starting; detach() already told the server.
		if (destroyed || mine !== attempt) return;
		const { default: HlsClass } = await import('hls.js');
		if (destroyed || mine !== attempt) return;
		if (HlsClass.isSupported()) {
			hls = new HlsClass({ liveSyncDurationCount: 2, backBufferLength: 30 });
			let mediaRetries = 0;
			hls.on(HlsClass.Events.ERROR, (_event, data) => {
				if (!data.fatal) return;
				// Reconnecting after a deliberate stop would just take the slot back.
				if (data.response?.code === 410) fail('Playback was stopped by the server, or this account is watching on too many devices.');
				else if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR && mediaRetries++ < 2) hls?.recoverMediaError();
				else reconnect();
			});
			hls.loadSource(started.url);
			hls.attachMedia(video);
		} else video.src = started.url;
		video.play().catch(() => (waiting = false));
	}

	function reconnect() {
		if (reconnects++ < 3) void load();
		else fail('The channel stopped. It may have gone offline.');
	}

	function fail(message: string) {
		detach();
		error = message;
		waiting = false;
	}

	const go = (to: Brief | null) => to && goto(`/live/${to.id}`, { replace: true });

	function keydown(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key === 'PageUp' || event.key === 'n') void go(next);
		else if (event.key === 'PageDown' || event.key === 'p') void go(previous);
		else if (event.key === 'Escape' && !document.fullscreenElement) void goto('/live');
		else return;
		event.preventDefault();
	}

	onMount(() => {
		void load();
		const hide = () => leave();
		const restore = (e: PageTransitionEvent) => e.persisted && void load();
		window.addEventListener('pagehide', hide);
		window.addEventListener('pageshow', restore);
		return () => {
			destroyed = true;
			window.removeEventListener('pagehide', hide);
			window.removeEventListener('pageshow', restore);
			detach();
		};
	});
</script>

<svelte:window onkeydown={keydown} />
<svelte:head><title>{channel.name} · Live TV · Reelhouse</title></svelte:head>

<div class="player">
	<div class="top row">
		<a class="button" href="/live" aria-label="Back to channels">←</a>
		<div class="name">
			<strong>{channel.name}</strong>
			<span class="muted">● Live{channel.notes.length ? ` · ${channel.notes.join(' · ')}` : ''}</span>
		</div>
		<button onclick={() => go(previous)} disabled={!previous} aria-label="Previous channel" title={previous?.name}>⏮</button>
		<button onclick={() => go(next)} disabled={!next} aria-label="Next channel" title={next?.name}>⏭</button>
	</div>
	<div class="screen">
		<!-- svelte-ignore a11y_media_has_caption -->
		<video
			bind:this={video}
			controls
			playsinline
			onplaying={() => {
				waiting = false;
				reconnects = 0;
			}}
			onwaiting={() => (waiting = true)}
			oncanplay={() => (waiting = false)}
			onerror={() => !hls && video.getAttribute('src') && reconnect()}
		></video>
		{#if error}
			<div class="center panel" role="alert">
				<p>{error}</p>
				<div class="row">
					<button class="primary" onclick={() => ((reconnects = 0), load())}>Try again</button>
					{#if next}<button onclick={() => go(next)}>Next channel</button>{/if}
				</div>
			</div>
		{:else if waiting}
			<div class="center spinner" role="status" aria-label="Loading channel"></div>
		{/if}
	</div>
</div>

<style>
	.player { position: fixed; inset: 0; background: #000; display: flex; flex-direction: column; }
	.top { flex-wrap: nowrap; padding: 0.6rem var(--gutter); background: var(--bg); }
	.name { flex: 1; min-width: 0; display: grid; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.screen { position: relative; flex: 1; min-height: 0; }
	video { width: 100%; height: 100%; }
	.center { position: absolute; top: 50%; left: 50%; translate: -50% -50%; width: max-content; max-width: calc(100% - 2rem); }
	.spinner { width: 56px; height: 56px; border-radius: 50%; border: 4px solid #fff3; border-top-color: var(--accent); animation: spin 0.8s linear infinite; pointer-events: none; }
	@keyframes spin { to { rotate: 360deg; } }
</style>
