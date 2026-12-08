// Outbound requests: timeout, polite retry on rate limits, identifying user agent.
const USER_AGENT = 'Reelhouse/1.0 (self-hosted media library)';

/** fetch() refuses "user:pass@host" addresses, so they become a header. */
export function splitCredentials(address: string): { url: string; headers: Record<string, string> } {
	const url = new URL(address);
	if (!url.username && !url.password) return { url: address, headers: {} };
	const token = Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString('base64');
	url.username = url.password = '';
	return { url: url.href, headers: { authorization: `Basic ${token}` } };
}

export async function fetchSafe(address: string, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<Response> {
	const { url, headers: auth } = splitCredentials(address);
	for (let attempt = 0; ; attempt++) {
		const timeout = AbortSignal.timeout(20_000);
		const response = await fetch(url, { headers: { 'user-agent': USER_AGENT, ...auth, ...headers }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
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
