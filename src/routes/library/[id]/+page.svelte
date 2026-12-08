<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import MediaCard from '#lib/components/MediaCard.svelte';

	let { data } = $props();

	function link(changes: Record<string, string>) {
		const url = new URL(page.url.href);
		url.searchParams.delete('page');
		for (const [key, value] of Object.entries(changes)) {
			if (value) url.searchParams.set(key, value);
			else url.searchParams.delete(key);
		}
		return url.pathname + url.search;
	}
	const change = (key: string) => (event: Event) => goto(link({ [key]: (event.currentTarget as HTMLSelectElement).value }));
</script>

<svelte:head><title>{data.library.name} · Reelhouse</title></svelte:head>

<div class="page">
	<div class="row spread bar">
		<h1>{data.library.name} <span class="muted count">{data.total}</span></h1>
		<div class="row">
			<select aria-label="Sort by" value={data.sort} onchange={change('sort')}>
				<option value="title">Title</option>
				<option value="added">Recently added</option>
				<option value="year">Release year</option>
				<option value="rating">Rating</option>
			</select>
			<select aria-label="Genre" value={data.genre} onchange={change('genre')}>
				<option value="">All genres</option>
				{#each data.genres as genre (genre)}<option value={genre}>{genre}</option>{/each}
			</select>
			<select aria-label="Filter" value={data.filter} onchange={change('filter')}>
				<option value="">Everything</option>
				<option value="unwatched">Unwatched</option>
				<option value="watched">Watched</option>
				<option value="favorites">Favorites</option>
			</select>
		</div>
	</div>

	{#if data.items.length}
		<div class="grid">
			{#each data.items as item (item.id)}<MediaCard {item} />{/each}
		</div>
	{:else}
		<p class="muted">Nothing matches.</p>
	{/if}

	{#if data.pages > 1}
		<nav class="row pager" aria-label="Pages">
			{#if data.page > 1}<a class="button" href={link({ page: String(data.page - 1) })}>← Previous</a>{/if}
			<span class="muted">Page {data.page} of {data.pages}</span>
			{#if data.page < data.pages}<a class="button" href={link({ page: String(data.page + 1) })}>Next →</a>{/if}
		</nav>
	{/if}
</div>

<style>
	.bar { margin-bottom: 1.2rem; }
	.bar h1 { margin: 0; }
	.count { font-size: 1rem; font-weight: 400; }
	.pager { justify-content: center; margin-top: 2rem; }
</style>
