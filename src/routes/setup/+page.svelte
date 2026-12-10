<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
	let busy = $state(false);
</script>

<svelte:head><title>Setup · Reelhouse</title></svelte:head>

<div class="box">
	<img src="/icon.svg" alt="" width="56" height="56" />
	<h1>Welcome to Reelhouse</h1>
	<p class="muted">Step {data.step} of 2</p>

	{#if data.step === 1}
		<form method="POST" action="?/account" class="stack panel" use:enhance={() => ({ update }) => update({ reset: false })}>
			<h2>Create your admin account</h2>
			<label>Username <input name="username" autocomplete="username" value={form?.username ?? ''} required maxlength="32" /></label>
			<label>Password <input type="password" name="password" autocomplete="new-password" required minlength="8" /> <small>At least 8 characters.</small></label>
			<label>Repeat password <input type="password" name="confirm" autocomplete="new-password" required /></label>
			{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}
			<button class="primary">Continue</button>
		</form>
	{:else}
		<form
			method="POST"
			action="?/library"
			class="stack panel"
			use:enhance={() => {
				busy = true;
				return async ({ update }) => {
					await update({ reset: false });
					busy = false;
				};
			}}
		>
			<h2>Your media</h2>
			<label class="check"><input type="checkbox" name="movies" checked /> Movies</label>
			<label>Movie folder <input name="movies_path" value={data.movies} /></label>
			<label class="check"><input type="checkbox" name="shows" checked /> TV shows</label>
			<label>TV show folder <input name="shows_path" value={data.shows} /></label>
			<h2>Metadata</h2>
			<label class="check"><input type="checkbox" name="online" checked /> Download posters and descriptions</label>
			<label>
				TMDB API key <small>Optional but recommended. Free from themoviedb.org → Settings → API. Without it, series use TVmaze and movies use Wikipedia.</small>
				<input name="tmdb" autocomplete="off" spellcheck="false" />
			</label>
			<h2>Subtitles</h2>
			<label class="check"><input type="checkbox" name="subtitles" checked /> Download subtitles for videos that have none</label>
			<label>Languages <small>Two-letter codes, for example <code>en, hu</code>.</small><input name="subtitle_languages" value="en" /></label>
			<label>
				OpenSubtitles API key <small>Optional, needed for movie subtitles. Free from opensubtitles.com → API consumers. You can add it later with your account under Admin → Subtitles.</small>
				<input name="opensubtitles" autocomplete="off" spellcheck="false" />
			</label>
			<h2>Live TV</h2>
			<label class="check"><input type="checkbox" name="livetv" checked /> Add free public TV channels automatically</label>
			<label>Countries <small>Two-letter codes, for example <code>us, hu</code>. You can use your own IPTV playlist later under Admin → Live TV.</small><input name="countries" value={data.country} /></label>
			{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}
			<button class="primary" disabled={busy}>{busy ? 'Setting up…' : 'Finish setup'}</button>
		</form>
	{/if}
</div>

<style>
	.box { max-width: 520px; margin: 6vh auto; padding: 0 1rem; text-align: center; }
	img { margin: 0 auto 0.6rem; }
	form { text-align: left; }
	h2, p { margin: 0; }
	.box > p { margin-bottom: 1rem; }
</style>
