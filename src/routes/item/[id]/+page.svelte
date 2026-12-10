<script lang="ts">
	import { enhance } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import { formatRuntime, post } from '#lib/api.ts';
	import MediaCard from '#lib/components/MediaCard.svelte';

	let { data, form } = $props();
	const item = $derived(data.item);
	const actors = $derived(item.credits.filter((c) => c.role === 'actor'));
	const makers = $derived(item.credits.filter((c) => c.role === 'director' || c.role === 'creator'));
	let failed = $state('');

	async function mark(change: { watched?: boolean; favorite?: boolean }, itemId = item.id) {
		failed = '';
		try {
			await post('/api/userdata', { itemId, ...change });
			await refreshAll();
		} catch (e) {
			failed = (e as Error).message;
		}
	}
</script>

<svelte:head><title>{item.title} · Reelhouse</title></svelte:head>

<div class="backdrop" class:none={!item.backdrop} style:background-image={item.backdrop ? `linear-gradient(#0b0b1066, #0b0b10cc), url(${item.backdrop})` : null}></div>

<div class="page body">
	<div class="head">
		<div class="poster" class:still={item.kind === 'episode'}>
			{#if item.kind === 'episode' && item.thumb}<img src={item.thumb} alt="" />
			{:else if item.poster}<img src={item.poster} alt="" />
			{:else}<span class="muted">{item.title}</span>{/if}
		</div>
		<div class="info">
			{#if item.seriesId}
				<p class="crumbs">
					<a href="/item/{item.seriesId}">{item.seriesTitle}</a>
					{#if item.seasonId} · <a href="/item/{item.seasonId}">{item.seasonNumber === 0 ? 'Specials' : `Season ${item.seasonNumber}`}</a> · {item.code}{/if}
				</p>
			{/if}
			<h1>{item.title}</h1>
			<p class="muted meta">
				{#if item.year}<span>{item.year}</span>{:else if item.premiered}<span>{item.premiered}</span>{/if}
				{#if item.runtime && (item.kind === 'movie' || item.kind === 'episode')}<span>{formatRuntime(item.runtime)}</span>{/if}
				{#if item.certification}<span class="cert">{item.certification}</span>{/if}
				{#if item.rating}<span>★ {item.rating.toFixed(1)}</span>{/if}
				{#if item.genres.length}<span>{item.genres.join(', ')}</span>{/if}
			</p>

			<div class="row">
				{#if data.play}
					<a class="button primary" href="/watch/{data.play.id}" data-sveltekit-preload-data="off">▶ {data.play.resume ? 'Resume' : 'Play'} {data.play.code}</a>
					{#if data.play.resume}<a class="button" href="/watch/{data.play.id}?start=0" data-sveltekit-preload-data="off">From the beginning</a>{/if}
				{/if}
				<button class:on={item.watched} aria-pressed={item.watched} onclick={() => mark({ watched: !item.watched })}>✓ {item.watched ? 'Watched' : 'Mark watched'}</button>
				<button class:on={item.favorite} aria-pressed={item.favorite} onclick={() => mark({ favorite: !item.favorite })}>♥ Favorite</button>
				{#if data.files.length}<a class="button" href="/api/stream/{data.files[0].id}?download=1" download>↓ Download</a>{/if}
			</div>
			{#if failed}<p class="error" role="alert">{failed}</p>{/if}

			{#if item.tagline}<p class="tagline">{item.tagline}</p>{/if}
			{#if item.overview}<p class="overview">{item.overview}</p>{/if}
			{#if makers.length}<p><span class="muted">{makers[0].role === 'director' ? 'Directed by' : 'Created by'}</span> {makers.map((m) => m.name).join(', ')}</p>{/if}
			{#if item.studios.length}<p class="muted">{item.studios.join(', ')}</p>{/if}
			{#if item.provider === 'wikipedia'}<p class="muted small">Description from Wikipedia (CC BY-SA).</p>{/if}
			{#if item.provider === 'tvmaze'}<p class="muted small">Data from TVmaze (CC BY-SA).</p>{/if}
		</div>
	</div>

	{#if data.seasons.length}
		<h2>Seasons</h2>
		<div class="grid">
			{#each data.seasons as season (season.id)}<MediaCard item={season} />{/each}
		</div>
	{/if}

	{#if data.episodes.length}
		<h2>Episodes</h2>
		<ul class="episodes">
			{#each data.episodes as episode (episode.id)}
				<li>
					<a class="still" href="/watch/{episode.id}" aria-label="Play {episode.title}" data-sveltekit-preload-data="off">
						{#if episode.image}<img src={episode.image} alt="" loading="lazy" />{/if}
						<span class="playicon">▶</span>
						{#if episode.progress > 0}<span class="progress" style:width="{episode.progress * 100}%"></span>{/if}
					</a>
					<div class="text">
						<a href="/item/{episode.id}"><strong>{episode.number} · {episode.title}</strong></a>
						<div class="muted">{formatRuntime(episode.runtime)}</div>
						<p>{episode.overview ?? ''}</p>
					</div>
					<button class:on={episode.watched} aria-pressed={episode.watched} aria-label="Watched: {episode.title}" onclick={() => mark({ watched: !episode.watched }, episode.id)}>✓</button>
				</li>
			{/each}
		</ul>
	{/if}

	{#if data.neighbours && (data.neighbours.previous || data.neighbours.next)}
		<nav class="row spread" aria-label="Episodes">
			<span>{#if data.neighbours.previous}<a class="button" href="/item/{data.neighbours.previous.id}">← {data.neighbours.previous.title}</a>{/if}</span>
			<span>{#if data.neighbours.next}<a class="button" href="/item/{data.neighbours.next.id}">{data.neighbours.next.title} →</a>{/if}</span>
		</nav>
	{/if}

	{#if actors.length}
		<h2>Cast</h2>
		<ul class="cast">
			{#each actors as actor, i (i)}
				<li><a href="/search?q={encodeURIComponent(actor.name)}"><strong>{actor.name}</strong></a><span class="muted">{actor.character ?? ''}</span></li>
			{/each}
		</ul>
	{/if}

	{#if data.files.length}
		<details>
			<summary>File information</summary>
			{#each data.files as file (file.id)}
				<p class="file">{file.name}<br /><span class="muted">{file.video} · {(file.size / 1024 ** 3).toFixed(2)} GB · {file.audio}{file.subtitles ? ` · Subtitles: ${file.subtitles}` : ''}</span></p>
			{/each}
		</details>
	{/if}

	{#if data.user?.isAdmin && data.files.length}
		<details open={!!form && ('subtitles' in form || 'subtitleMessage' in form)}>
			<summary>Subtitles</summary>
			<form method="POST" action="?/findSubtitles" use:enhance={() => ({ update }) => update({ reset: false })} class="row">
				{#if data.files.length > 1}
					<select name="file" aria-label="Version">
						{#each data.files as file (file.id)}<option value={file.id}>{file.name.split('/').at(-1)}</option>{/each}
					</select>
				{:else}
					<input type="hidden" name="file" value={data.files[0].id} />
				{/if}
				<input name="language" value={data.subtitleLanguage} aria-label="Language code" size="4" maxlength="3" required />
				<button>Search for subtitles</button>
			</form>
			{#if form && 'subtitleMessage' in form}<p role="status">{form.subtitleMessage}</p>{/if}
			{#each data.files as file (file.id)}
				{#each file.downloaded as subtitle (subtitle.id)}
					<form method="POST" action="?/removeSubtitle" use:enhance class="row spread found">
						<span>Downloaded: {subtitle.language.toUpperCase()} <span class="muted">{subtitle.name.split('.').at(-2)?.split('-')[0]}</span></span>
						<input type="hidden" name="file" value={file.id} />
						<input type="hidden" name="subtitle" value={subtitle.id} />
						<button class="danger">Remove</button>
					</form>
				{/each}
			{/each}
			{#if form && 'subtitles' in form && form.subtitles}
				{#if !form.subtitles.length}<p class="muted">Nothing found. Movies need an OpenSubtitles key (Admin → Subtitles).</p>{/if}
				{#each form.subtitles as result (`${result.provider}-${result.id}`)}
					<form method="POST" action="?/downloadSubtitle" use:enhance class="row spread found">
						<span>{result.release || 'Unnamed release'} <span class="muted">{result.provider}{result.exact ? ' · exact match' : ''}{result.hearingImpaired ? ' · SDH' : ''}</span></span>
						<input type="hidden" name="file" value={form.fileId} />
						<input type="hidden" name="language" value={form.language} />
						<input type="hidden" name="provider" value={result.provider} />
						<input type="hidden" name="id" value={result.id} />
						<button>Download</button>
					</form>
				{/each}
			{/if}
		</details>
	{/if}

	{#if data.user?.isAdmin && (item.kind === 'movie' || item.kind === 'series')}
		<details open={!!form && ('results' in form || 'message' in form)}>
			<summary>Fix metadata {item.matchStatus === 'unmatched' ? '(no match found)' : ''}</summary>
			<form method="POST" action="?/search" use:enhance={() => ({ update }) => update({ reset: false })} class="row">
				<input name="title" value={item.title} aria-label="Title" required />
				<input name="year" value={item.year ?? ''} inputmode="numeric" aria-label="Year" placeholder="Year" size="6" />
				<button>Search</button>
				<button formaction="?/refresh" formnovalidate>Refresh current match</button>
			</form>
			{#if form?.message}<p role="status">{form.message}</p>{/if}
			{#if form?.results}
				{#if !form.results.length}<p class="muted">No results. Check the title, or whether online metadata is enabled in the settings.</p>{/if}
				<ul class="results">
					{#each form.results as result (result.id)}
						<li>
							{#if result.posterUrl}<img src={result.posterUrl} alt="" width="60" referrerpolicy="no-referrer" />{/if}
							<div><strong>{result.title}</strong> {result.year ?? ''}<p class="muted">{result.overview.slice(0, 200)}</p></div>
							<form method="POST" action="?/identify" use:enhance>
								<input type="hidden" name="provider" value={result.provider} />
								<input type="hidden" name="id" value={result.id} />
								<button>Use this</button>
							</form>
						</li>
					{/each}
				</ul>
			{/if}
		</details>
	{/if}
</div>

<style>
	.backdrop { height: min(45vh, 420px); background: var(--surface) center 20% / cover; -webkit-mask-image: linear-gradient(#000 40%, transparent); mask-image: linear-gradient(#000 40%, transparent); }
	.body { position: relative; margin-top: -14rem; display: grid; gap: 1.5rem; grid-template-columns: minmax(0, 1fr); }
	.backdrop.none { height: 17rem; }
	.info { text-shadow: 0 1px 4px #000c; }
	.info .button, .info button { text-shadow: none; }
	.head { display: flex; gap: 2rem; align-items: flex-start; }
	.poster { flex: 0 0 220px; aspect-ratio: 2 / 3; border-radius: var(--radius); overflow: hidden; background: var(--surface-2); display: grid; place-items: center; text-align: center; box-shadow: 0 20px 50px #0009; }
	.poster.still { flex-basis: 360px; aspect-ratio: 16 / 9; }
	.poster img { width: 100%; height: 100%; object-fit: cover; }
	.info { min-width: 0; flex: 1; }
	.meta { display: flex; flex-wrap: wrap; gap: 0.3rem 1rem; }
	.cert { border: 1px solid var(--line); padding: 0 0.4rem; border-radius: 4px; }
	.tagline { font-style: italic; color: var(--accent); }
	.overview { max-width: 75ch; }
	.crumbs { margin: 0 0 0.3rem; color: var(--accent); }
	.small { font-size: 0.8rem; }
	h2 { margin: 0; }
	ul { list-style: none; margin: 0; padding: 0; }
	.episodes { display: grid; gap: 1rem; }
	.episodes li { display: flex; gap: 1rem; align-items: flex-start; }
	.still { position: relative; }
	a.still { flex: 0 0 220px; aspect-ratio: 16 / 9; border-radius: var(--radius); overflow: hidden; background: var(--surface-2); }
	a.still img { width: 100%; height: 100%; object-fit: cover; }
	.playicon { position: absolute; inset: 0; display: grid; place-items: center; font-size: 1.6rem; background: #0006; opacity: 0; }
	a.still:hover .playicon, a.still:focus-visible .playicon { opacity: 1; }
	.progress { position: absolute; left: 0; bottom: 0; height: 4px; background: var(--accent); }
	.text { flex: 1; min-width: 0; }
	.text p { margin: 0.3rem 0 0; max-width: 75ch; }
	.cast { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 0.6rem; }
	.cast li { background: var(--surface); border-radius: var(--radius); padding: 0.5rem 0.8rem; display: grid; }
	details { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 0.8rem 1rem; }
	summary { cursor: pointer; font-weight: 600; }
	.file { overflow-wrap: anywhere; }
	.found { border-top: 1px solid var(--line); padding: 0.5rem 0; flex-wrap: nowrap; }
	.found span { min-width: 0; overflow-wrap: anywhere; }
	.results li { display: flex; gap: 1rem; align-items: center; border-top: 1px solid var(--line); padding: 0.6rem 0; }
	.results div { flex: 1; min-width: 0; }
	.results p { margin: 0; }
	@media (max-width: 720px) {
		.backdrop.none { height: 9rem; }
		.body { margin-top: -8rem; }
		.head { flex-direction: column; gap: 1rem; }
		.poster { flex-basis: auto; width: 150px; }
		.poster.still { width: 100%; }
		a.still { flex-basis: 120px; }
		.text p { display: none; }
	}
</style>
