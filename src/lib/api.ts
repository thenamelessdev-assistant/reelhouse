export async function post(url: string, body: unknown) {
	const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
	if (!response.ok) {
		const data = await response.json().catch(() => null);
		throw new Error(data?.message ?? `Request failed (${response.status})`);
	}
	return response.status === 204 ? null : response.json();
}

export function formatRuntime(minutes: number | null | undefined) {
	if (!minutes) return '';
	return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
