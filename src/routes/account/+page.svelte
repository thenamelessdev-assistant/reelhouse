<script lang="ts">
	import { enhance } from '$app/forms';
	import { LANGUAGES } from '#lib/languages.ts';
	let { data, form } = $props();
</script>

<svelte:head><title>Account · Reelhouse</title></svelte:head>

<div class="page narrow">
	<div class="row spread">
		<h1>{data.prefs.username}</h1>
		<form method="POST" action="/logout"><button>Sign out</button></form>
	</div>
	{#if form?.saved}<p class="success" role="status">{form.saved}</p>{/if}
	{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}

	<form method="POST" action="?/preferences" class="stack panel" use:enhance={() => ({ update }) => update({ reset: false })}>
		<h2>Playback</h2>
		<label>
			Preferred audio language
			<select name="audio" value={data.prefs.audioLanguage}>
				{#each LANGUAGES as [code, name] (code)}<option value={code}>{name}</option>{/each}
			</select>
		</label>
		<label>
			Preferred subtitle language
			<select name="subtitle" value={data.prefs.subtitleLanguage}>
				{#each LANGUAGES as [code, name] (code)}<option value={code}>{code ? name : 'Off (forced only)'}</option>{/each}
			</select>
		</label>
		<label class="check"><input type="checkbox" name="autoplay" checked={data.prefs.autoplay} /> Play the next episode automatically</label>
		<div><button class="primary">Save</button></div>
	</form>

	<form method="POST" action="?/password" class="stack panel" use:enhance>
		<h2>Change password</h2>
		<label>Current password <input type="password" name="current" autocomplete="current-password" required /></label>
		<label>New password <input type="password" name="next" autocomplete="new-password" minlength="8" required /></label>
		<div><button>Change password</button></div>
	</form>
</div>
