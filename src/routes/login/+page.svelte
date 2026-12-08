<script lang="ts">
	import { enhance } from '$app/forms';
	let { form } = $props();
</script>

<svelte:head><title>Sign in · Reelhouse</title></svelte:head>

<div class="box">
	<img src="/icon.svg" alt="" width="64" height="64" />
	<h1>Reelhouse</h1>
	<form method="POST" class="stack panel" use:enhance>
		<label>Username <input name="username" autocomplete="username" value={form?.username ?? ''} required /></label>
		<label>Password <input name="password" type="password" autocomplete="current-password" required /></label>
		{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}
		<button class="primary">Sign in</button>
	</form>
</div>

<style>
	.box { max-width: 360px; margin: 12vh auto; padding: 0 1rem; text-align: center; }
	img { margin: 0 auto 0.6rem; }
	form { text-align: left; }
	p { margin: 0; }
</style>
