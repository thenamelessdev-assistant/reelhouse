<script lang="ts">
	import LivePlayer from '#lib/components/LivePlayer.svelte';
	let { data } = $props();
</script>

{#key data.channel.id}
	<LivePlayer channel={data.channel} previous={data.previous} next={data.next} />
{/key}
