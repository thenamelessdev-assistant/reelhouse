<script lang="ts">
	import Shelf from '#lib/components/Shelf.svelte';
	let { data } = $props();
	const empty = $derived(data.shelves.every((s) => !s.items.length));
</script>

<svelte:head><title>Reelhouse</title></svelte:head>

{#if data.hero}
	<a class="hero" href="/item/{data.hero.id}" style:background-image="url({data.hero.backdrop})">
		<div>
			<h1>{data.hero.title}</h1>
			<p class="muted">{data.hero.year ?? ''}</p>
			{#if data.hero.overview}<p class="overview">{data.hero.overview}</p>{/if}
		</div>
	</a>
{/if}

<div class="page">
	<Shelf title="Continue watching" items={data.resume} wide />
	<Shelf title="Next up" items={data.next} wide />
	{#each data.shelves as shelf (shelf.id)}
		<Shelf title="Latest in {shelf.name}" items={shelf.items} href="/library/{shelf.id}" />
	{/each}
	<Shelf title="Favorites" items={data.favorites} />

	{#if empty}
		<div class="panel narrow">
			<h2>Nothing here yet</h2>
			{#if data.user?.isAdmin}
				<p>Put video files in your library folders. New files are picked up automatically, or you can start a scan from <a class="link" href="/admin">Admin</a>.</p>
				<p class="muted">Movies: <code>Movies/Heat (1995)/Heat (1995).mkv</code><br />Series: <code>Shows/Severance/Season 1/Severance S01E01.mkv</code></p>
			{:else}
				<p class="muted">Ask your server's administrator to add some movies.</p>
			{/if}
		</div>
	{/if}
</div>

<style>
	.hero { display: flex; align-items: flex-end; min-height: min(52vh, 480px); background-size: cover; background-position: center 20%; }
	.hero div { width: 100%; padding: 5rem var(--gutter) 1rem; background: linear-gradient(transparent, var(--bg) 95%); }
	.hero p { margin: 0 0 0.5rem; }
	.overview { max-width: 640px; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
	.link { color: var(--accent); }
</style>
