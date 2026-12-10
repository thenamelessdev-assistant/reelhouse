import { redirect } from '@sveltejs/kit';
import type { Handle, HandleServerError, ServerInit } from '@sveltejs/kit/hooks';
import { SESSION_COOKIE, sessionUser, userCount } from '#lib/server/auth.ts';
import { db } from '#lib/server/db.ts';
import { canWatchLive, startLiveRefresh } from '#lib/server/livetv/channels.ts';
import { startLiveStreaming } from '#lib/server/livetv/stream.ts';
import { startSubtitleFetching } from '#lib/server/subtitles/fetch.ts';
import { log } from '#lib/server/log.ts';
import { startBackground } from '#lib/server/scanner.ts';
import { startStreaming } from '#lib/server/stream/hls.ts';

export const init: ServerInit = () => {
	db();
	startStreaming();
	startBackground();
	startLiveStreaming();
	startLiveRefresh();
	startSubtitleFetching();
};

// Everything not listed here needs a signed-in user.
const PUBLIC = new Set(['/login', '/setup', '/api/health']);

export const handle: Handle = async ({ event, resolve }) => {
	const token = event.cookies.get(SESSION_COOKIE);
	event.locals.user = token ? sessionUser(token) : null;
	const { pathname } = event.url;

	if (!event.locals.user && !PUBLIC.has(pathname)) {
		if (pathname.startsWith('/api/') || pathname.startsWith('/images/')) return new Response('Unauthorized', { status: 401 });
		redirect(303, userCount() === 0 ? '/setup' : '/login');
	}
	// Match the resolved route: the raw path may be percent-encoded (/%61dmin).
	if (/^\/admin(\/|$)/.test(event.route.id ?? '') && !event.locals.user?.isAdmin) {
		return new Response('Forbidden', { status: 403 });
	}

	// One check for every Live TV page and endpoint, so a new one cannot forget it.
	if (/^\/(api\/)?live(\/|$)/.test(event.route.id ?? '') && !canWatchLive(event.locals.user)) {
		return new Response('Not found', { status: 404 });
	}

	const response = await resolve(event);
	response.headers.set('x-content-type-options', 'nosniff');
	response.headers.set('x-frame-options', 'DENY');
	response.headers.set('referrer-policy', 'same-origin');
	return response;
};

// Errors thrown with error() already carry a safe message; only unexpected ones are logged and masked.
export const handleError: HandleServerError = ({ error, kind }) => {
	if (kind !== 'unknown') return;
	log.error(`Request failed: ${(error as Error)?.stack ?? String(error)}`);
	return { message: 'Something went wrong. The server log has the details.' };
};
