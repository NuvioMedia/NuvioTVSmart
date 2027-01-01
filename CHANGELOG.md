## 2.0.0

Nuvio TV Smart 2.0.0 brings the latest Android TV features to Samsung, LG, VIDAA and Fire TV (Vega OS), steadier live TV, faster resume and a lighter Home and source list.

### Added

- VIDAA: update Nuvio directly from the TV (#2858, #2871) (@boulete31)
- Sidebar blur is now a choice between None, Dark glass and Light glass (#2982) (@WhiteGiso)
- A trailer playing in Home keeps playing while it grows into the Details page (#2982) (@WhiteGiso)
- The layout step of the first setup shows previews and descriptions (#2982) (@WhiteGiso)
- Details show the TMDB age rating and status (#2859) (@WhiteGiso)
- Details show the TMDB creators, directors or writers in the credit line and at the start of the cast row, and the TMDB cast when its credits are on (#2935, #2944, #2946, #2948) (@WhiteGiso, @a-glapinski)

### Live TV

- Channels answered by two servers stay with one of them, so scenes no longer repeat or jump (#2702) (@WhiteGiso)
- Segments sent again with new numbers are recognised, which kept sound and picture apart (#2702) (@WhiteGiso)
- A channel that stays stopped with video ready starts again (#2702) (@WhiteGiso)
- Small holes in a channel no longer send the picture back about 4 seconds (#2702) (@WhiteGiso)
- MP2 and MP3 audio stays in sync in HLS streams (#2702) (@WhiteGiso)
- Channels start at the same distance from the live edge as on Android TV (#2702) (@WhiteGiso)

### Playback

- LG: titles with converted DTS or TrueHD audio open at the resume position (#2713) (@JordiSRodriguez, @WhiteGiso)
- LG: the RAM buffer stays on when a link is slow to answer (#2291) (@WhiteGiso)
- Samsung: resume and slow seeks are no longer given up or repeated while the TV is still working (#2877, #2940) (@WhiteGiso)
- Samsung: the preferred audio track is kept during a long first buffering (#2861) (@WhiteGiso)
- Samsung: older TVs wait for the local MKV service before using the original stream (#2878) (@WhiteGiso)
- Samsung: local services start by the ID of the installed package (#2875) (@a-glapinski)
- VIDAA: playback starts on an audio track the TV can play, and DTS stays selectable (#2930) (@WhiteGiso)
- Going back from a playback error keeps the episode, language and audio track (#2982) (@WhiteGiso)
- Skip times are looked up again after a failed request (#2982) (@WhiteGiso)
- The bundled media server on Samsung, LG and VIDAA is updated to 4.25.3 (#2962) (@WhiteGiso)
- Less work when a stream starts and its embedded tracks cannot be read (#2920) (@swenxyzz)

### Subtitles

- "Sync subtitles to audio" works on every video, not only the first one after launch (#2937) (@WhiteGiso)
- Sync is more precise on sparse subtitles, and text follows the picture above Full HD (#2982) (@WhiteGiso)
- Samsung and LG: external subtitles that are not UTF-8 are converted again (#2959) (@WhiteGiso)

### Home

- Less work while Home starts (#2696) (@WhiteGiso)
- Holding Left or Right loads the artwork of the moving row (#2923) (@WhiteGiso)
- Holding Up or Down keeps scrolling, also in Discover (#2994) (@swenxyzz, @WhiteGiso)
- Lighter scrolling and key presses in Modern Home (#2889, #2893, #2898, #2961, #2971, #2996) (@swenxyzz, @a-glapinski, @WhiteGiso)
- Cinematic and Dominant Color backgrounds are computed away from the interface (#2918, #2921) (@swenxyzz)
- The focused card stays visible after a quick change of direction (#2892) (@swenxyzz)
- Rows keep loading titles after a Home refresh (#2863) (@WhiteGiso)
- A key that cannot move the focus no longer closes the poster preview (#2862) (@WhiteGiso)
- The hero backdrop, colours and logo change together (#2982) (@WhiteGiso)

### Sources and Details

- The source list updates its add-on chips without redrawing the screen (#2953) (@a-glapinski)
- Samsung: source badges are lighter to load and draw (#2931, #2938, #2955) (@a-glapinski, @WhiteGiso)
- The source screen uses the Android TV background gradient (#2957) (@a-glapinski, @WhiteGiso)
- Episode cards keep their spacing in long seasons and on older TVs (#2951, #2972) (@a-glapinski, @WhiteGiso)
- Stored MDBList ratings show first, and long series need less work (#2982) (@WhiteGiso)
- Cast lists stop at 100 people, as on Android TV (#2977) (@swenxyzz)

### Settings, collections and accounts

- Settings dialogs stay in place after a change, and focused choices keep their size (#2911, #2913, #2928) (@a-glapinski, @WhiteGiso)
- Classic sidebar labels line up as on Android TV (#2909) (@a-glapinski, @WhiteGiso)
- Collections no longer ask for a "None" genre or retry a failed page over and over (#2903, #2978) (@a-glapinski, @swenxyzz)
- Changing the Trakt, Simkl or MDBList source loads it at once, and syncing keeps the progress details (#2982) (@WhiteGiso)
- Plex titles are also found by their original name and by ID (#2693) (@WhiteGiso)
- Removing a recent search keeps the focus in the history (#2982) (@WhiteGiso)
- A plugin refresh stops when its profile is deleted (#2982) (@WhiteGiso)

### Updates and diagnostics

- Samsung: updates from the TV also replace the local services on Tizen 4 (#2855) (@WhiteGiso)
- Samsung: update notices wait until the app is on screen (#2856) (@WhiteGiso)
- Console debug opens at once and keeps the previous session log readable (#2754, #2905) (@WhiteGiso, @a-glapinski)
- VIDAA: the TV address is shown next to the log sharing code (#2754) (@WhiteGiso)
- Lighter Samsung startup: dash.js loads only when a video needs it (#2933) (@a-glapinski)

### How to update

- **Fire TV (Vega OS):** this version must be installed with [Nuvio TV Installer](https://github.com/NuvioMedia/NuvioTVSmart-Installer/releases/latest); it cannot be applied from inside the app.
- **VIDAA:** use the Installer this time. Updating from the TV is available from this version on.
- **Samsung Tizen 4:** use the Installer once, so the local services are updated too.
- **Other Samsung TVs and LG webOS 4 or later:** update from the app or with the Installer. webOS 3 uses Homebrew Channel or the Installer.

Versions from 1.4.0 to 1.10.1 are described in the [GitHub releases](https://github.com/NuvioMedia/NuvioTVSmart/releases).

## 1.3.11

### Improvements & Fixes

- Home navigation on entry-level 2022 webOS TVs is now smooth: Modern Home tracks no longer become compositor layers on Chromium 87 (about 1,460 layers before), and 1 GB TVs use the constrained effect set (#1313)
- Home hero age rating and status now share one Android-style badge with an internal divider, instead of two separate pills joined by a dot
- The in-player audio menu now shows every track on Android's three lines: title, language, and codec | channels | sample rate
- Returning to Home no longer leaves rescaled posters blank: the retained Home keeps its artwork and pool alive until the DOM is actually discarded, matching Android TV's back stack (#1309)
- Embedded SubRip subtitles on Samsung TVs keep working when the optional packaged extractor is unavailable, with bounded TX3G retries and a clean reset when the AVPlay track changes (#1306)
- Blur Unwatched Episodes now applies to the detail rail on Samsung TVs again, matching Android TV and webOS (#1304)
- Home starts painting sooner: an IndexedDB catalog snapshot is used before addons answer, the startup update check waits for the first Home paint, and poster artwork is decoded lazily at the drawn size
- Modern TVs wait for the camera to settle before hydrating poster artwork or preloading the next hero, and only the moving track or viewport gets a temporary compositor hint
- Home trailers pause when a D-pad key actually moves focus and their hidden layers leave the compositor during navigation; the same YouTube iframe is reused instead of rebuilt on return
- Home artwork and trailer cleanup are tiered by device class, so modern TVs keep a wider artwork window while constrained and legacy sets keep the aggressive release
- The Home loader keeps animating while the first rows are built on modern TVs, using a pre-rendered strip; it stays visually identical to Android TV
- Reordering or hiding a Home row no longer discards the cached catalog snapshot, so the next start still paints from cache
- Added the native legacy caches and RAM safeguards: TMDB negative caching with a hashed URL on disk, escalating retry windows, an 8 MiB artwork body cap, a 1280px source clamp and one artwork worker on 1 GB TVs
- Supporter tier labels are now the canonical English brand names in every language, and the tier next to the profile logo uses Android's spacing
- Added an opt-in frame and layer sampler for TV diagnostics

## 1.3.10

### Improvements & Fixes

- Long Home hero descriptions can now auto-scroll instead of being cut off: 3-second delay, Android's speed, end pause, return and edge fades, with the setting synced per profile and available on Modern, Classic and Grid
- Added Copy Settings to profiles, both while creating one and from the profile options: TV settings and, optionally, missing API keys are copied without touching existing credentials, OAuth, history or library
- Classic and Grid hero descriptions now use Android's four-line box, matching Modern
- Stream badges in the player now follow Android TV exactly: "Show in player" stays disabled until a badge pack is imported, and the player pack row only appears when it is active, labelled "Same as stream badges" by default
- P2P settings now include Android's Torrent profile preset and torrent cache controls: size (off, 2, 5 or 10 GB), live cache usage and one-tap clearing of inactive torrent data
- Advanced now includes Android's network diagnostics: latency and fast.com download speed test, plus a throughput test against the host of the last played stream
- Cached torrent data is kept only for inactive streams when cleared, so playback already running is not interrupted
- webOS torrent playback no longer fails on the first attempt while the companion service and its local runtime are still starting; playback now waits for them like Android TV (#1302) (@WhiteGiso)

## 1.3.9

### Improvements & Fixes

- Fixed Nuvio TV not starting on older Samsung TVs (Tizen 5.0 / Chromium 63) after 1.3.8 (@WhiteGiso)
- Streams that need add-on headers (such as AnimeWorld) now play on Samsung TVs: the local proxy sends the response headers AVPlay expects, so MP4 files with the index at the end no longer stall at startup (@WhiteGiso)
- When AVPlay cannot start a source directly, for example through an add-on proxy that sends lowercase range headers, Samsung TVs now retry it once through the local proxy instead of waiting a minute and failing, so these streams play like on Android TV (@WhiteGiso)
- The local playback proxy is now only a fallback on Tizen and webOS: sources that play without the add-on headers open directly from the CDN (@WhiteGiso)

## 1.3.8

### Improvements & Fixes

- Added Collections on Smart TV: browse, create and edit collections and folders with the Android TV layout
- Added the chapters panel for Matroska and MP4 playback, Android-style episode options with long-press, and HDR/Dolby Vision subtitle styling with matching control dimming
- Added cross-provider episode mapping for Trakt, MDBList and add-on lists, including anime split-season numbering, so watched state, resume and scrobbles stay aligned
- Plugin providers now start in most-played order and remember the provider used for a series
- Aligned post-play, trailer Back behaviour and AutoSync outcome handling with Android TV
- Updated runtime translations, including Bengali and Croatian
- Aligned legacy webOS and Tizen stream layouts with Android TV (#1280)
- Restored the Android TV stream panel size on Tizen (#1277)
- Hid the unusable compatibility bypass and kept focus visible on older Tizen TVs (#1267)
- Matched the canonical media server sync envelope and cloud server import (#1274)
- Aligned Modern sidebar focus states and removed the extra icon circle with Android TV (#1268)
- Restored Continue Watching artwork blur on Tizen (#1269)

## 1.3.7

### Improvements & Fixes

- Live playback now hides the progress bar, and hls.js retries playlist 5xx responses for about 15 seconds like Android TV instead of ending the stream, so short provider outages no longer stop a channel (#1253, #1262) (@WhiteGiso)
- Trakt comment cards now open the Android TV-style full-screen reader: spoiler reviews stay hidden until OK reveals them, the D-pad scrolls the review, and left/right moves between comments (#1263) (@WhiteGiso)
- A live channel whose first segment answers HTTP 416 now restarts once from the beginning without a stale resume position, matching Android TV, instead of falling through to AVPlay/native-HLS and stalling (#1262) (@WhiteGiso)
- Live channels no longer store a resume position, so reopening one starts at the live edge instead of seeking outside the stream window; the player also keeps the first manifest request on providers that allow a single connection (#1253) (@WhiteGiso)
- Tizen HLS subtitles no longer lose their second line behind the letterboxed picture: the video player keeps the full player viewport, matching Android TV's subtitle overlay (#1256) (@WhiteGiso)
- Home vertical navigation now waits for the camera to settle before starting poster artwork work on webOS, avoiding decode bursts during the scroll animation; the Modern sidebar no longer animates its layout width, matching Android TV's transform-only opening (@WhiteGiso)

## 1.3.6

### Improvements & Fixes

- Ambient now shows the loaded slide when Tizen pauses the fade at zero opacity, while keeping the normal fade on engines where it advances (#1172) (@WhiteGiso)

## 1.3.5

### Improvements & Fixes

- Added a first-slide Ambient paint diagnostic (viewport, root, stage, backdrop sizes and computed opacity) for the remaining Tizen black-screen report; no behavior change (#1172) (@WhiteGiso)

## 1.3.4

### Improvements & Fixes

- Added one-per-session Ambient diagnostics for the Tizen black-screen report: start, blocked idle reason, show and first rendered slide, with no behavior change (#1172) (@WhiteGiso)

## 1.3.3

### Improvements & Fixes

- A failing optional Samsung screensaver API can no longer stop Ambient before it opens on older Tizen engines; the AppCommon access is now fully best-effort (#1172) (@WhiteGiso)

## 1.3.2

### Improvements & Fixes

- Ambient images now load inside the document on Samsung Tizen, fixing the remaining black overlay on engines that do not complete detached image loads, with targeted Console diagnostics for catalog and image failures (#1172) (@WhiteGiso)

## 1.3.1

### Improvements & Fixes

- Holding a seek now moves the player bar, time and end time together with the preview on every step, aligned with Android TV (@WhiteGiso)
- Library posters now render as images so Samsung Tizen paints them correctly (#1209) (@WhiteGiso)
- Ambient mode now displays images that report zero natural width (#1211) (@WhiteGiso)
- Smoother post-play mini window on Smart TV: the video plane stays rectangular, the ending movie no longer shows behind the recommendation backdrop during the entrance transition, and the video keeps playing without the extra GPU compositing (@WhiteGiso)
- Post-play now hides every subtitle renderer (HTML, bitmap, ASS and native webOS/Tizen), aligned with Android TV (@WhiteGiso)
- Released the webOS startup audio gate after track discovery so the parental guide can appear (@WhiteGiso)

## 1.3.0

### Improvements & Fixes

- Added automatic subtitle synchronization for add-on subtitles on LG webOS and Samsung Tizen, aligned with Android TV AutoSync (#1058) (@WhiteGiso)
- Added skip intervals derived from Matroska chapters (#1189) (@WhiteGiso)
- Added Android TV's "Always Backdrop with Logo for Landscape Posters" layout option, synced with the profile (@WhiteGiso)
- Added Hebrew translations and fixed Hebrew P2P consent line breaks (@haveAnIssue, @WhiteGiso)
- Media servers now list their streams instead of "No streams found", negotiate native TV formats and recover failed direct play (#1180, #1183) (@jaydeep-pipaliya, @WhiteGiso)
- Improved Samsung Tizen playback: preferred audio and subtitle labels from MKV metadata, late audio-preference reapply, AVPlay track alignment, locally rendered embedded VobSub subtitles and no header warnings on the playback proxy path (#1127, #1128, #1163, #884, #1093) (@WhiteGiso)
- Kept ambient mode above the Tizen screensaver and supported Tizen engines without AbortController (#1195, #1174) (@WhiteGiso)
- Restored animated Home, detail, Search and Discover focus scrolling on LG webOS, aligned with Android TV (@WhiteGiso)
- Made returning to Home, opening Settings and opening the sidebar faster and smoother on TV (#1186) (@WhiteGiso)
- Choosing Home from the menu on another screen now lands on Home with the menu closed, aligned with Android TV (@WhiteGiso)
- Home artwork now loads after long scrolls, and pending or failed posters show the card surface instead of their title as text (@WhiteGiso)
- Supplied landscape artwork keeps its own branding without a duplicate title overlay (#1178) (@WhiteGiso)
- The Home hero and detail trailer button now pick the trailer in the TMDB language before falling back to English, aligned with Android TV (@WhiteGiso)
- Dates, Discover filters and the player clock now follow the app language and its time format (#1166) (@WhiteGiso)
- Aligned the player pause overlay and the Modern sidebar metrics with Android TV (#1099) (@WhiteGiso)
- Unified custom poster controls in the layout settings list (#1185) (@WhiteGiso)
- Settings icons no longer flash their names as text on first open, and expected Tizen PluginService fallbacks no longer appear as Console errors (#1113) (@WhiteGiso)

## 1.2.10

### Improvements & Fixes

- Reduced Home artwork memory growth and released poster observers and buffers when they are no longer needed (@malkstar, @WhiteGiso)
- Improved Back navigation on webOS by retaining Home under restored routes and preserving focus and scroll state (@malkstar, @WhiteGiso)
- Refined Home, Search and Discover focus scrolling while keeping immediate scrolling scoped to runtimes that require it (@malkstar, @WhiteGiso)
- Added webOS title deep links from launch parameters, aligned with Android TV (@WhiteGiso)
- Added MDBList watched-state tracking and scrobbling, including tracking-source selection and account authorization improvements (@WhiteGiso)
- Added SDH text-subtitle filtering using Android TV rules (@WhiteGiso)
- Improved live-player controls, remote focus and accessibility, and fixed direct playback startup and unmuting outside webOS (@WhiteGiso)
- Preserved multiline addon stream names and reported the actual HTTP status when playback fails (@WhiteGiso)
- Restored unfinished detail enrichment after returning from streams and refreshed Continue Watching metadata (@WhiteGiso)
- Improved collection pagination and GIF source selection; regular covers now remain in use when Focus GIF is disabled (@WhiteGiso)
- Improved profile data isolation and removal, reset Search at profile selection, and aligned supporter avatar fallbacks with Android TV (@WhiteGiso)
- Improved Tizen embedded-audio metadata handling and webOS audio-track selection recovery (@WhiteGiso)
- Exposed native webOS network-service errors in Console debug to support diagnosis of TMDB and provider failures (@WhiteGiso)

## 1.2.8

### Improvements & Fixes

- Revalidated cached addon manifests at each app session so addon updates are picked up without reinstalling (@WhiteGiso)
- Kept Library filter and sort selections when returning to the screen, per profile, aligned with Android TV (@WhiteGiso)
- Discarded stale Discover results when changing filters quickly, aligned with Android TV (@WhiteGiso)
- Fixed audio transcoding stalls on webOS when the player requests frames beyond the buffer limit (@WhiteGiso)

## 1.2.7

### Improvements & Fixes

- Fixed seeking and resume on Samsung Tizen AVPlay: addon redirect sources now play directly instead of through the local proxy, resume seeks wait until the player is prepared, and the seek spinner no longer gets stuck (@Riccardo1451, @WhiteGiso)
- Made Watch Party seeks land exactly on the requested position with the webOS native file player (@WhiteGiso)
- Kept an episode marked as watched for the rest of the playback after it completes, aligned with Android TV (@WhiteGiso)
- Kept the player layout in place while browsing the Watch Party panel (@WhiteGiso)
- Prevented Skip Intro from seeking past the end of the video (@WhiteGiso)
- Added AVPlay seek and source diagnostics to Console Debug on Tizen (@Riccardo1451)

## 1.2.6

### Improvements & Fixes

- Added Watch Party with realtime sync, QR invites, a party preview before joining, host-only control, member catch-up, shared streams and episode switching, aligned with Android TV (@WhiteGiso)
- Added Ambient mode with idle slideshow, blocked during trailer playback and closing open dialogs when it starts (@WhiteGiso)
- Added episode shuffle on detail and player screens with persisted history (@WhiteGiso)
- Added MDBList account sign-in and library lists, including liked, dynamic and external lists with release-date sorting (@WhiteGiso)
- Added custom poster configuration from the phone companion page with profile sync (@WhiteGiso)
- Added media server watched-state import and sync, mixed movie/show libraries and server-watched notices (@WhiteGiso)
- Improved playback with ASS subtitle placement, subtitles kept clear of player controls, a stream info overlay on the Info key, filename-based episode matching and stream link reuse (@WhiteGiso)
- Preserved playback proxy headers across HLS/DASH redirects and child playlists on webOS (@WhiteGiso)
- Improved Trakt and Simkl tracking with activity-gated refreshes, Continue Watching kept when progress requests fail, restored tracking sources after signing back in and tracking error messages (@WhiteGiso)
- Kept post-play recommendations available when watched-state lookups fail (@WhiteGiso)
- Removed settings not present on Android TV (effects mode, minimal buffering UI, webOS audio compatibility) and the built-in Cinemeta fallback manifest (@WhiteGiso)
- Updated and refined Hungarian translations (@ToxicLand)

## 1.2.5

### Improvements & Fixes

- Fixed duplicate webOS OK/click activation on the sign-in screen and sign-out confirmation, preventing unintended login-mode changes while preserving text input and consecutive remote actions (@nenad, @WhiteGiso)
- Preserved active text editing when pointer hover moves across controls, keeping the TV keyboard open until an explicit click or D-pad navigation changes focus (@WhiteGiso)
- Retained loaded Discover posters across grid and screen updates to prevent visible artwork from blanking during re-renders (@WhiteGiso)
- Fixed Home hero logos inserted during transitions so incremental updates can correctly reuse or remove them (@WhiteGiso)
- Preserved unset TMDB rating and vote-count filters in collections instead of converting empty values to zero (@WhiteGiso)
- Reduced repeated stream badge settings reads during virtualized rendering and avoided unnecessary Tizen native-surface lookups on other platforms (@WhiteGiso)

## 1.2.4

### Improvements & Fixes

- Added bounded, seek-aware DTS and TrueHD to AC-3 conversion for supported webOS Matroska playback, with fallback to the original audio track when conversion cannot proceed (@WhiteGiso)
- Added configurable MDBList ratings to Home hero cards in Modern and Classic/Grid layouts, including provider visibility and order, certified Rotten Tomatoes states, and bounded lookups (@WhiteGiso)
- Improved Home catalog loading with deferred-row prefetch reuse within TV budgets, more efficient retained-row updates, and refreshed rows after effects-mode changes; expanded Trakt collection artwork and metadata (@nenad, @WhiteGiso)
- Improved profile and Home sync behavior by showing local profiles while remote lock checks resolve and applying synced catalog preferences only to installed rows (@WhiteGiso)
- Added a persisted device-local reduced-effects override, restored automatic mode, and hid the browser control when the runtime does not support it (@perinazzoo, @WhiteGiso)
- Improved webOS responsiveness by avoiding Home layer stalls, delaying unnecessary proxy startup, and keeping cached badge image payloads out of stream markup (@WhiteGiso)
- Improved TV sign-in with QR-first login and a login-mode switch while preserving Android's email/password default (@nenad, @WhiteGiso)
- Improved TV playback controls and recovery with safer webOS audio and subtitle selection, synchronized pause and buffering state, and better post-play focus and localized recommendations; native Back now dismisses post-play dialogs (@WhiteGiso)
- Routed hidden Samsung playback through the existing player exit lifecycle for consistent cleanup and navigation (@WhiteGiso)
- Added stream refresh and preserved D-pad focus while results reload; superseded loads no longer replace current results (@WhiteGiso)
- Updated the loading indicator to follow the selected theme accent colors, including on legacy TV runtimes (@WhiteGiso)

## 1.2.3

### Improvements & Fixes

- Fixed Tizen AIOStreams playback through the local proxy, including redirects, relative HLS segment and key URLs, non-default ports, declared playback headers, and upstream connection cleanup (@O1Abdulrahman, @WhiteGiso)
- Improved discovery of late AVPlay tracks and prevented outdated audio-selection callbacks from affecting newer selections or playback sessions; retained native buffering defaults and supported audio-selection states (@O1Abdulrahman, @WhiteGiso)
- Kept focus changes immediate for additional legacy Tizen detail and sidebar controls (@O1Abdulrahman)
- Improved Home poster loading when catalog rows scroll and retained the four-line Modern Home synopsis limit on constrained TVs (@WhiteGiso)
- Reduced repeated stream badge matching work while preserving filter semantics (@WhiteGiso)
- Fixed Library updates arriving before the content mount is ready (@WhiteGiso)
- Applied the Continue Watching recent-title limit after series deduplication and aligned marking previous episodes as watched with the current-season Android behavior (@WhiteGiso)
- Displayed episode sources progressively while preserving source focus and ignoring results after the panel closes (@WhiteGiso)
- Allowed slower address connection attempts for embedded subtitle range requests while preserving larger configured timeouts and older Node runtime compatibility (@WhiteGiso)

## 1.2.2

### Improvements & Fixes

- Improved Home catalog refreshes with incremental row updates that preserve focused cards, artwork, expanded posters, trailers, and scroll position; deferred rows now appear progressively on constrained TVs too (@WhiteGiso)
- Fixed delayed Home focus restoration overriding remote navigation, and kept catalog pagination attached to the current row state (@WhiteGiso)
- Preserved active TV keyboard composition during search updates, cancelled superseded searches, and prevented stale results from replacing the current query (@WhiteGiso)
- Cancelled outdated Trakt comment requests when changing titles or leaving Details, preventing comments from a previous title from appearing (@WhiteGiso)
- Added profile-synced subtitle preferences per title, including embedded tracks, addon subtitles, and subtitles turned off; restored saved selections after track discovery and respected preferred audio-language priority (@WhiteGiso)
- Improved post-play mini-player positioning and animation across TV playback surfaces, including Tizen viewport scaling and visibility through the recommendation background (@WhiteGiso)
- Added a next-episode countdown toggle, preserved Home return navigation across episode transitions, and committed seek previews when releasing the remote direction key (@WhiteGiso)
- Fixed plugin HTTP forwarding on webOS 5/6 by using the Node 8 request contract for fetch and cancellation (@WhiteGiso)
- Improved legacy TV layout compatibility by guarding modern CSS math in custom properties and retaining supported fallback values (@WhiteGiso)

## 1.2.1

### Improvements & Fixes

- Improved constrained-Tizen navigation with faster menu transitions, lighter D-pad handling, and bounded Home image work (@agbabaumut, @WhiteGiso)
- Added profile-synced custom theme colors and episode-rating visibility controls, and kept poster depth inside card shapes (@WhiteGiso)
- Improved TV browsing with a CSS Grid fallback, short-screen entity layouts, normalized Continue Watching artwork, and correct handling of unnumbered live TV in episode details (@WhiteGiso)
- Improved webOS subtitles by restoring addon tracks after source reopening, keeping usable embedded windows active, and shipping static fonts for HTML subtitle styles (@WhiteGiso)
- Added Tizen AVPlay subtitle callback diagnostics to the console debug screen (@WhiteGiso)
- Fixed manual Addons refresh to reload enabled manifests and clear catalog response data so Discovery reflects the updated definitions (@agbabaumut)
- Preferred explicit audio language codes when they conflict with track labels, including Finnish aliases and legacy labels (@agbabaumut, @WhiteGiso)
- Refreshed Smart TV app icons (@WhiteGiso)

## 1.2.0

### Improvements & Fixes

- Aligned profile startup with Android TV by routing from local settings and running account sync in the background, while refreshing Home only when synced inputs change (@WhiteGiso)
- Improved Home responsiveness on older TV runtimes by prioritizing focused artwork and spreading image requests across frames; added background catalog refresh without rebuilding unchanged Home state (@WhiteGiso)
- Aligned watch-progress recovery and deletion with Android by restoring remote rows when local data is missing and retrying pending remote deletions (@WhiteGiso)
- Hardened Tizen HLS playback so browser engines preserve request headers through EngineFS, with a safe AVPlay fallback when the proxy is unavailable; added limited retries for post-startup AVPlay connection failures (@WhiteGiso)
- Matched Android's bounded provider-search waves, propagated TMDB cancellation and deadlines, and reused PluginService connections while preferring healthy network routes (@WhiteGiso)
- Preserved binary plugin request and response bytes across the TV fetch bridge, including typed-array bodies and `response.arrayBuffer()` (@joojoooo, @WhiteGiso)
- Added the webOS minimal-buffering control, corrected Movie Credits translation lookup, and clarified when ASS/SSA styles remain managed by the subtitle renderer (@WhiteGiso)
- Precompiled locale dictionaries for TV runtimes and retained Android string-escape decoding (@WhiteGiso)

## 1.1.9

### Improvements & Fixes

- Improved legacy webOS Home responsiveness by disabling per-track compositor layers and using TV-sized TMDB artwork while leaving unrelated image URLs unchanged (@WhiteGiso)
- Batched watched-series reconciliation across local storage, Trakt, and Simkl, and excluded seasons whose premiere has not been released (@WhiteGiso)
- Kept the webOS companion service alive during playback and stopped its keep-alive when playback ends (@WhiteGiso)
- Cached bitmap subtitle cue frames in a bounded cache to reduce repeated reads (@WhiteGiso)
- Added D-pad navigation between Close and Try Anyway in the unsupported-device warning (@WhiteGiso)
- Fixed Stream Back navigation to preserve Detail returns and route Home only for explicit Home-return flows (@WhiteGiso)

## 1.1.8

### Improvements & Fixes

- Reworked CSS build output into a single ordered bundle compatible with Tizen and webOS wrapper runtimes while preserving stylesheet cascade order and static-page references (@WhiteGiso)
- Fixed Tizen clock formatting to prefer the browser Intl hour cycle when the platform-reported pattern conflicts with the actual formatter (@WhiteGiso)
- Aligned player completion with Android by preserving natural-completion state through post-play dismissal, preventing an AVPlay resume after stream completion, and restoring movie-detail fallback navigation (@WhiteGiso)
- Refreshed embedded webOS subtitle styling after enabling the selected subtitle track during playback (@WhiteGiso)
- Normalized Samsung Back key aliases and removed the duplicate Tizen hardware-key path to prevent repeated navigation while preserving packaged input handling (@WhiteGiso)
- Fixed Tizen EngineFS proxy-header normalization so encoded header values and HLS segment URLs are serialized correctly (@WhiteGiso)

## 1.1.7

### Improvements & Fixes

- Broke the Smart TV router and screen import cycle so Tizen startup no longer captures an undefined navigation router and remains stuck loading on affected TVs (@WhiteGiso)

## 1.1.6

### Improvements & Fixes

- Restored the Tizen install compatibility floor at 2.3 while keeping the runtime support warning at Tizen 4.0, so older TVs can install the app and choose whether to continue (@WhiteGiso)

## 1.1.5

### Improvements & Fixes

- Added an always-visible unsupported-device warning with localized Close and Try Anyway actions; the bypass lasts for the current session only, so the warning returns on the next launch (@WhiteGiso)
- Removed the Tizen package-level minimum-version block so older TVs can reach the in-app compatibility decision while runtime capability checks remain active (@WhiteGiso)
- Completed unsupported-device warning translations across all 36 app locales (@WhiteGiso)
- Fixed the Essential playback settings crash on unsupported Tizen TVs and clearly disabled the unavailable P2P option (@WhiteGiso)
- Restored direct and managed Debrid stream classification and local-resolution helpers in the shared presentation API (@WhiteGiso)
- Expanded runtime lint coverage and removed stale self-imports from player and profile modules (@WhiteGiso)

## 1.1.4

### Improvements & Fixes

- Reconciled Tizen audio metadata with AVPlay stream and container codec order so track labels and selections remain consistent with Android TV ordering (@WhiteGiso)
- Preserved the live playback resume position when returning from the player to an existing Streams screen, preventing stale route parameters from reopening a stream at an older position (@WhiteGiso)
- Unified Tizen HLS engine selection around hls.js when MSE is available, including live playback, while retaining AVPlay and native HLS fallbacks (@WhiteGiso)
- Added a bounded, cancellable queue for bursty plugin HTTP requests while preserving the active concurrency limit, cancellation, and diagnostics (@WhiteGiso)
- Improved live stream detection and recovery across direct-file, HLS, and native playback transitions (@WhiteGiso)
- Updated TV streaming and build dependencies while preserving compatibility with the legacy webOS packaging path (@WhiteGiso)
- Reorganized Smart TV UI, player, data, synchronization, and stylesheet code into focused responsibility-based modules while preserving Android TV-aligned runtime contracts (@WhiteGiso)

## 1.1.3

### Improvements & Fixes

- Hardened stream and subtitle header isolation across hosts, redirects, and HTTPS downgrades while preserving provider request contracts (@WhiteGiso)
- Added Android-aligned movie credits, post-credits skip intervals, precise seeking, settings, and post-play integration (@WhiteGiso)
- Aligned binge-group defaults, TMDB collection ordering, Simkl TVDB preferences, RTL text detection, subtitle language aliases, and Continue Watching theming (@WhiteGiso)
- Added certified Rotten Tomatoes and audience rating states to MDBList metadata and playback/detail surfaces (@WhiteGiso)

## 1.1.2

### Improvements & Fixes

- Added Android-aligned subtitle delay persistence and remote-friendly Auto Sync controls for addon subtitles (@WhiteGiso)
- Improved Discover poster hydration by loading visible and nearby artwork explicitly inside TV scroll containers (@WhiteGiso)

## 1.1.1

### Improvements & Fixes

- Aligned Tizen VOD HLS playback with Android by preferring hls.js when MSE is available while retaining AVPlay and native HLS fallbacks (@WhiteGiso)
- Preserved Tizen playback-proxy startup for packaged EngineFS services when generic web-service capability is unavailable (@WhiteGiso)
- Prevented bright seams in Arabic HTML subtitles by compositing text opacity separately from the outline layer (@WhiteGiso)
- Improved plugin provider connectivity by trying all resolved DNS addresses within the existing request deadline and tracing per-address connection timeouts (@WhiteGiso)

## 1.1.0

### Improvements & Fixes

- Aligned series detail episode rendering with Android TV through stable season and episode updates, duplicate-card removal, long-season virtualization, and focused title marquee behavior (@WhiteGiso)
- Published focused Home heroes immediately, stabilized artwork crossfades and focused GIF cleanup, and prevented preserved Home content from bleeding into other routes (@WhiteGiso)
- Improved Continue Watching Next Up resolution by enriching the selected season and episode, applying TMDB release dates independently, and filtering unavailable episodes (@WhiteGiso)
- Kept Skip Intro visibility and D-pad focus synchronized with playback loading while containing left and right overlay navigation events (@WhiteGiso)
- Restored Android-aligned poster focus scaling across Home layouts and fixed subtitle rail sizing on legacy Chromium TV runtimes (@WhiteGiso)

## 1.0.10

### Improvements & Fixes

- Confirmed the Tizen 6.0 minimum for plugins after Tizen 5.5 service-runtime testing; retained the existing Tizen 5.x plugin and synchronization block while preserving EngineFS torrent support (@WhiteGiso)
- Kept the production PluginService transport with certificate verification and excluded experimental Tizen 5.5 bundling and network adaptations (@WhiteGiso)
- Refresh addon catalog responses after manual synchronization, including failed sync attempts, matching Android's refresh behavior (@WhiteGiso)
- Isolated catalog cache entries by addon URL and prevented in-flight responses from repopulating invalidated cache entries (@WhiteGiso)

## 1.0.9

### Improvements & Fixes

- Improved HLS request budgets, buffering and webOS playback recovery, and reduced transient stall log noise (@WhiteGiso)
- Fixed next-episode overlay focus and extended next-episode source resolution time (@WhiteGiso)
- Improved Home image hydration efficiency, hero overflow and Library Discover navigation (@WhiteGiso)
- Expanded directional remote key normalization and added a webOS service path for TMDB lookups (@WhiteGiso)
- Reconciled verified empty cloud plugin snapshots while preserving dirty local state, restricted plugin HTTP access to loopback clients and aligned provider request timeouts (@WhiteGiso)

## 1.0.8

### Improvements & Fixes

- Restored animated Home focus transitions and spring scrolling on modern webOS while retaining constrained-runtime safeguards (@WhiteGiso)
- Fixed progressive Home catalog rendering and visible poster hydration so lower rows and artwork no longer arrive late during D-pad navigation (@WhiteGiso)
- Prevented an unavailable optional webOS PluginService from blocking watched items, watch progress, and Continue Watching refreshes (@WhiteGiso)
- Decoded escaped Android newline sequences when importing localized strings (@WhiteGiso)

## 1.0.7

### Improvements & Fixes

- Disabled executable plugins and plugin pull/push synchronization on Samsung Tizen 4.x and 5.x while preserving the supported EngineFS/P2P path, and documented the platform limits (@WhiteGiso)
- Standardized the supported Tizen 6+ service pipeline with fixed service ports, canonical WGT packaging, strict health readiness, watchdog recovery, and actionable plugin diagnostics (@WhiteGiso)
- Unified the webOS media and plugin companion layout and hardened Smart TV service, playback, subtitle, navigation, and remote-request handling (@WhiteGiso)
- Improved profile-scoped plugin and watched-state synchronization with provider identity matching and local-state preservation when tracking services fail (@WhiteGiso)
- Removed obsolete Tizen compatibility bridges, legacy service definitions, and unused repository/store-submission assets (@WhiteGiso)

## 1.0.6

### Improvements & Fixes

- Aligned Smart TV playback with Android TV, including post-play recommendations, next-episode and trailer playback, TMDB/Trakt/MDBList metadata, player preferences, subtitle positioning, localized UI, and richer Tizen/webOS diagnostics (@WhiteGiso)
- Stabilized plugin execution and playback across Tizen and webOS, with safer companion-service handling, proxy fallbacks, provider actions, profile synchronization, and reliable Plugins-screen D-pad focus (@WhiteGiso)
- Improved Smart TV navigation and startup responsiveness by rendering Home, Library, Search, Discover, Catalogs, Collections, Detail, Settings, QR login, and TMDB routes before remote work completes while preserving focus and Back behavior (@WhiteGiso)
- Preserved library and watched state across profiles and remote synchronization, including safe empty addon snapshots, Trakt watched movies, cross-provider title identity matching, and consistent native search navigation (@WhiteGiso)
- Made startup update detection reliable on slow Tizen boots with route coordination and transient-request retries, and corrected the README release links for installer, Tizen WGT, and webOS downloads (@WhiteGiso)

## 1.0.5

### Improvements & Fixes

- Aligned Smart TV plugin execution and stream searching with Android TV, including exception containment, provider scheduling, shared sessions, profile synchronization, and pause/resume lifecycle (@WhiteGiso)
- Kept Tizen EngineFS and PluginService independent, on-demand, and separately packaged for direct installation and Apps2Samsung while preserving their distinct ports and identifiers (@WhiteGiso)
- Added runtime notices and translations for TVs where plugin execution is unsupported or limited, without adding messages on fully supported runtimes (@WhiteGiso)
- Hardened TV input/navigation and Tizen/WebOS service handling while retaining warnings and errors for real failures only (@WhiteGiso)

## 1.0.4

### Improvements & Fixes

- Hardened Continue Watching, library loading, and remote progress state so profile changes and delayed synchronization do not replace valid TV content with a temporary empty view (@WhiteGiso)
- Aligned plugin execution with Android behavior by preserving eligible provider work in a cancellable queue and isolating legacy plugin data and migrations per profile (@WhiteGiso)
- Improved Home hero metadata and artwork transitions, Tizen live HLS fallback, and Library/Plugins focus restoration for Samsung TV navigation (@WhiteGiso)
- Aligned plugin synchronization with Android by pulling the remote snapshot before any pending push, so opaque legacy rows cannot block classification and provider hydration (@WhiteGiso)
- Added independent Tizen EngineFS and PluginService lifecycles and ports, preserving lazy P2P startup and starting PluginService on demand during plugin synchronization or the first plugin request, with runtime diagnostics and duplicate-port handling (@WhiteGiso)
- Strengthened Tizen WGT packaging and Samsung installer validation so both service files, bridge, and manifest declarations are checked before installation (@WhiteGiso)

## 1.0.3

### Improvements & Fixes

- Finalized the Tizen plugin-service lifecycle, packaging contract, local health probing, launcher fallbacks, plugin HTTP playback proxy, and localized plugin UI handling (@WhiteGiso)
- Scoped plugin repositories, provider code, and cloud synchronization to the effective profile, including revision and dirty-state protection against cross-profile updates (@WhiteGiso)
- Preserved profile-bound local repository changes during remote reconciliation so stale snapshots cannot overwrite recent TV updates (@WhiteGiso)
- Moved provider-code caching from synchronous `localStorage` to profile-keyed asynchronous IndexedDB with bounded eviction, memory fallback, cleanup handling, authentication/profile integration, and the required Tizen storage privilege (@WhiteGiso)
- Restored the existing detail route after playback, targeting the correct history entry and avoiding duplicate detail screens while retaining stream cleanup (@WhiteGiso)
- Removed test programs and plugin fixtures from tracked application directories, keeping local test assets exclusively under the ignored root `tests/` directory (@WhiteGiso)
