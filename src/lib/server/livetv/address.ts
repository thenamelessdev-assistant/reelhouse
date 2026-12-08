// Keeps entries from public lists away from the server's own network.
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const local = new BlockList();
for (const [network, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]] as const) {
	local.addSubnet(network, bits, 'ipv4');
}
for (const [network, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) local.addSubnet(network, bits, 'ipv6');

export const isLocalAddress = (address: string) => {
	const family = isIP(address);
	return family !== 0 && local.check(address, family === 4 ? 'ipv4' : 'ipv6');
};

// shortcut: checks the listed host only, not redirects or segment hosts inside a playlist; use an egress proxy if that matters.
export async function isPublicUrl(url: string): Promise<boolean> {
	try {
		const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
		const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
		return addresses.length > 0 && addresses.every((a) => !isLocalAddress(a.address));
	} catch {
		return false;
	}
}
