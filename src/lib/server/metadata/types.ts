export interface Credit {
	name: string;
	role: string; // "actor", "director", "writer", "creator"
	character?: string;
}

export interface Metadata {
	title: string;
	year?: number | null;
	overview?: string | null;
	tagline?: string | null;
	rating?: number | null;
	certification?: string | null;
	runtime?: number | null; // minutes
	premiered?: string | null;
	genres?: string[];
	studios?: string[];
	credits?: Credit[];
	posterUrl?: string | null;
	backdropUrl?: string | null;
}

export interface EpisodeMetadata {
	season: number;
	episode: number;
	title: string;
	overview?: string | null;
	premiered?: string | null;
	rating?: number | null;
	runtime?: number | null;
	thumbUrl?: string | null;
}

export interface SearchResult {
	provider: ProviderId;
	id: string;
	title: string;
	year: number | null;
	overview: string;
	posterUrl: string | null;
}

export type ProviderId = 'tmdb' | 'tvmaze' | 'wikipedia';

export interface Provider {
	id: ProviderId;
	search(kind: 'movie' | 'series', title: string, year: number | null): Promise<SearchResult[]>;
	details(kind: 'movie' | 'series', id: string): Promise<Metadata | null>;
	episodes(seriesId: string, seasons: number[]): Promise<EpisodeMetadata[]>;
	seasonPosters?(seriesId: string): Promise<Map<number, string>>;
}
