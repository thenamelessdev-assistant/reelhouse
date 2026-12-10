<script lang="ts">
	import { page } from '$app/state';
	let { children } = $props();
	const tabs = [['/admin', 'Dashboard'], ['/admin/libraries', 'Libraries'], ['/admin/livetv', 'Live TV'], ['/admin/subtitles', 'Subtitles'], ['/admin/users', 'Users'], ['/admin/settings', 'Settings'], ['/admin/logs', 'Logs']];
</script>

<div class="page narrow">
	<h1>Administration</h1>
	<nav class="row" aria-label="Administration">
		{#each tabs as [href, label] (href)}
			<a class="button" class:on={page.url.pathname === href} aria-current={page.url.pathname === href ? 'page' : undefined} {href}>{label}</a>
		{/each}
	</nav>
	{@render children()}
</div>

<style>
	nav { margin-bottom: 1.5rem; }
</style>
