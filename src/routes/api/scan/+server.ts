import { error } from '@sveltejs/kit';
import { scan, status } from '#lib/server/scanner.ts';

export const GET = () => Response.json(status);

export const POST = ({ locals }) => {
	if (!locals.user!.isAdmin) error(403, 'Forbidden');
	void scan();
	return Response.json(status);
};
