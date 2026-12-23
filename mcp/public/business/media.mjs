import { service, get, readPost, write, bool, choice, id, int, list, text } from "./operations.mjs";

// OpenClaw's spotify-player workflows, using Web API device IDs rather than
// importing a browser cookie or driving a player on the control host.
const offset = { "limit?": int(1, 50), "offset?": int(0, 1000) };
const uri = { type: "string", pattern: "^spotify:(track|episode):[a-zA-Z0-9]{22}$", examples: ["spotify:track:0123456789abcdefghijkl"] };
const device = { device_id: text("Target device ID from list_devices", 256) };
const queryOnly = { query: args => args };
const spotify = service({
  id: "spotify", name: "Spotify", category: "Media", base: "https://api.spotify.com/v1", verify: "/me",
  url: "https://developer.spotify.com/documentation/web-api/concepts/scopes",
  description: "Search music and podcasts, manage playlists, inspect the queue and control playback on a selected device.",
  help: "Use a Spotify user access token with profile, playback, library and playlist read scopes as needed. Add playlist-modify-private for private playlists or user-modify-playback-state for Premium playback. Renew expired tokens.",
}, [
  get("get_profile", "Read your Spotify profile.", "/me"),
  get("search", "Search Spotify by keyword and item type.", "/search", { q: text("Title, artist or keywords"),
    type: choice("track", "album", "artist", "playlist", "show", "episode", "audiobook"), "limit?": int(1, 10), "offset?": offset["offset?"] }),
  get("get_track", "Get track information by Spotify ID.", "/tracks/{trackId}"),
  get("get_artist", "Get artist information.", "/artists/{artistId}"),
  get("list_artist_albums", "Browse albums by an artist.", "/artists/{artistId}/albums", offset),
  get("list_album_tracks", "List tracks on an album.", "/albums/{albumId}/tracks", offset),
  get("list_episodes", "Browse episodes of a show.", "/shows/{showId}/episodes", offset),
  get("list_saved_tracks", "Read your saved tracks.", "/me/tracks", offset),
  get("list_playlists", "List your playlists.", "/me/playlists", offset),
  get("get_playlist", "Get playlist metadata.", "/playlists/{playlistId}"),
  get("list_playlist_items", "Read items in an accessible playlist.", "/playlists/{playlistId}/items", offset),
  get("list_devices", "Get available players and device IDs.", "/me/player/devices"),
  get("get_playback", "Get playback state or null if inactive.", "/me/player"),
  get("get_queue", "Read the playback queue.", "/me/player/queue"),
  get("recently_played", "List recent tracks before an optional Unix timestamp in milliseconds.", "/me/player/recently-played", { "before?": int(), "limit?": int(1, 50) }),
  write("create_playlist", "Create a private playlist.", "POST", "/me/playlists", { name: text("Playlist name"), "description?": text("Playlist description") },
    args => ({ ...args, public: false })),
  write("rename_playlist", "Rename a playlist you own.", "PUT", "/playlists/{playlistId}", { name: text("Playlist name") }),
  write("add_playlist_items", "Append tracks or episodes to a playlist.", "POST", "/playlists/{playlistId}/items", { uris: list(uri) }),
  write("queue_item", "Add a track or episode to the player queue.", "POST", "/me/player/queue", { ...device, uri }, undefined, queryOnly),
  write("play", "Play a track or episode on the selected device.", "PUT", "/me/player/play", { ...device, uri },
    ({ uri }) => ({ uris: [uri] }), { query: ({ device_id }) => ({ device_id }) }),
  write("resume", "Resume playback.", "PUT", "/me/player/play", device, undefined, queryOnly),
  write("pause", "Pause playback.", "PUT", "/me/player/pause", device, undefined, queryOnly),
  write("next_track", "Skip to the next track.", "POST", "/me/player/next", device, undefined, queryOnly),
  write("previous_track", "Skip to the previous track.", "POST", "/me/player/previous", device, undefined, queryOnly),
]);

