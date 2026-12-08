<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
</script>

<svelte:head><title>Settings · Reelhouse</title></svelte:head>

<form method="POST" class="stack" use:enhance={() => ({ update }) => update({ reset: false })}>
	<section class="panel stack">
		<h2>Metadata</h2>
		<label class="check"><input type="checkbox" name="online" checked={data.online} /> Download posters and descriptions</label>
		<label>
			TMDB API key
			<small>{data.hasKey ? 'A key is saved. Enter a new one to replace it.' : data.envKey ? 'Using the TMDB_API_KEY environment variable.' : 'Not set. Free from themoviedb.org → Settings → API.'}</small>
			<input name="tmdb" autocomplete="off" spellcheck="false" />
		</label>
		{#if data.hasKey}<label class="check"><input type="checkbox" name="remove_key" /> Remove the saved key</label>{/if}
		<label>Metadata language (TMDB only) <input name="language" value={data.language} size="6" /></label>
	</section>

	<section class="panel stack">
		<h2>Playback</h2>
		<label>
			Hardware transcoding
			<small>Needs the device passed into the container (see the README). Falls back to software if it fails.</small>
			<select name="hwaccel" value={data.hwaccel}>
				<option value="none">Off (software)</option>
				<option value="vaapi">VAAPI (Intel / AMD)</option>
				<option value="nvenc">NVENC (NVIDIA)</option>
			</select>
		</label>
		<label>Simultaneous converted streams <input type="number" name="max_transcodes" min="1" max="16" value={data.maxTranscodes} /></label>
	</section>

	<section class="panel stack">
		<h2>Scanning</h2>
		<label>Rescan every (hours) <small>New files are also detected immediately on local disks. 0 turns the timer off.</small><input type="number" name="scan_hours" min="0" max="168" value={data.scanHours} /></label>
	</section>

	{#if form?.saved}<p class="success" role="status">{form.saved}</p>{/if}
	{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}
	<div><button class="primary">Save settings</button></div>
</form>

<section class="panel about">
	<h2>Credits</h2>
	<p class="muted">This product uses the TMDB API but is not endorsed or certified by TMDB. Series data may come from TVmaze and movie summaries from Wikipedia, both CC BY-SA.</p>
</section>

<style>
	h2, p { margin: 0; }
	.about { margin-top: 1.5rem; }
</style>
