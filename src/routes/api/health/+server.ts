import { get } from '#lib/server/db.ts';

export const GET = () => {
	get('SELECT 1');
	return Response.json({ status: 'ok' });
};
