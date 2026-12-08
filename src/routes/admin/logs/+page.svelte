<script lang="ts">
	import { refreshAll } from '$app/navigation';
	let { data } = $props();
</script>

<svelte:head><title>Logs · Reelhouse</title></svelte:head>

<button onclick={() => refreshAll()}>Refresh</button>
<table class="table">
	<tbody>
		{#each data.entries as e, i (i)}
			<tr class={e.level}>
				<td class="muted">{new Date(e.time).toLocaleString()}</td>
				<td>{e.level}</td>
				<td>{e.message}</td>
			</tr>
		{:else}
			<tr><td class="muted">Nothing logged since the server started.</td></tr>
		{/each}
	</tbody>
</table>

<style>
	.error td { color: var(--danger); }
	.warn td { color: var(--accent); }
	td:first-child { white-space: nowrap; }
</style>
