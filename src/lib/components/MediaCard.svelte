<script lang="ts">
	import type { Card } from '#lib/types.ts';
	let { item, wide = false }: { item: Card; wide?: boolean } = $props();
</script>

<a class="card" class:wide href="/item/{item.id}">
	<div class="art">
		{#if item.image}
			<img src={item.image} alt="" loading="lazy" />
		{:else}
			<span class="placeholder">{item.title}</span>
		{/if}
		{#if item.unwatched > 0}
			<span class="badge" aria-label="{item.unwatched} unwatched">{item.unwatched}</span>
		{:else if item.watched}
			<span class="badge done" aria-label="Watched">✓</span>
		{/if}
		{#if item.progress > 0}
			<span class="progress"><span style:width="{item.progress * 100}%"></span></span>
		{/if}
	</div>
	<div class="title">{item.title}</div>
	<div class="sub">{item.subtitle}</div>
</a>

<style>
	.card { display: block; min-width: 0; }
	.art {
		position: relative; aspect-ratio: 2 / 3; border-radius: var(--radius); overflow: hidden;
		background: linear-gradient(160deg, var(--surface-2), var(--surface)); border: 1px solid var(--line);
		transition: transform 0.15s, border-color 0.15s;
	}
	.wide .art { aspect-ratio: 16 / 9; }
	.card:hover .art, .card:focus-visible .art { transform: translateY(-3px); border-color: var(--accent); }
	img { width: 100%; height: 100%; object-fit: cover; }
	.placeholder { position: absolute; inset: 0; display: grid; place-items: center; padding: 0.8rem; text-align: center; color: var(--muted); font-weight: 600; }
	.badge {
		position: absolute; top: 6px; right: 6px; min-width: 1.5rem; height: 1.5rem; padding: 0 0.4rem; border-radius: 999px;
		display: grid; place-items: center; font-size: 0.75rem; font-weight: 700; background: var(--accent); color: var(--accent-ink);
	}
	.done { background: var(--ok); }
	.progress { position: absolute; left: 0; right: 0; bottom: 0; height: 4px; background: #0008; }
	.progress span { display: block; height: 100%; background: var(--accent); }
	.title, .sub { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.title { margin-top: 0.4rem; font-weight: 600; }
	.sub { color: var(--muted); font-size: 0.85rem; min-height: 1.3em; }
	@media (prefers-reduced-motion: reduce) { .art { transition: none; } }
</style>
