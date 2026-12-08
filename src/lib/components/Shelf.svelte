<script lang="ts">
	import type { Card } from '#lib/types.ts';
	import MediaCard from './MediaCard.svelte';
	let { title, items, wide = false, href = '' }: { title: string; items: Card[]; wide?: boolean; href?: string } = $props();
</script>

{#if items.length}
	<section>
		<div class="row spread">
			<h2>{title}</h2>
			{#if href}<a class="muted" {href}>See all →</a>{/if}
		</div>
		<div class="scroller" class:wide>
			{#each items as item (item.id)}
				<MediaCard {item} {wide} />
			{/each}
		</div>
	</section>
{/if}

<style>
	section { margin-bottom: 2rem; }
	.scroller { display: grid; grid-auto-flow: column; grid-auto-columns: 155px; gap: 1rem; overflow-x: auto; padding: 4px 2px 10px; scroll-snap-type: x proximity; }
	.scroller.wide { grid-auto-columns: 270px; }
	.scroller > :global(*) { scroll-snap-align: start; }
	@media (max-width: 520px) { .scroller { grid-auto-columns: 112px; } .scroller.wide { grid-auto-columns: 210px; } }
</style>
