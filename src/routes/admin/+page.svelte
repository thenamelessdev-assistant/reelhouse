<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
</script>

<svelte:head><title>Admin · Reelhouse</title></svelte:head>

<div class="stats">
	{#each Object.entries(data.counts) as [label, value] (label)}
		<div class="panel"><strong>{value}</strong><span class="muted">{label}</span></div>
	{/each}
	<div class="panel"><strong>{(data.size / 1024 ** 3).toFixed(1)}</strong><span class="muted">GB of video</span></div>
</div>

<form method="POST" class="row" use:enhance>
	<button class="primary" formaction="?/scan">Scan libraries</button>
	<button formaction="?/refresh">Refresh all metadata</button>
	{#if form?.message}<span class="success" role="status">{form.message}</span>{/if}
</form>

<section class="panel">
	<h2>Streams</h2>
	{#each data.streams as s (s.id)}
		<form method="POST" action="?/stop" class="row spread" use:enhance>
			<span>{s.user} · {s.title} <span class="muted">({s.mode}{s.running ? '' : ', idle'})</span></span>
			<input type="hidden" name="id" value={s.id} />
			<button class="danger">Stop</button>
		</form>
	{/each}
	{#each data.live as s (s.id)}
		<form method="POST" action="?/stop" class="row spread" use:enhance>
			<span>{s.viewers} · {s.name} <span class="muted">(Live TV{s.transcoding ? ', transcode' : ''})</span></span>
			<input type="hidden" name="id" value={s.id} />
			<button class="danger">Stop</button>
		</form>
	{/each}
	{#if !data.streams.length && !data.live.length}
		<p class="muted">No converted streams are active. Direct play does not appear here.</p>
	{/if}
</section>

{#if data.unmatched.length}
	<section class="panel">
		<h2>Without metadata</h2>
		<p class="muted">Open a title and use “Fix metadata”.</p>
		<ul>{#each data.unmatched as item (item.id)}<li><a href="/item/{item.id}">{item.title} {item.year ? `(${item.year})` : ''}</a></li>{/each}</ul>
	</section>
{/if}

{#if data.broken.length}
	<section class="panel">
		<h2>Unreadable files</h2>
		<ul>{#each data.broken as path (path)}<li>{path}</li>{/each}</ul>
	</section>
{/if}

<style>
	.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 1rem; margin-bottom: 1rem; }
	.stats div { display: grid; margin: 0; }
	.stats strong { font-size: 1.8rem; }
	section { margin-top: 1rem; overflow-wrap: anywhere; }
</style>
