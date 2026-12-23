import { service, get, write, id, int, text, bool, choice } from "./operations.mjs";

const category = "Communication";
const before = { "before?": id, "limit?": int(1, 50) };
const content = text("Message text. Mentions will not notify anyone.", 2000);
const message = ({ content }) => ({ content, allowed_mentions: { parse: [], replied_user: false } });
const discord = service({
  id: "discord", name: "Discord", category, base: "https://discord.com/api/v10", verify: "/users/@me",
  url: "https://docs.discord.com/developers/topics/oauth2", headers: { Authorization: "{discord}" },
  description: "List servers or use an installed bot to read channels and threads, send replies and pin messages.",
  help: "Use an OAuth2 token with identify and guilds for profile and servers only. For channels, enter bot: followed by an installed bot token. Limit its channel, message history, content intent, send and pin permissions. Never use a personal session token.",
}, [
  get("get_profile", "Inspect the connected user or bot.", "/users/@me"),
  get("list_servers", "List servers for the connected account.", "/users/@me/guilds?limit=30", before),
  get("get_server", "Read server information and member counts.", "/guilds/{serverId}?with_counts=true"),
  get("list_channels", "List server channels and categories.", "/guilds/{serverId}/channels"),
  get("get_channel", "Inspect a channel or thread.", "/channels/{channelId}"),
  get("list_threads", "List active threads in a server.", "/guilds/{serverId}/threads/active"),
  get("list_messages", "Read recent messages, optionally before a message ID.", "/channels/{channelId}/messages?limit=25", before),
  get("get_message", "Read one message in a channel.", "/channels/{channelId}/messages/{messageId}"),
  get("list_pins", "Read pinned messages.", "/channels/{channelId}/messages/pins", { "limit?": int(1, 50) }),
  get("list_events", "List scheduled server events.", "/guilds/{serverId}/scheduled-events"),
  write("send_message", "Send a message as the bot.", "POST", "/channels/{channelId}/messages", { content }, message),
  write("reply_to_message", "Reply as the bot in the same channel.", "POST", "/channels/{channelId}/messages",
    { messageId: id, content }, args => ({ ...message(args), message_reference: { message_id: args.messageId, fail_if_not_exists: true } })),
  write("edit_message", "Replace the text of a message sent by the bot.", "PATCH", "/channels/{channelId}/messages/{messageId}", { content }, message),
  write("start_thread", "Create a thread on an existing message.", "POST", "/channels/{channelId}/messages/{messageId}/threads", { name: text("Thread name", 100) }),
  write("pin_message", "Pin a channel message.", "PUT", "/channels/{channelId}/messages/pins/{messageId}"),
  write("unpin_message", "Remove a pin without deleting the message.", "DELETE", "/channels/{channelId}/messages/pins/{messageId}"),
]);

const max = { "max?": int(1, 100) };
const roomTitle = { title: text("Group space title", 200) };
const webex = service({
  id: "webex", name: "Webex", category, base: "https://webexapis.com/v1", verify: "/people/me",
  url: "https://developer.webex.com/docs/integrations",
  description: "Find people, spaces, teams and messages. Create a space or post and edit replies.",
  help: "Use a Webex user access token with spark:people_read and the rooms, messages, memberships and teams read scopes you need. Edits need spark:messages_write or spark:rooms_write. Renew personal tokens when they expire.",
}, [
  get("get_profile", "Read your Webex profile.", "/people/me"),
  get("find_people", "Find people by display name prefix.", "/people", { displayName: text("Name prefix"), ...max }),
  get("get_person", "Read one Webex user profile.", "/people/{personId}"),
  get("list_teams", "List teams you belong to.", "/teams", max),
  get("list_rooms", "List recent spaces, optionally for one team.", "/rooms?sortBy=lastactivity", { "teamId?": id, ...max }),
  get("get_room", "Get a space by room ID.", "/rooms/{roomId}"),
  get("list_memberships", "Review the members of a space.", "/memberships", { roomId: id, ...max }),
  get("list_messages", "Read space messages or a page before a message ID.", "/messages", { roomId: id, "beforeMessage?": id, ...max }),
  get("get_message", "Read one message by ID.", "/messages/{messageId}"),
  write("create_room", "Create a group space outside a team.", "POST", "/rooms", roomTitle),
  write("rename_room", "Change a group space title.", "PUT", "/rooms/{roomId}", roomTitle),
  write("send_message", "Post plain text to a space. Include parentId for a threaded reply.", "POST", "/messages",
    { roomId: id, text: text("Message", 7000), "parentId?": id }),
  write("edit_message", "Update your message in the given space.", "PUT", "/messages/{messageId}", { roomId: id, text: text("Replacement text", 7000) }),
]);

