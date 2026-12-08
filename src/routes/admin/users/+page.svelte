<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
</script>

<svelte:head><title>Users · Reelhouse</title></svelte:head>

{#if form?.saved}<p class="success" role="status">{form.saved}</p>{/if}
{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}

{#snippet access(selected: number[] | null, liveTv: boolean)}
	<fieldset class="row">
		<legend>Access</legend>
		<label class="check"><input type="checkbox" name="all" checked={selected === null} /> All libraries</label>
		<span class="muted">or only:</span>
		{#each data.list as library (library.id)}
			<label class="check"><input type="checkbox" name="library" value={library.id} checked={selected?.includes(library.id)} /> {library.name}</label>
		{/each}
	</fieldset>
	<label class="check"><input type="checkbox" name="live_tv" checked={liveTv} /> Can watch Live TV</label>
{/snippet}

{#each data.users as user (user.id)}
	<details class="panel">
		<summary><strong>{user.username}</strong> <span class="muted">{user.isAdmin ? 'Administrator' : 'User'}{user.id === data.me ? ' (you)' : ''}</span></summary>
		<form
			method="POST"
			class="stack"
			use:enhance={({ action, cancel }) => {
				if (action.search === '?/remove' && !confirm(`Delete ${user.username} and their watch history?`)) cancel();
				return ({ update }) => update({ reset: false });
			}}
			action="?/update"
		>
			<input type="hidden" name="id" value={user.id} />
			{#if user.id !== data.me}
				<label class="check"><input type="checkbox" name="admin" checked={user.isAdmin} /> Administrator (sees everything)</label>
				{@render access(user.libraryIds, user.liveTv)}
				<label>New password <input type="password" name="password" autocomplete="new-password" placeholder="Leave empty to keep" /></label>
				<div class="row">
					<button class="primary">Save</button>
					<button class="danger" formaction="?/remove">Delete user</button>
				</div>
			{:else}
				<p class="muted">Change your own password on the Account page.</p>
			{/if}
		</form>
	</details>
{/each}

<form method="POST" action="?/create" class="panel stack" use:enhance>
	<h2>Add a user</h2>
	<label>Username <input name="username" required maxlength="32" autocomplete="off" /></label>
	<label>Password <input type="password" name="password" required minlength="8" autocomplete="new-password" /></label>
	<label class="check"><input type="checkbox" name="admin" /> Administrator</label>
	{@render access(null, true)}
	<div><button class="primary">Create user</button></div>
</form>

<style>
	summary { cursor: pointer; }
	details form { margin-top: 1rem; }
	fieldset { border: 1px solid var(--line); border-radius: var(--radius); }
</style>
