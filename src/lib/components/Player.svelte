<script lang="ts">
	import { goto } from '$app/navigation';
	import type Hls from 'hls.js';
	import { onMount, tick } from 'svelte';
	import { post } from '#lib/api.ts';
	import { capabilities } from '#lib/capabilities.ts';
	import type { Playback } from '#lib/server/playback.ts';

	let { itemId, fromStart }: { itemId: number; fromStart: boolean } = $props();

	let root: HTMLDivElement;
	let video: HTMLVideoElement;
	let info = $state<Playback | null>(null);
	let error = $state('');
	let hls: Hls | null = null;

	let time = $state(0);
	let duration = $state(0);
	let buffered = $state(0);
	let paused = $state(true);
	let waiting = $state(true);
	let volume = $state(1);
	let muted = $state(false);
	let controls = $state(true);
	let menu = $state(false);
	let subtitle = $state<string | null>(null);
	let countdown = $state<number | null>(null);

	let hideTimer: ReturnType<typeof setTimeout>;
	let countdownTimer: ReturnType<typeof setInterval>;
	let forceTranscode = false;
	let attempt = 0;
	let touch = false;
	let destroyed = false;
	// Position is only reported once the video has actually played, so a failed load cannot erase it.
	let started = false;

	const clock = (seconds: number) => {
		const s = Math.max(0, Math.floor(seconds || 0));
		const parts = [Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0'));
		return s >= 3600 ? `${Math.floor(s / 3600)}:${parts.join(':')}` : parts.join(':');
	};

	function detach() {
		// A torn-down video reports position 0, which must never be saved.
		started = false;
		hls?.destroy();
		hls = null;
		if (video) {
			// Chrome keeps painting a cue if its track element is removed while showing.
			for (const track of video.textTracks) track.mode = 'disabled';
			video.removeAttribute('src');
			video.load();
		}
	}

	const endSession = (id: string | null | undefined) => id && navigator.sendBeacon(`/api/hls/${id}`);

	interface Options {
		fileId?: number;
		audio?: number | null;
		quality?: number | null;
		burn?: string | null;
	}

	async function load(options: Options, position: number | null) {
		const mine = ++attempt;
		error = '';
		waiting = true;
		const previous = info;
		let next: Playback;
		try {
			next = await post(`/api/play/${itemId}`, { caps: capabilities(), ...options, replaces: previous?.sessionId, transcode: forceTranscode });
		} catch (e) {
			if (mine === attempt) {
				error = (e as Error).message;
				waiting = false;
			}
			return;
		}
		if (destroyed || mine !== attempt) return void endSession(next.sessionId);
		detach();
		info = next;
		duration = next.duration;
		const start = position ?? (fromStart ? 0 : next.position);
		time = start;
		const burned = next.subtitles.find((s) => s.id === next.selectedSubtitle)?.image;
		// Keep the viewer's choice across reloads; the server's pick applies the first time.
		if (!previous || burned) subtitle = next.selectedSubtitle;
		else if (!next.subtitles.some((s) => s.id === subtitle && !s.image)) subtitle = null;

		if (next.mode === 'direct') {
			video.src = next.url;
			video.addEventListener('loadedmetadata', () => (video.currentTime = start), { once: true });
		} else {
			const { default: HlsClass } = await import('hls.js');
			if (destroyed || mine !== attempt) return;
			if (HlsClass.isSupported()) {
				let networkRetries = 0;
				let mediaRetries = 0;
				hls = new HlsClass({
					startPosition: start,
					maxBufferLength: 30,
					backBufferLength: 30,
					// The first segment of a transcode can take a while on slow servers.
					fragLoadPolicy: { default: { maxTimeToFirstByteMs: 70_000, maxLoadTimeMs: 120_000, timeoutRetry: { maxNumRetry: 2, retryDelayMs: 500, maxRetryDelayMs: 2000 }, errorRetry: { maxNumRetry: 3, retryDelayMs: 1000, maxRetryDelayMs: 4000 } } }
				});
				hls.on(HlsClass.Events.ERROR, (_event, data) => {
					if (!data.fatal) return;
					if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR && mediaRetries++ < 2) hls?.recoverMediaError();
					else if (data.type === HlsClass.ErrorTypes.NETWORK_ERROR && data.response?.code === 404 && networkRetries++ < 1) void load(options, video.currentTime || start);
					// Busy is not a playback failure: transcoding instead would only add load.
					else if (data.response?.code === 503) fail('The server is busy with other streams. Try again shortly.');
					else fallback('The stream stopped working.');
				});
				hls.loadSource(next.url);
				hls.attachMedia(video);
			} else {
				video.src = next.url;
				video.addEventListener('loadedmetadata', () => (video.currentTime = start), { once: true });
			}
		}
		video.volume = volume;
		video.muted = muted;
		video.play().catch(() => {
			// Autoplay blocked: show the play button.
			waiting = false;
		});
		await tick();
		showSubtitle();
	}

	function fail(message: string) {
		time = video.currentTime || time;
		error = message;
		waiting = false;
		detach();
	}

	/** One automatic retry with a full transcode before giving up. */
	function fallback(message: string) {
		const at = video.currentTime || time;
		if (!forceTranscode) {
			forceTranscode = true;
			void load(current(), at);
		} else fail(message);
	}

	const current = (): Options => ({
		fileId: info?.fileId,
		audio: info?.audio,
		quality: info?.quality,
		burn: info?.subtitles.find((s) => s.id === subtitle)?.image ? subtitle : null
	});

	const change = (options: Options) => {
		forceTranscode = false;
		void load({ ...current(), ...options }, video.currentTime || time);
	};

	function showSubtitle() {
		for (const track of video.textTracks) track.mode = track.id === subtitle ? 'showing' : 'disabled';
	}

	function chooseSubtitle(id: string | null) {
		const wasBurned = info?.subtitles.find((s) => s.id === subtitle)?.image;
		subtitle = id;
		const burn = info?.subtitles.find((s) => s.id === id)?.image;
		if (burn || wasBurned) change({ burn: burn ? id : null });
		else showSubtitle();
	}

	function report() {
		if (!info || !started) return;
		const body = JSON.stringify({ itemId, position: video.currentTime, sessionId: info.sessionId });
		void fetch('/api/progress', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {});
	}

	function poke() {
		controls = true;
		clearTimeout(hideTimer);
		hideTimer = setTimeout(() => {
			if (!paused && !menu) controls = false;
		}, 3000);
	}

	const toggle = () => (video.paused ? void video.play().catch(() => {}) : video.pause());
	const seek = (to: number) => {
		video.currentTime = Math.min(Math.max(0, to), Math.max(0, duration - 0.5));
		time = video.currentTime;
		countdown = null;
		clearInterval(countdownTimer);
		poke();
	};
	const setVolume = (v: number) => {
		volume = Math.min(1, Math.max(0, v));
		muted = volume === 0;
		video.volume = volume;
		video.muted = muted;
		localStorage.setItem('volume', String(volume));
	};

	async function fullscreen() {
		if (document.fullscreenElement) await document.exitFullscreen();
		else if (root.requestFullscreen) await root.requestFullscreen();
		// iPhone Safari only allows the video element itself.
		else (video as HTMLVideoElement & { webkitEnterFullscreen?: () => void }).webkitEnterFullscreen?.();
	}

	const go = (id: number) => goto(`/watch/${id}`, { replace: true });

	function ended() {
		report();
		if (!info?.next) return void goto(info!.backHref, { replace: true });
		controls = true;
		if (!info.autoplay) return;
		countdown = 8;
		countdownTimer = setInterval(() => {
			if (countdown !== null && --countdown <= 0) {
				clearInterval(countdownTimer);
				void go(info!.next!.id);
			}
		}, 1000);
	}

	function keydown(event: KeyboardEvent) {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const target = event.target as HTMLElement;
		// Let focused controls handle their own keys.
		if (/^(SELECT|INPUT)$/.test(target.tagName) && event.key !== 'Escape') return;
		if (target.tagName === 'BUTTON' && (event.key === ' ' || event.key === 'Enter')) return;
		const actions: Record<string, () => unknown> = {
			' ': toggle,
			k: toggle,
			ArrowLeft: () => seek(video.currentTime - 10),
			ArrowRight: () => seek(video.currentTime + 10),
			j: () => seek(video.currentTime - 10),
			l: () => seek(video.currentTime + 10),
			ArrowUp: () => setVolume(volume + 0.1),
			ArrowDown: () => setVolume(volume - 0.1),
			f: fullscreen,
			m: () => (video.muted = muted = !muted),
			c: () => chooseSubtitle(subtitle ? null : (info?.subtitles.find((s) => !s.image)?.id ?? null)),
			n: () => info?.next && go(info.next.id),
			Escape: () => (menu ? (menu = false) : !document.fullscreenElement && info && goto(info.backHref))
		};
		const action = actions[event.key];
		if (action) {
			event.preventDefault();
			void action();
			poke();
		}
	}

	onMount(() => {
		volume = Number(localStorage.getItem('volume') ?? 1);
		if (!(volume >= 0 && volume <= 1)) volume = 1;
		void load({}, null);
		poke();
		const interval = setInterval(() => !video.paused && report(), 10_000);
		// A paused stream still needs to stay alive on the server.
		const keepalive = setInterval(() => video.paused && report(), 60_000);
		const leave = () => {
			report();
			endSession(info?.sessionId);
		};
		// Coming back through the back/forward cache needs a fresh stream.
		const restore = (e: PageTransitionEvent) => e.persisted && info?.sessionId && void load(current(), time);
		window.addEventListener('pagehide', leave);
		window.addEventListener('pageshow', restore);
		return () => {
			leave();
			destroyed = true;
			clearInterval(interval);
			clearInterval(keepalive);
			clearInterval(countdownTimer);
			clearTimeout(hideTimer);
			window.removeEventListener('pagehide', leave);
			window.removeEventListener('pageshow', restore);
			detach();
		};
	});
