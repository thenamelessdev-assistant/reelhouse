<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
	let busy = $state(false);
</script>

<svelte:head><title>Live TV · Admin · Reelhouse</title></svelte:head>

<p class="muted">
	{data.count} channels loaded{data.checked ? `, last checked ${new Date(data.checked).toLocaleString()}` : ''}. The list refreshes once a day.
</p>
{#if data.problem}<p class="error" role="alert">Last refresh failed: {data.problem}</p>{/if}

<form
	method="POST"
	action="?/save"
	class="stack"
	use:enhance={() => {
		busy = true;
		return async ({ update }) => {
			await update({ reset: false });
			busy = false;
		};
	}}
>
	<section class="panel stack">
		<label class="check"><input type="checkbox" name="enabled" checked={data.enabled} /> Enable Live TV</label>
		<label>
			Channel source
			<select name="source" value={data.source}>
				<option value="iptv-org">iptv-org: free public channels by country</option>
				<option value="url">My own M3U playlist</option>
			</select>
		</label>
		<label>
			Countries (iptv-org)
			<small>Two-letter codes separated by commas, for example <code>us, hu, uk</code>. <code>all</code> loads every country.</small>
			<input name="countries" value={data.countries} />
		</label>
		<label>
			Playlist address (own M3U)
			<small>{data.hasUrl ? 'An address is saved. Enter a new one to replace it.' : 'From your IPTV provider or a local tuner such as HDHomeRun or Tvheadend.'}</small>
			<input name="url" type="url" autocomplete="off" spellcheck="false" />
		</label>
		<label>Channels playing at once <input type="number" name="max_channels" min="1" max="32" value={data.maxChannels} /></label>
	</section>
	{#if form?.saved}<p class="success" role="status">{form.saved}</p>{/if}
	{#if form?.message}<p class="error" role="alert">{form.message}</p>{/if}
	<div><button class="primary" disabled={busy}>{busy ? 'Loading channels…' : 'Save and refresh channels'}</button></div>
</form>

<p class="muted">
	Public channels come from the community-run <a href="https://github.com/iptv-org/iptv" rel="noreferrer">iptv-org</a> list. Many are offline, part-time or limited to their own country. Only use playlists you are allowed to watch.
</p>
