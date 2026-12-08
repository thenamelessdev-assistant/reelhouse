// Outbound requests: timeout, polite retry on rate limits, identifying user agent.
const USER_AGENT = 'Reelhouse/1.0 (self-hosted media library)';

export async function fetchSafe(url: string, headers: Record<string, string> = {}): Promise<Response> {
	for (let attempt = 0; ; attempt++) {
		const response = await fetch(url, { headers: { 'user-agent': USER_AGENT, ...headers }, signal: AbortSignal.timeout(20_000) });
		if (response.status !== 429 || attempt >= 3) return response;
		const wait = Number(response.headers.get('retry-after')) || 2 ** (attempt + 1);
		await new Promise((resolve) => setTimeout(resolve, Math.min(wait, 30) * 1000));
	}
}

/** null means "does not exist"; anything else unexpected throws so it is retried on the next scan. */
export async function fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T | null> {
	const response = await fetchSafe(url, headers);
	if (response.status === 404) return null;
	if (!response.ok) throw new Error(`${new URL(url).host} responded ${response.status}`);
	return (await response.json()) as T;
}