const page = { "maxResults?": int(1, 50), "pageToken?": text("nextPageToken from a previous page", 2000) };
const youtube = service({
  id: "youtube", name: "YouTube", category: "Media", base: "https://www.googleapis.com/youtube/v3", verify: "/channels?part=id&mine=true",
  url: "https://developers.google.com/youtube/v3/guides/authentication",
  description: "Search videos, inspect channels and comments, build playlists and reply to viewers.",
  help: "Use a user OAuth token for the YouTube Data API v3 with youtube.readonly for reads or youtube.force-ssl for changes. Search and edits consume quota.",
}, [
  get("my_channels", "List your channels and their uploads playlist IDs.", "/channels?part=snippet,contentDetails&mine=true"),
  get("get_channel", "Read one channel and its statistics.", "/channels?part=snippet,contentDetails,statistics", { id }),
  get("search_videos", "Find videos, optionally in a channel.", "/search?part=snippet&type=video", { q: text("Search terms"), "channelId?": id, ...page }),
  get("get_video", "Read video details, duration and statistics.", "/videos?part=snippet,contentDetails,statistics", { id }),
  get("list_subscriptions", "List channels you subscribe to.", "/subscriptions?part=snippet&mine=true", page),
  get("list_playlists", "Read your playlists.", "/playlists?part=snippet,contentDetails&mine=true", page),
  get("list_playlist_items", "Read playlist items and video IDs.", "/playlistItems?part=snippet,contentDetails", { playlistId: id, ...page }),
  get("list_comments", "Read top-level video comments.", "/commentThreads?part=snippet&textFormat=plainText", { videoId: id, ...page }),
  get("list_replies", "Read replies to a top-level comment.", "/comments?part=snippet&textFormat=plainText", { parentId: id, ...page }),
  write("create_playlist", "Create a private playlist.", "POST", "/playlists?part=snippet,status",
    { title: text("Playlist title", 150), "description?": text("Playlist description", 4000) }, snippet => ({ snippet, status: { privacyStatus: "private" } })),
  write("add_video", "Add a video to a playlist.", "POST", "/playlistItems?part=snippet", { playlistId: id, videoId: id },
    ({ playlistId, videoId }) => ({ snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } } })),
  write("remove_video", "Remove a playlist entry, not the video. Use the playlist item ID.", "DELETE", "/playlistItems", { id }, undefined, queryOnly),
  write("reply_to_comment", "Post a public reply to a comment.", "POST", "/comments?part=snippet",
    { parentId: id, textOriginal: text("Reply text", 4000) }, snippet => ({ snippet })),
  write("edit_comment", "Edit the text of your comment.", "PUT", "/comments?part=snippet",
    { id, textOriginal: text("Replacement text", 4000) }, ({ id, textOriginal }) => ({ id, snippet: { textOriginal } })),
]);

const pagination = { "bookmark?": text("Page bookmark", 2000), "page_size?": int(1, 50) };
const board = { name: text("Board name", 50), "description?": text("Board description") };
const pinterest = service({
  id: "pinterest", name: "Pinterest", category: "Marketing", base: "https://api.pinterest.com/v5", verify: "/user_account",
  url: "https://developers.pinterest.com/docs/getting-started/authentication/",
  description: "Browse Pins and boards, create sections, and save or edit Pins.",
  help: "Use a Pinterest OAuth access token with user_accounts:read, boards:read and pins:read. Changes require boards:write or pins:write. Secret boards need the corresponding secret scopes.",
}, [
  get("get_profile", "Read your Pinterest account.", "/user_account"),
  get("list_boards", "List accessible boards.", "/boards", pagination),
  get("get_board", "Inspect a board.", "/boards/{boardId}"),
  get("list_sections", "List sections of a board.", "/boards/{boardId}/sections", pagination),
  get("list_pins", "Browse Pins on a board.", "/boards/{boardId}/pins", pagination),
  get("list_section_pins", "Browse Pins in a section.", "/boards/{boardId}/sections/{sectionId}/pins", pagination),
  get("get_pin", "Read Pin metadata.", "/pins/{pinId}"),
  get("search_pins", "Find Pins saved to your boards.", "/search/pins", { query: text("Search terms"), "bookmark?": pagination["bookmark?"] }),
  write("create_board", "Create a board with explicit visibility.", "POST", "/boards", { ...board, privacy: choice("PUBLIC", "SECRET") }),
  write("update_board", "Change a board name and optional description.", "PATCH", "/boards/{boardId}", board),
  write("create_section", "Add a section to a board.", "POST", "/boards/{boardId}/sections", { name: board.name }),
  write("rename_section", "Rename a section.", "PATCH", "/boards/{boardId}/sections/{sectionId}", { name: board.name }),
  write("save_pin", "Save an existing Pin to a board or section.", "POST", "/pins/{pinId}/save", { board_id: id, "board_section_id?": id }),
  write("edit_pin", "Edit a Pin title and optional description.", "PATCH", "/pins/{pinId}", { title: text("New title", 100), "description?": text("New description") }),
]);

