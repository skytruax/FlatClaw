import { choice, get, graphBase, graphId, int, object, service, text, write } from "./operations.mjs";

const team = "/teams/{teamId}";
const channels = `${team}/channels`;
const channel = `${channels}/{channelId}`;
const channelMessages = `${channel}/messages`;
const channelMessage = `${channelMessages}/{messageId}`;
const replies = `${channelMessage}/replies`;
const reply = `${replies}/{replyId}`;
const chat = "/chats/{chatId}";
const chatMessages = `${chat}/messages`;
const chatMessage = `${chatMessages}/{messageId}`;
const tags = `${team}/tags`;
const tag = `${tags}/{tagId}`;

const cursor = { "skipToken?": {
  ...text("nextSkipToken from the previous page. Keep the same filters and page size.", 4096),
  pattern: "^(?!.*://)[^\\x00-\\x1f\\x7f]+$", examples: ["YWJjZA=="],
} };
const page = { ...cursor, "limit?": int(1, 50) };
const pageQuery = ({ limit = 20, skipToken }) => ({ $top: limit, $skiptoken: skipToken });
const before = {
  ...text("Only messages created before this UTC time, YYYY-MM-DDTHH:mm:ssZ", 20), examples: ["2030-06-04T14:00:00Z"],
  pattern: "^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])T([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\dZ$",
};

// Channel lists support $select and $filter, not $top. Opt in to the shared enum value.
const channelFields = "?$select=id,displayName,description,membershipType,createdDateTime,isArchived";
const channelHeaders = { Prefer: "include-unknown-enum-members" };
const channelName = {
  ...text("Channel name", 50), examples: ["Project updates"],
  pattern: "^(?![_.\\s])(?!.*[.\\s]$)(?!.*\\.\\.)[^~#%&*{}+/\\\\:<>?|'\",\\x00-\\x1f\\x7f-\\x9f]+$",
};
const plainText = (description, length) => ({
  ...text(description, length), examples: ["Weekly update"],
  pattern: "^(?=[\\s\\S]*\\S)(?![\\s\\S]*://)[^<>`\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f]+$",
});
const channelDescription = plainText("Plain-text channel description", 1000);
const message = { message: plainText("Plain-text message without links or markup", 8000) };
const messageBody = ({ message }) => ({ body: { contentType: "text", content: message } });

// setReaction and unsetReaction take Unicode, not the legacy names seen on reads.
const reactions = {
  like: "\u{1f44d}", heart: "\u2764", laugh: "\u{1f606}", surprised: "\u{1f62e}",
  sad: "\u{1f622}", angry: "\u{1f620}", clap: "\u{1f44f}", celebrate: "\u{1f389}",
};
const reaction = { reaction: choice(...Object.keys(reactions)) };
const reactionBody = ({ reaction }) => ({ reactionType: reactions[reaction] });

