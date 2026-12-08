<script lang="ts">
	import '../app.css';
	import { page } from '$app/state';
	import ScanStatus from '#lib/components/ScanStatus.svelte';

	let { data, children } = $props();
	const bare = $derived(/^\/(watch|login|setup|live\/)/.test(page.url.pathname));
	const current = (href: string) => (page.url.pathname === href || page.url.pathname.startsWith(`${href}/`) ? 'page' : undefined);
</script>

{#if data.user && !bare}
	<header>
		<a class="logo" href="/"><img src="/icon.svg" alt="" width="28" height="28" /><span>Reelhouse</span></a>
		<nav aria-label="Main">
			<a href="/" aria-current={page.url.pathname === '/' ? 'page' : undefined}>Home</a>
			{#each data.libraries as library (library.id)}
				<a href="/library/{library.id}" aria-current={current(`/library/${library.id}`)}>{library.name}</a>
			{/each}
			{#if data.liveTv}<a href="/live" aria-current={current('/live')}>Live TV</a>{/if}
		</nav>
		<form action="/search" role="search">
			<input type="search" name="q" placeholder="Search…" aria-label="Search" value={page.url.searchParams.get('q') ?? ''} />
		</form>
		<div class="user">
			{#if data.user.isAdmin}<a href="/admin" aria-current={current('/admin')}>Admin</a>{/if}
			<a href="/account" aria-current={current('/account')}>{data.user.username}</a>
		</div>
	</header>
	{#if data.user.isAdmin}<ScanStatus />{/if}
{/if}

<main>
	{@render children()}
</main>

<style>
	header {
		position: sticky; top: 0; z-index: 20; display: flex; align-items: center; gap: 1.5rem; padding: 0.7rem var(--gutter);
		background: rgb(11 11 16 / 0.9); backdrop-filter: blur(10px); border-bottom: 1px solid var(--line);
	}
	.logo { display: flex; align-items: center; gap: 0.5rem; font-weight: 800; letter-spacing: 0.02em; }
	nav { display: flex; gap: 1.1rem; overflow-x: auto; flex: 1; white-space: nowrap; }
	nav a, .user a { color: var(--muted); font-weight: 600; padding: 0.2rem 0; border-bottom: 2px solid transparent; }
	a[aria-current='page'] { color: var(--text); border-bottom-color: var(--accent); }
	form input { width: min(220px, 100%); border-radius: 999px; }
	.user { display: flex; gap: 1rem; white-space: nowrap; }
	@media (max-width: 720px) {
		header { flex-wrap: wrap; gap: 0.6rem 1rem; }
		nav { order: 3; flex-basis: 100%; }
		form { flex: 1; min-width: 0; }
		form input { width: 100%; }
		.logo span { display: none; }
	}
</style>
