// "secure" only on https: most home servers are reached over plain http, where a secure cookie would never be stored.
export const sessionCookie = (url: URL, days: number) => ({
	path: '/',
	httpOnly: true,
	sameSite: 'lax' as const,
	secure: url.protocol === 'https:',
	maxAge: days * 86_400
});
