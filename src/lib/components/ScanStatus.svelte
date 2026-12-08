<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import { onMount } from 'svelte';

	let status = $state({ running: false, library: '', phase: '', done: 0, total: 0 });

	onMount(() => {
		let timer: ReturnType<typeof setTimeout>;
		let alive = true;
		async function poll() {
			try {
				const response = await fetch('/api/scan');
				if (response.ok) {
					const next = await response.json();
					const changed = status.running && (!next.running || next.done !== status.done);
					status = next;
					// Show titles as they arrive.
					if (changed) await refreshAll();
				}
			} catch {
				// The server may be restarting; try again on the next tick.
			}
			if (alive) timer = setTimeout(poll, status.running ? 2000 : 8000);
		}
		void poll();
		return () => {
			alive = false;
			clearTimeout(timer);
		};
	});
</script>

{#if status.running}
	<div class="scan" role="status">
		Scanning{status.library ? ` “${status.library}”` : ''}: {status.phase}
		{#if status.total}({status.done + 1} of {status.total}){/if}
	</div>
{/if}

<style>
	.scan { position: fixed; right: 1rem; bottom: 1rem; z-index: 30; background: var(--surface-2); border: 1px solid var(--accent); padding: 0.6rem 1rem; border-radius: var(--radius); max-width: calc(100% - 2rem); }
</style>