</script>

<svelte:window onkeydown={keydown} />
<svelte:head><title>{info?.title ?? 'Playing'} · Reelhouse</title></svelte:head>

<div class="player" class:idle={!controls} bind:this={root} onpointermove={poke} role="presentation">
	<!-- svelte-ignore a11y_media_has_caption -->
	<video
		bind:this={video}
		playsinline
		onclick={() => (touch ? (controls ? (controls = false) : poke()) : toggle())}
		onpointerdown={(e) => (touch = e.pointerType === 'touch')}
		ondblclick={fullscreen}
		onplay={() => {
			paused = false;
			poke();
		}}
		onpause={() => {
			paused = true;
			controls = true;
			report();
		}}
		onplaying={() => {
			waiting = false;
			started = true;
		}}
		onwaiting={() => (waiting = true)}
		oncanplay={() => (waiting = false)}
		onseeked={() => (waiting = false)}
		ontimeupdate={() => {
			// Ignore the zero reported while a source is being swapped.
			if (started) time = video.currentTime;
		}}
		onprogress={() => (buffered = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0)}
		onvolumechange={() => (muted = video.muted)}
		onended={ended}
		onerror={() => !hls && video.getAttribute('src') && fallback('This video could not be played.')}
	>
		{#if info}
			{#key info.url}
				{#each info.subtitles as track (track.id)}
					{#if track.url}
						<track kind="subtitles" id={track.id} src={track.id === subtitle ? track.url : undefined} label={track.label} srclang={track.language || 'und'} onload={showSubtitle} />
					{/if}
				{/each}
			{/key}
		{/if}
	</video>

	{#if error}
		<div class="center panel" role="alert">
			<p>{error}</p>
			<div class="row">
				<button class="primary" onclick={() => ((forceTranscode = false), load(current(), time))}>Try again</button>
				<a class="button" href="/item/{itemId}">Back</a>
			</div>
		</div>
	{:else if waiting}
		<div class="center spinner" role="status" aria-label="Loading"></div>
	{:else if paused && countdown === null}
		<button class="center big" onclick={toggle} aria-label="Play">▶</button>
	{/if}

	{#if info?.next && countdown !== null}
		<div class="upnext panel">
			<p class="muted">Next in {countdown}s</p>
			<p><strong>{info.next.title}</strong></p>
			<div class="row">
				<button class="primary" onclick={() => go(info!.next!.id)}>Play now</button>
				<button
					onclick={() => {
						clearInterval(countdownTimer);
						countdown = null;
					}}>Cancel</button
				>
			</div>
		</div>
	{/if}

	<div class="top">
		<a class="button" href={info?.backHref ?? `/item/${itemId}`} aria-label="Back">←</a>
		<div>
			<strong>{info?.title ?? ''}</strong>
			<div class="muted">{info?.subtitle ?? ''}{info && info.mode !== 'direct' ? ` · ${info.mode === 'remux' ? 'Remuxing' : 'Transcoding'}` : ''}</div>
		</div>
	</div>

	<div class="bottom">
		<input
			class="seek"
			type="range"
			min="0"
			max={duration || 1}
			step="0.1"
			value={time}
			aria-label="Seek"
			aria-valuetext="{clock(time)} of {clock(duration)}"
			style:--played="{(time / (duration || 1)) * 100}%"
			style:--buffered="{(buffered / (duration || 1)) * 100}%"
			oninput={(e) => seek(Number(e.currentTarget.value))}
		/>
		<div class="row">
			<button onclick={toggle} aria-label={paused ? 'Play' : 'Pause'}>{paused ? '▶' : '❚❚'}</button>
			<button onclick={() => seek(video.currentTime - 10)} aria-label="Back 10 seconds">−10</button>
			<button onclick={() => seek(video.currentTime + 10)} aria-label="Forward 10 seconds">+10</button>
			{#if info?.previous}<button onclick={() => go(info!.previous!.id)} aria-label="Previous episode">⏮</button>{/if}
			{#if info?.next}<button onclick={() => go(info!.next!.id)} aria-label="Next episode">⏭</button>{/if}
			<span class="time">{clock(time)} / {clock(duration)}</span>
			<span class="spacer"></span>
			<button onclick={() => (video.muted = !video.muted)} aria-label={muted ? 'Unmute' : 'Mute'}>{muted ? '🔇' : '🔊'}</button>
			<input class="volume" type="range" min="0" max="1" step="0.05" value={muted ? 0 : volume} oninput={(e) => setVolume(Number(e.currentTarget.value))} aria-label="Volume" />
			<button class:on={menu} aria-expanded={menu} onclick={() => (menu = !menu)} aria-label="Audio, subtitles and quality">⚙</button>
			<button onclick={() => (document.pictureInPictureElement ? document.exitPictureInPicture() : video.requestPictureInPicture?.())} aria-label="Picture in picture">⧉</button>
			<button onclick={fullscreen} aria-label="Fullscreen">⛶</button>
		</div>
	</div>

	{#if menu && info}
		<div class="menu panel">
			<label>
				Subtitles
				<select value={subtitle ?? ''} onchange={(e) => chooseSubtitle(e.currentTarget.value || null)}>
					<option value="">Off</option>
					{#each info.subtitles as s (s.id)}<option value={s.id}>{s.label}{s.image ? ' (burned in)' : ''}</option>{/each}
				</select>
			</label>
			{#if info.audioTracks.length > 1}
				<label>
					Audio
					<select value={info.audio} onchange={(e) => change({ audio: Number(e.currentTarget.value) })}>
						{#each info.audioTracks as a (a.index)}<option value={a.index}>{a.label}</option>{/each}
					</select>
				</label>
			{/if}
			<label>
				Quality
				<select value={String(info.quality ?? '')} onchange={(e) => change({ quality: Number(e.currentTarget.value) || null })}>
					<option value="">Original</option>
					{#each info.qualities as q (q)}<option value={String(q)}>{q}p</option>{/each}
				</select>
			</label>
			{#if info.files.length > 1}
				<label>
					Version
					<select value={info.fileId} onchange={(e) => change({ fileId: Number(e.currentTarget.value), audio: null, burn: null })}>
						{#each info.files as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
					</select>
				</label>
			{/if}
		</div>
	{/if}
</div>

<style>
	.player { position: fixed; inset: 0; background: #000; overflow: hidden; }
	.player.idle { cursor: none; }
	video { width: 100%; height: 100%; }
	.top, .bottom { position: absolute; left: 0; right: 0; padding: 1rem var(--gutter); transition: opacity 0.2s; }
	.top { top: 0; display: flex; gap: 1rem; align-items: center; background: linear-gradient(#000c, transparent); }
	.bottom { bottom: 0; padding-bottom: max(1rem, env(safe-area-inset-bottom)); background: linear-gradient(transparent, #000d); }
	.idle .top, .idle .bottom { opacity: 0; pointer-events: none; }
	.bottom button { padding: 0.4rem 0.75rem; background: #fff1; border-color: transparent; }
	.bottom button.on { border-color: var(--accent); }
	.spacer { flex: 1; }
	.time { font-variant-numeric: tabular-nums; }
	input[type='range'] { appearance: none; background: transparent; border: 0; padding: 0; accent-color: var(--accent); cursor: pointer; }
	.seek { width: 100%; height: 20px; margin-bottom: 0.4rem; }
	.seek::-webkit-slider-runnable-track {
		height: 5px; border-radius: 3px;
		background: linear-gradient(90deg, var(--accent) var(--played), #fff6 var(--played), #fff6 var(--buffered), #fff3 var(--buffered));
	}
	.seek::-webkit-slider-thumb { appearance: none; width: 15px; height: 15px; border-radius: 50%; background: var(--accent); margin-top: -5px; }
	.seek::-moz-range-track { height: 5px; background: #fff3; }
	.seek::-moz-range-progress { height: 5px; background: var(--accent); }
	input.volume[type='range'] { width: 90px; appearance: auto; }
	.center { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); }
	.big { width: 76px; height: 76px; font-size: 1.8rem; border-radius: 50%; background: #000a; }
	.spinner { width: 56px; height: 56px; margin: -28px 0 0 -28px; transform: none; border-radius: 50%; border: 4px solid #fff3; border-top-color: var(--accent); animation: spin 0.8s linear infinite; pointer-events: none; }
	@keyframes spin { to { rotate: 360deg; } }
	.menu { position: absolute; right: var(--gutter); bottom: 7rem; width: min(320px, calc(100% - 2rem)); display: grid; gap: 0.8rem; max-height: 60vh; overflow: auto; }
	.upnext { position: absolute; right: var(--gutter); bottom: 7rem; }
	video::cue { background: #000a; font-size: 1em; }
	/* Keep subtitles clear of the control bar while it is showing. */
	.player:not(.idle) video::-webkit-media-text-track-container { transform: translateY(-6.5rem); }
	@media (max-width: 600px) { input.volume[type='range'] { display: none; } .top, .bottom { padding-inline: 0.6rem; } }
</style>
