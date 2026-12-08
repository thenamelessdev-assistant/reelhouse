export interface Card {
	id: number;
	kind: 'movie' | 'series' | 'season' | 'episode';
	title: string;
	subtitle: string;
	image: string | null;
	backdrop: string | null;
	watched: boolean;
	progress: number; // 0..1
	unwatched: number;
}
