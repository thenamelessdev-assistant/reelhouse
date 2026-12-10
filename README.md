# Reelhouse

A self-hosted movie, series and live TV library in the spirit of Jellyfin, built with SvelteKit. Start it, run the setup wizard, drop videos in a folder.

## Quick start

You need Docker with Compose.

```bash
mkdir reelhouse && cd reelhouse
curl -O https://raw.githubusercontent.com/thenamelessdev-assistant/reelhouse/main/docker-compose.yml
docker compose up -d
```

Or build from source: clone the repo and run `docker compose up -d --build`.

Open `http://<your-server>:8097`, create the admin account, and keep the default folders. Then put files in:

```
media/
├── movies/
│   ├── Heat (1995)/Heat (1995).mkv
│   └── The.Matrix.1999.1080p.mkv
└── shows/
    └── Severance/
        └── Season 1/
            └── Severance S01E01.mkv
```

New files appear on their own, usually within a minute.

**Already have a library?** Copy `.env.example` to `.env` and set `MEDIA_PATH` to your folder, and `PUID`/`PGID` to the user that can read it (`id` shows yours). If your folders are not called `movies` and `shows`, change the paths in the setup wizard (they appear under `/media/...`).

## Better metadata (recommended)

Reelhouse works without any key: series come from [TVmaze](https://www.tvmaze.com), movies get a poster and summary from Wikipedia. A free [TMDB API key](https://www.themoviedb.org/settings/api) adds genres, cast, backdrops and ratings for movies. Paste it into the setup wizard or later under **Admin → Settings**; existing titles are refreshed.

## Automatic subtitles

When a video has no subtitle in your language (embedded, next to the file, or already fetched), Reelhouse downloads one in the background. Choose languages in the setup wizard or under **Admin → Subtitles**.

- **Series** work without any account, through [Gestdown](https://gestdown.info).
- **Movies** need a free [OpenSubtitles](https://www.opensubtitles.com) API key (create one under *API consumers*). Add your username and password as well to raise the daily download limit; without them it is only a handful per day. A large library is filled in over several days, newest titles first.
- A subtitle made for your exact file is preferred. Otherwise the closest release is picked, so timing can occasionally be off: open the title, expand **Subtitles**, remove it and choose another.
- Downloads are stored in `./config/subtitles`. Your media folder is never written to.
- Titles, episode numbers and a fingerprint of the file are sent to these services. Untick the option to send nothing.

On an existing install this turns on by itself if online metadata is on, using your metadata language.

## Live TV

Tick **Add free public TV channels** in the setup wizard and enter your country codes (for example `us, hu`). If you are updating an existing server, Live TV turns on by itself with channels for your metadata language's country; change that under **Admin → Live TV**.

- Channels come from the community-run [iptv-org](https://github.com/iptv-org/iptv) list and refresh daily. Many are offline, part-time or only work inside their own country. Expect a sizeable share not to play.
- To use your own provider or a tuner (HDHomeRun, Tvheadend), choose **My own M3U playlist**. Only HTTP and HTTPS streams are supported.
- The server restreams each channel through ffmpeg, so any browser can play it and stream addresses stay private. A channel takes a few seconds to start. H.264 channels are only repackaged; others are transcoded and count toward the transcode limit.
- Viewers of the same channel share one connection to the source. One account can watch on up to three devices.
- Entries from the public list that point at an address on your own network are refused.
- Accounts limited to certain libraries need **Can watch Live TV** ticked under Admin → Users if they were created before Live TV existed.

There is no programme guide or recording. Only use playlists you are allowed to watch.

## What it does

- **Libraries:** movies and series, automatic scanning, folder watching, multiple versions of one movie, multi-episode files, specials
- **Metadata:** TMDB, TVmaze, Wikipedia, Kodi/Jellyfin `.nfo` files, local `poster.jpg`/`fanart.jpg`, manual "Fix metadata" when a match is wrong
- **Playback:** direct play when the browser can; otherwise remux or transcode on the fly with full seeking; quality and audio track selection; HDR to SDR tone mapping
- **Subtitles:** automatic downloading; embedded and external (`.srt`, `.ass`, `.vtt`), legacy encodings converted, picture subtitles (PGS/VobSub) burned in
- **Watching:** resume, continue watching, next up, autoplay next episode, watched marks, favorites, keyboard shortcuts
- **Users:** admin and regular accounts, per-user library access, language preferences
- **Admin:** active streams, Live TV sources, logs, unmatched and unreadable files

## File naming

| Type | Recognised |
| --- | --- |
| Movie | `Title (Year).ext`, `Title.Year.1080p.ext`, or a `Title (Year)/` folder |
| Episode | `S01E02`, `1x02`, `S01E01E02`, or `02 - Title` inside `Season 1/`; season packs like `Show.S01.1080p/` work too |
| Subtitles | `<video name>.srt`, `<video name>.en.srt`, `<video name>.hun.forced.srt`, or in a `Subs/` folder |

Folders named `Extras`, `Featurettes`, `Trailers`, `Samples` and files ending in `-trailer` or `-sample` are skipped.

## Player shortcuts

Live TV: `N`/`PageUp` next channel · `P`/`PageDown` previous · `Esc` back

Movies and series: `Space`/`K` play or pause · `←`/`→` or `J`/`L` 10 seconds · `↑`/`↓` volume · `F` fullscreen · `M` mute · `C` subtitles · `N` next episode · `Esc` back

## Hardware transcoding

Software transcoding is the default. A modern 4-core CPU handles about one or two 1080p streams.

- **Intel / AMD (VAAPI):** uncomment the `devices:` lines in `docker-compose.yml`, run `docker compose up -d`, then choose VAAPI under Admin → Settings.
- **NVIDIA (NVENC):** install the NVIDIA Container Toolkit, add `gpus: all` and `NVIDIA_DRIVER_CAPABILITIES: all` to the service, then choose NVENC. The image's Debian ffmpeg must support your driver.

If a hardware encoder fails, the stream falls back to software and says so in the logs. **Neither path has been tested on real hardware yet.**

## Remote access

Put it behind a reverse proxy with HTTPS (Caddy, Nginx Proxy Manager, Traefik) or use a VPN such as Tailscale. Do not expose the plain HTTP port to the internet.

The proxy must pass `Host` and `X-Forwarded-Proto` (most do by default). To make login throttling see real client addresses, add `ADDRESS_HEADER: x-forwarded-for` and `XFF_DEPTH: 1` to the environment. Only do that behind a proxy.

Finish the setup wizard right after the first start: until an admin exists, whoever opens the page first can create it.

## Maintenance

| Task | Command |
| --- | --- |
| Update | `docker compose pull && docker compose up -d` |
| Logs | `docker compose logs -f` (also under Admin → Logs) |
| Forgotten password | `docker compose exec reelhouse node reset-password.js <username>` |
| Back up | `docker compose stop`, copy `./config`, `docker compose start` |

`./config` holds the database and artwork. The cache volume is disposable. Your media is never modified or deleted. If a drive is unmounted and a library looks empty, Reelhouse keeps its entries and watch history. Watch history also comes back if a removed file reappears.

## Development

Node 24 or newer and ffmpeg.

```bash
npm install
npm run dev          # http://localhost:5173, data in ./dev-data
npm run check        # types
npm test             # unit tests
npm run build && npm run test:e2e
tests/docker-smoke.sh   # needs Docker; run in a clean checkout, it writes to ./media and ./config
```

| Path | Contents |
| --- | --- |
| `src/lib/server/scanner.ts`, `parse.ts` | Finding files and reading their names |
| `src/lib/server/metadata/` | Providers and matching |
| `src/lib/server/stream/` | Playback decision, ffmpeg, HLS sessions, subtitles |
| `src/lib/server/subtitles/` | Subtitle providers and the background fetcher |
| `src/lib/server/livetv/` | Channel lists and live restreaming |
| `src/lib/server/library.ts` | Queries, access control, watch state |
| `src/routes/` | Pages and API |

Stack: SvelteKit 3, Svelte 5, Node's built-in SQLite, hls.js, ffmpeg. No runtime npm dependencies on the server.

## Not included

No mobile or TV apps, Chromecast/DLNA, TV programme guide or recording, music or photos, trickplay thumbnails or intro skipping.

## Credits

This product uses the TMDB API but is not endorsed or certified by TMDB. TVmaze and Wikipedia content is CC BY-SA. Public channel lists are from iptv-org. MIT licensed.
