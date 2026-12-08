<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head><title>{page.status} · Reelhouse</title></svelte:head>

<div class="page narrow">
	<h1>{page.status}</h1>
	<p class="muted">{page.error?.message}</p>
	<a class="button primary" href="/">Back home</a>
</div>
