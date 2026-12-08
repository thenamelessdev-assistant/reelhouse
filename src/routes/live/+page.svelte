<script lang="ts">
	import { goto, refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import { post } from '#lib/api.ts';
	import ChannelLogo from '#lib/components/ChannelLogo.svelte';

	let { data } = $props();
	let failed = $state('');

	function link(changes: Record<string, string>) {
		const url = new URL(page.url.href);
		url.searchParams.delete('page');
		for (const [key, value] of Object.entries(changes)) {
			if (value) url.searchParams.set(key, value);
			else url.searchParams.delete(key);
		}
		return url.pathname + url.search;
	}

	async function favorite(id: number, value: boolean) {
		failed = '';
		try {
			await post('/api/live/favorite', { id, favorite: value });
			await refreshAll();
		} catch (e) {
			failed = (e as Error).message;
		}
	}
</script>

<svelte:head><title>Live TV · Reelhouse</title></svelte:head>

<div class="page">
	<div class="row spread bar">
		<h1>Live TV <span class="muted count">{data.total}</span></h1>
		<form class="row" action="/live" role="search">
			<input type="search" name="q" value={data.query} placeholder="Find a channel…" aria-label="Find a channel" />
			<select name="group" aria-label="Category" value={data.group} onchange={(e) => goto(link({ group: e.currentTarget.value }))}>
				<option value="">All categories</option>
				{#each data.groups as group (group)}<option value={group}>{group}</option>{/each}
			</select>
			<a class="button" class:on={data.favorites} aria-current={data.favorites ? 'true' : undefined} href={link({ favorites: data.favorites ? '' : '1' })}>★ Favorites</a>
		</form>
	</div>
	{#if failed}<p class="error" role="alert">{failed}</p>{/if}

	{#if !data.loaded}
		<div class="panel narrow">
			<h2>No channels yet</h2>
			<p class="muted">
				The channel list is downloaded automatically and can take a moment.
				{#if data.user?.isAdmin}If it stays empty, check <a href="/admin/livetv">Admin → Live TV</a>.{/if}
			</p>
			<button onclick={() => refreshAll()}>Reload</button>
		</div>
	{:else if !data.channels.length}
		<p class="muted">No channels match.</p>
	{/if}

	<ul>
		{#each data.channels as channel (channel.id)}
			<li>
				<a href="/live/{channel.id}" data-sveltekit-preload-data="off">
					<ChannelLogo logo={channel.logo} name={channel.name} />
					<span class="name">{channel.name}</span>
					<span class="muted small">{[...channel.groups.slice(0, 2), ...channel.notes].join(' · ')}</span>
				</a>
				<button class="star" class:on={channel.favorite} aria-pressed={channel.favorite} aria-label="Favorite {channel.name}" onclick={() => favorite(channel.id, !channel.favorite)}>★</button>
			</li>
		{/each}
	</ul>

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
	ul { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 1rem; }
	li { position: relative; min-width: 0; }
	li > a { display: grid; gap: 0.2rem; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 0.6rem; height: 100%; align-content: start; }
	li > a:hover, li > a:focus-visible { border-color: var(--accent); }
	.name { font-weight: 600; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.small { font-size: 0.8rem; min-height: 1.2em; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.star { position: absolute; top: 0.9rem; right: 0.9rem; padding: 0.15rem 0.5rem; background: #000a; }
	.pager { justify-content: center; margin-top: 2rem; }
	@media (max-width: 520px) { ul { grid-template-columns: repeat(2, 1fr); gap: 0.6rem; } }
</style>
