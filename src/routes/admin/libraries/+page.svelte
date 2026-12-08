<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
</script>

<svelte:head><title>Libraries · Reelhouse</title></svelte:head>

{#if form?.saved}<p class="success" role="status">{form.saved}</p>{/if}
{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}

{#each data.list as library (library.id)}
	<form
		method="POST"
		class="panel row spread"
		use:enhance={({ action, cancel }) => {
			if (action.search === '?/remove' && !confirm(`Remove "${library.name}"? Watch history for it is deleted. Your files stay.`)) cancel();
		}}
	>
		<div>
			<strong>{library.name}</strong> <span class="muted">{library.kind === 'movies' ? 'Movies' : 'TV shows'} · {library.titles} titles</span>
			<div class="muted">{library.path}</div>
		</div>
		<input type="hidden" name="id" value={library.id} />
		<div class="row">
			<button formaction="?/scan">Scan</button>
			<button class="danger" formaction="?/remove">Remove</button>
		</div>
	</form>
{/each}

<form method="POST" action="?/add" class="panel stack" use:enhance>
	<h2>Add a library</h2>
	<label>Name <input name="name" required maxlength="60" /></label>
	<label>Type <select name="kind"><option value="movies">Movies</option><option value="shows">TV shows</option></select></label>
	<label>
		Folder <input name="path" list="folders" required placeholder="/media/anime" />
		<small>A path as the server sees it. With Docker, folders under ./media appear under /media.</small>
	</label>
	<datalist id="folders">{#each data.folders as folder (folder)}<option value={folder}></option>{/each}</datalist>
	<div><button class="primary">Add library</button></div>
</form>
