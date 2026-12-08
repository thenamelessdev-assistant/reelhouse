<script lang="ts">
	import Player from '#lib/components/Player.svelte';
	let { data } = $props();
</script>

<!-- A new player per title keeps episode changes from leaking state. -->
{#key data.id}
	<Player itemId={data.id} fromStart={data.fromStart} />
{/key}
