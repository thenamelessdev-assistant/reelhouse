<script lang="ts">
	let { logo, name }: { logo: string | null; name: string } = $props();
	// Public lists link to many logos that no longer exist.
	let broken = $state<string | null>(null);
</script>

<span class="logo">
	{#if logo && broken !== logo}
		<img src={logo} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={() => (broken = logo)} />
	{:else}
		<span>{name.slice(0, 2).toUpperCase()}</span>
	{/if}
</span>

<style>
	.logo { display: grid; place-items: center; aspect-ratio: 16 / 9; background: var(--surface-2); border-radius: 6px; overflow: hidden; padding: 0.7rem; }
	img { width: 100%; height: 100%; object-fit: contain; min-height: 0; }
	span span { font-size: 1.6rem; font-weight: 800; color: var(--muted); }
</style>
