export type SubtitleProviderId = 'opensubtitles' | 'gestdown';

/** What we know about a video when looking for its subtitles. */
export interface Wanted {
	kind: 'movie' | 'episode';
	title: string; // movie title, or series title
	year: number | null; // of the movie or series
	season: number | null;
	episode: number | null;
	tmdbId: string | null; // of the movie or series
	fileName: string;
	hash: string; // OpenSubtitles content hash
}

export interface Candidate {
	provider: SubtitleProviderId;
	id: string;
	release: string;
	/** Made for exactly this file, so the timing is right. */
	exact: boolean;
	hearingImpaired: boolean;
	downloads: number;
}

export interface SubtitleProvider {
	id: SubtitleProviderId;
	/** `language` is a three-letter code. Results come best first. */
	search(wanted: Wanted, language: string): Promise<Candidate[]>;
	download(id: string): Promise<Buffer>;
}

/** The provider cannot be used for a while (quota, bad key). */
export class ProviderPaused extends Error {
	readonly until: number;
	constructor(message: string, until: number) {
		super(message);
		this.until = until;
	}
}
