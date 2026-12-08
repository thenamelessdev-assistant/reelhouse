export interface LogEntry {
	time: number;
	level: 'info' | 'warn' | 'error';
	message: string;
}

const buffer: LogEntry[] = [];

function write(level: LogEntry['level'], message: string) {
	buffer.push({ time: Date.now(), level, message });
	if (buffer.length > 500) buffer.shift();
	console[level](`${new Date().toISOString()} ${level.toUpperCase()} ${message}`);
}

export const log = {
	info: (m: string) => write('info', m),
	warn: (m: string) => write('warn', m),
	error: (m: string) => write('error', m),
	recent: () => [...buffer].reverse()
};
