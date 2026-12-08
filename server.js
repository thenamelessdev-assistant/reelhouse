// Production entry. adapter-node assumes https unless a proxy header says otherwise,
// which would break every form on a plain-http home network.
import http from 'node:http';

if (!process.env.ORIGIN) process.env.PROTOCOL_HEADER ||= 'x-forwarded-proto';
const proto = process.env.PROTOCOL_HEADER?.toLowerCase();
const { handler } = await import('./build/handler.js');

const server = http.createServer((req, res) => {
	if (proto && !req.headers[proto]) req.headers[proto] = 'http';
	handler(req, res, () => {
		res.statusCode = 404;
		res.end('Not found');
	});
});
// Large files over slow links must not be cut off.
server.requestTimeout = 0;

const port = Number(process.env.PORT || 8097);
server.listen(port, process.env.HOST || '0.0.0.0', () => console.log(`Reelhouse listening on port ${port}`));

for (const signal of ['SIGINT', 'SIGTERM']) {
	process.on(signal, () => {
		process.emit('sveltekit:shutdown', signal);
		server.close();
		setTimeout(() => process.exit(0), 1500).unref();
		server.closeAllConnections();
	});
}