const page = { "pagination_token?": text("next_token from the previous page", 1500), "max_results?": int(5, 100) };
const post = text("Post text. X applies a weighted character limit.", 280);
const fields = "tweet.fields=created_at,author_id,conversation_id,public_metrics,referenced_tweets";
const x = service({
  id: "x_twitter", name: "X (Twitter)", category, base: "https://api.x.com/2", verify: "/users/me",
  url: "https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code",
  description: "Search recent posts, threads, mentions and bookmarks. Publish, reply, quote and bookmark with your account.",
  help: "Use a user OAuth 2.0 token, not an app bearer token. Include users.read, tweet.read and the needed follows.read, bookmark.read, bookmark.write or tweet.write scopes. X API requests may incur charges.",
}, [
  get("get_profile", "Get your account and ID for user-scoped calls.", "/users/me"),
  get("get_user", "Find a user by handle without the @ sign.", "/users/by/username/{username}?user.fields=description,public_metrics"),
  get("get_post", "Read one post and its conversation ID.", `/tweets/{postId}?${fields}`),
  get("search_posts", "Search recent posts. Use conversation_id:ID for a thread.", `/tweets/search/recent?${fields}`,
    { query: text("X search expression"), "max_results?": int(10, 100), "next_token?": page["pagination_token?"] }),
  get("list_posts", "Read posts by one author.", `/users/{userId}/tweets?${fields}`, page),
  get("list_mentions", "Read posts mentioning an account.", `/users/{userId}/mentions?${fields}`, page),
  get("list_followers", "List followers of an account.", "/users/{userId}/followers", page),
  get("list_following", "List accounts a user follows.", "/users/{userId}/following", page),
  get("list_bookmarks", "Read your own bookmarks using your user ID.", `/users/{userId}/bookmarks?${fields}`, page),
  write("create_post", "Publish a post on X.", "POST", "/tweets", { text: post }),
  write("reply_to_post", "Publish a reply on X.", "POST", "/tweets", { postId: id, text: post },
    ({ postId, text }) => ({ text, reply: { in_reply_to_tweet_id: postId } })),
  write("quote_post", "Publish a post quoting another post.", "POST", "/tweets", { quote_tweet_id: id, text: post }),
  write("delete_post", "Delete your post.", "DELETE", "/tweets/{postId}"),
  write("bookmark_post", "Add a post to your bookmarks.", "POST", "/users/{userId}/bookmarks", { tweet_id: id }),
  write("remove_bookmark", "Remove a post from your bookmarks.", "DELETE", "/users/{userId}/bookmarks/{postId}"),
]);

const timeline = { "max_id?": id, "since_id?": id, "limit?": int(1, 40) };
const mastodon = service({
  id: "mastodon", name: "Mastodon.social", category, base: "https://mastodon.social/api", verify: "/v1/accounts/verify_credentials",
  url: "https://mastodon.social/settings/applications",
  description: "Read timelines and notifications on mastodon.social, search the network, post updates and manage bookmarks.",
  help: "Use an application access token for your user on mastodon.social, not another instance. Use read scopes and add write:statuses, write:bookmarks or write:favourites only as needed.",
}, [
  get("get_profile", "Read the connected Mastodon profile.", "/v1/accounts/verify_credentials"),
  get("search", "Search known accounts, posts or hashtags without resolving remote URLs.", "/v2/search",
    { q: text("Search terms"), "type?": choice("accounts", "statuses", "hashtags"), "offset?": int(0, 1000) }),
  get("get_account", "Inspect an account by its local numeric ID.", "/v1/accounts/{accountId}"),
  get("list_posts", "Read posts for one account.", "/v1/accounts/{accountId}/statuses", { ...timeline, "exclude_replies?": bool }),
  get("home_timeline", "Read posts from followed accounts.", "/v1/timelines/home", timeline),
  get("get_post", "Read one post.", "/v1/statuses/{statusId}"),
  get("get_thread", "Read earlier posts and replies in the thread.", "/v1/statuses/{statusId}/context"),
  get("list_notifications", "Read recent notifications.", "/v1/notifications", timeline),
  get("list_bookmarks", "Read bookmarked posts.", "/v1/bookmarks", timeline),
  write("publish_post", "Publish a post or reply to the selected audience.", "POST", "/v1/statuses",
    { status: text("Post text"), visibility: choice("public", "unlisted", "private"), "in_reply_to_id?": id, "spoiler_text?": text("Content warning") }),
  write("edit_post", "Edit your post text.", "PUT", "/v1/statuses/{statusId}", { status: text("New post text") }),
  write("bookmark_post", "Bookmark a post.", "POST", "/v1/statuses/{statusId}/bookmark"),
  write("remove_bookmark", "Remove a post from bookmarks.", "POST", "/v1/statuses/{statusId}/unbookmark"),
  write("favourite_post", "Mark a post as a favourite and notify its author.", "POST", "/v1/statuses/{statusId}/favourite"),
]);

export default [discord, webex, x, mastodon];