export default service({
  id: "teams", name: "Microsoft Teams", category: "Communication", base: graphBase,
  url: "https://learn.microsoft.com/graph/auth-v2-user", verify: "/me?$select=id",
  help: "Use a delegated Microsoft Graph work account token with User.Read. For reads, add Team.ReadBasic.All, Channel.ReadBasic.All, ChannelMessage.Read.All, Chat.ReadBasic (Chat.Read for messages) or TeamworkTag.Read as needed. " +
    "For sending and reactions use ChannelMessage.Send or ChatMessage.Send. Edits and recovery need ChannelMessage.ReadWrite or Chat.ReadWrite. Channel creation, channel edits and tag renames need Channel.Create, ChannelSettings.ReadWrite.All and TeamworkTag.ReadWrite respectively. Some scopes require admin consent.",
  description: "Browse teams, channels, chats and tags. Send plain-text messages and replies, react, edit and restore messages, and update channel details and group chat topics.",
}, [
  get("get_profile", "Find your own user ID for chat message deletion and recovery.", "/me?$select=id,displayName"),
  get("list_joined_teams", "List teams you belong to directly, excluding teams accessed only through shared channels.", "/me/joinedTeams"),
  get("get_team", "Read a team's name, description, creation time and archive status.", `${team}?$select=id,displayName,description,createdDateTime,isArchived`),
  get("get_primary_channel", "Find the team's primary channel even if it was renamed.", `${team}/primaryChannel${channelFields}`, {}, undefined, channelHeaders),
  get("list_channels", "List visible channels hosted by a team, optionally by channel type.", `${channels}${channelFields}`,
    { ...cursor, "channelType?": choice("standard", "private", "shared") }, ({ channelType, skipToken }) => ({
      $filter: channelType && `membershipType eq '${channelType}'`, $skiptoken: skipToken,
    }), channelHeaders),
  get("list_incoming_channels", "List channels shared with this team by other teams.", `${team}/incomingChannels${channelFields}`,
    cursor, ({ skipToken }) => ({ $skiptoken: skipToken }), channelHeaders),
  get("get_channel", "Read a channel's name, description, type and archive status.", `${channel}${channelFields}`, {}, undefined, channelHeaders),

  get("list_channel_messages", "Read top-level channel posts without their replies.", channelMessages, page, pageQuery),
  get("get_channel_message", "Read one channel post and its reactions.", channelMessage),
  get("list_channel_replies", "Read replies to one channel post by its messageId.", replies, page, pageQuery),
  get("get_channel_reply", "Read a single reply using the parent messageId and the replyId.", reply),

  get("list_chats", "List your chats in order of most recent message.", "/me/chats", page,
    args => ({ ...pageQuery(args), $orderby: "lastMessagePreview/createdDateTime desc" })),
  get("get_chat", "Inspect a chat's type, topic and your read position.", chat),
  get("list_chat_members", "Check who is in a chat before sending a message.", `${chat}/members`),
  get("list_chat_messages", "Read chat messages newest first, optionally before a UTC time.", chatMessages, { ...page, "before?": before },
    args => ({ ...pageQuery(args), $orderby: "createdDateTime desc", $filter: args.before && `createdDateTime lt ${args.before}` })),
  get("get_chat_message", "Read one chat message and its reactions.", chatMessage),
  get("list_pinned_chat_messages", "Read the messages pinned in one chat.", `${chat}/pinnedMessages?$expand=message`),

  get("list_team_tags", "List team tags and their member counts.", tags, page, pageQuery),
  get("get_team_tag", "Inspect one team tag by ID.", tag),
  get("list_team_tag_members", "See who is assigned to a team tag.", `${tag}/members`, page, pageQuery),

  write("create_channel", "Create a standard channel visible to the whole team.", "POST", channels,
    { displayName: channelName, "description?": channelDescription },
    ({ displayName, description }) => ({ displayName, description, membershipType: "standard" })),
  write("update_channel", "Change a channel's name, description or both.", "PATCH", channel, {
    changes: { ...object({ "displayName?": channelName, "description?": channelDescription }), minProperties: 1, examples: [{ displayName: "Project updates" }] },
  }, ({ changes }) => changes),

  write("send_channel_message", "Post a new plain-text message to a channel.", "POST", channelMessages, message, messageBody),
  write("reply_to_channel_message", "Reply in plain text to a top-level channel post.", "POST", replies, message, messageBody),
  write("edit_channel_message", "Replace the body of your channel post with plain text.", "PATCH", channelMessage, message, messageBody),
  write("edit_channel_reply", "Replace the body of your channel reply with plain text.", "PATCH", reply, message, messageBody),
  write("soft_delete_channel_message", "Soft-delete one of your channel posts.", "POST", `${channelMessage}/softDelete`),
  write("restore_channel_message", "Undo the soft deletion of your channel post.", "POST", `${channelMessage}/undoSoftDelete`),
  write("soft_delete_channel_reply", "Soft-delete one of your replies to a channel post.", "POST", `${reply}/softDelete`),
  write("restore_channel_reply", "Undo the soft deletion of your channel reply.", "POST", `${reply}/undoSoftDelete`),
  write("set_channel_message_reaction", "React to a top-level channel post.", "POST", `${channelMessage}/setReaction`, reaction, reactionBody),
  write("unset_channel_message_reaction", "Remove your chosen reaction from a channel post.", "POST", `${channelMessage}/unsetReaction`, reaction, reactionBody),
  write("set_channel_reply_reaction", "React to a reply in a channel thread.", "POST", `${reply}/setReaction`, reaction, reactionBody),
  write("unset_channel_reply_reaction", "Remove your chosen reaction from a channel reply.", "POST", `${reply}/unsetReaction`, reaction, reactionBody),

  write("set_chat_topic", "Rename an existing group chat, not a meeting or one-on-one chat.", "PATCH", chat, {
    topic: { ...text("Group chat title without colons", 250), pattern: "^(?=.*\\S)[^:<>`\\x00-\\x1f\\x7f]+$", examples: ["Project planning"] },
  }),
  write("send_chat_message", "Send a plain-text message to an existing chat.", "POST", chatMessages, message, messageBody),
  write("reply_to_chat_message", "Reply in plain text quoting one message from the same chat.", "POST", `${chatMessages}/replyWithQuote`,
    { messageId: graphId, ...message }, args => ({ messageIds: [args.messageId], replyMessage: messageBody(args) })),
  write("edit_chat_message", "Replace the body of your chat message with plain text.", "PATCH", chatMessage, message, messageBody),
  write("soft_delete_chat_message", "Soft-delete your chat message. Use your own userId from get_profile.", "POST", `/users/{userId}${chatMessage}/softDelete`),
  write("restore_chat_message", "Restore your soft-deleted chat message. Use your own userId from get_profile.", "POST", `/users/{userId}${chatMessage}/undoSoftDelete`),
  write("set_chat_message_reaction", "React to a message in a chat.", "POST", `${chatMessage}/setReaction`, reaction, reactionBody),
  write("unset_chat_message_reaction", "Remove your chosen reaction from a chat message.", "POST", `${chatMessage}/unsetReaction`, reaction, reactionBody),

  write("rename_team_tag", "Rename a team tag without changing its members.", "PATCH", tag, { displayName: plainText("Tag name", 40) }),
]);