const wpPage = { "page?": int(), "number?": int(1, 50) };
const form = { form: true };
const article = { title: text("Post title", 250), content: text("Post body", 32000) };
const wordpress = service({
  id: "wordpress", name: "WordPress.com", category: "Marketing", base: "https://public-api.wordpress.com/rest/v1.1", verify: "/me",
  url: "https://developer.wordpress.com/docs/oauth2/",
  description: "Find site content, tags, categories and comments. Draft, edit and publish posts on WordPress.com.",
  help: "Use a WordPress.com OAuth access token authorized for the intended site. Use a contributor account for drafts or an author account to publish. Use numeric site IDs from list_sites.",
}, [
  get("list_sites", "Find your WordPress.com site IDs.", "/me/sites?fields=ID,name,URL"),
  get("get_site", "Inspect a site.", "/sites/{siteId}?fields=ID,name,URL,description,post_count"),
  get("list_posts", "Browse or search posts by publication status.", "/sites/{siteId}/posts", { ...wpPage, "search?": text("Search terms"), "status?": choice("publish", "draft", "pending", "private") }),
  get("get_post", "Read a post by ID.", "/sites/{siteId}/posts/{postId}"),
  get("list_categories", "List site categories.", "/sites/{siteId}/categories", wpPage),
  get("list_tags", "List site tags.", "/sites/{siteId}/tags", wpPage),
  get("list_comments", "Read replies on a post.", "/sites/{siteId}/posts/{postId}/replies", wpPage),
  get("get_comment", "Read a site comment.", "/sites/{siteId}/comments/{commentId}"),
  write("create_draft", "Create an unpublished draft.", "POST", "/sites/{siteId}/posts/new", article,
    ({ title, content }) => ({ title, content, status: "draft" }), form),
  write("edit_post", "Replace title and body. Changes to a published post go live.", "POST", "/sites/{siteId}/posts/{postId}", article, undefined, form),
  write("publish_post", "Publish an existing post immediately.", "POST", "/sites/{siteId}/posts/{postId}", {}, () => ({ status: "publish" }), form),
  write("add_comment", "Comment on a post.", "POST", "/sites/{siteId}/posts/{postId}/replies/new", { content: text("Comment", 4000) }, undefined, form),
  write("create_category", "Create a category on a site.", "POST", "/sites/{siteId}/categories/new", { name: text("Category name", 100) }, undefined, form),
]);

// The Places API is a lookup service, including its three POST queries. Keep
// field masks explicit: reviews and opening hours have different billing tiers.
const placeFields = "id,displayName,formattedAddress,location,primaryType,googleMapsUri";
const searchMask = placeFields.split(",").map(field => `places.${field}`).join(",");
const mask = fields => ({ "X-Goog-FieldMask": fields });
const language = { "languageCode?": text("BCP-47 language code", 20) };
const places = service({
  id: "google_places", name: "Google Places", category: "Search", base: "https://places.googleapis.com/v1",
  url: "https://developers.google.com/maps/documentation/places/web-service/get-api-key", headers: { "X-Goog-Api-Key": "{token}" },
  description: "Search for places by name, address or radius and check details, hours and reviews.",
  help: "Use a Google Maps Platform key restricted to Places API (New). Enable billing. Lookups consume quota, and hours and reviews use higher pricing tiers. No setup request is made.",
}, [
  readPost("search_places", "Search businesses and addresses. Repeat the query with nextPageToken to continue.", "/places:searchText",
    { textQuery: text("Business, address or type and location"), "openNow?": bool, "pageSize?": int(1, 20), "pageToken?": page["pageToken?"], ...language },
    args => args, mask(`${searchMask},nextPageToken`)),
  readPost("search_nearby", "Find a type of place within a radius in meters.", "/places:searchNearby",
    { latitude: { type: "number", minimum: -90, maximum: 90 }, longitude: { type: "number", minimum: -180, maximum: 180 },
      radius: int(1, 50000), type: text("A supported place type, e.g. cafe", 80), "maxResultCount?": int(1, 20), ...language },
    ({ latitude, longitude, radius, type, ...fields }) => ({ ...fields, includedTypes: [type], locationRestriction: { circle: { center: { latitude, longitude }, radius } } }), mask(searchMask)),
  readPost("autocomplete", "Suggest place IDs for partial names or addresses.", "/places:autocomplete", { input: text("Partial name or address"), ...language }),
  get("get_place", "Read place details by place ID.", "/places/{placeId}", language, undefined, mask(placeFields)),
  get("get_hours", "Check opening hours, contact details and business status.", "/places/{placeId}", language, undefined,
    mask("displayName,currentOpeningHours,regularOpeningHours,businessStatus,nationalPhoneNumber,websiteUri")),
  get("get_reviews", "Read ratings and selected reviews with author attribution.", "/places/{placeId}", language, undefined,
    mask("displayName,rating,userRatingCount,reviews,googleMapsUri")),
]);

export default [spotify, youtube, pinterest, wordpress, places];
