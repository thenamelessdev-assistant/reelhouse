<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
</script>

<svelte:head><title>Subtitles · Admin · Reelhouse</title></svelte:head>

<p class="muted">{data.downloaded} subtitles downloaded.{data.left !== null ? ` OpenSubtitles downloads left today: ${data.left}.` : ''}</p>
{#if data.problem}<p class="error" role="alert">{data.problem}.</p>{/if}

<form method="POST" action="?/save" class="stack" use:enhance={() => ({ update }) => update({ reset: false })}>
	<section class="panel stack">
		<label class="check"><input type="checkbox" name="auto" checked={data.auto} /> Download missing subtitles automatically</label>
		<label>
			Languages
			<small>Two-letter codes separated by commas, for example <code>en, hu</code>.</small>
			<input name="languages" value={data.languages} required />
		</label>
	</section>

	<section class="panel stack">
		<h2>OpenSubtitles</h2>
		<p class="muted">
			Needed for movies. Create a free account on <a href="https://www.opensubtitles.com" rel="noreferrer" target="_blank">opensubtitles.com</a>, then make an API key under
			<em>API consumers</em>. TV episodes also work without it, through <a href="https://gestdown.info" rel="noreferrer" target="_blank">Gestdown</a>.
		</p>
		<label>
			API key
			<small>{data.hasKey ? 'A key is saved. Enter a new one to replace it.' : data.envKey ? 'Using the OPENSUBTITLES_API_KEY environment variable.' : 'Not set.'}</small>
			<input name="key" autocomplete="off" spellcheck="false" />
		</label>
		<label>Username <small>Optional. Signing in raises the daily download limit.</small><input name="username" value={data.username} autocomplete="off" /></label>
		<label>
			Password <small>{data.hasPassword ? 'Saved. Leave empty to keep it.' : 'Stored on your server only.'}</small>
			<input type="password" name="password" autocomplete="new-password" />
		</label>
		{#if data.hasKey || data.username}<label class="check"><input type="checkbox" name="forget" /> Remove the saved key and account</label>{/if}
	</section>

	{#if form?.saved}<p class="success" role="status">{form.saved}</p>{/if}
	{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}
	<div><button class="primary">Save</button></div>
</form>

<style>
	h2, p { margin: 0; }
	section a { color: var(--accent); }
</style>
