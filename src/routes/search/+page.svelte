<script lang="ts">
	import MediaCard from '#lib/components/MediaCard.svelte';
	let { data } = $props();
</script>

<svelte:head><title>Search · Reelhouse</title></svelte:head>

<div class="page">
	<h1>{data.query ? `Results for “${data.query}”` : 'Search'}</h1>
	{#if data.results.length}
		<div class="grid">
			{#each data.results as item (item.id)}<MediaCard {item} />{/each}
		</div>
	{:else}
		<p class="muted">{data.query ? 'No matches.' : 'Search by title or actor.'}</p>
	{/if}
</div>
