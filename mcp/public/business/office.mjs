import { bearer, bool, choice, get, graphBase, graphId, id, int, list, object, readPost, service, text, write } from "./operations.mjs";
import outlook from "./outlook.mjs";
import productivity from "./productivity.mjs";
import files from "./microsoft-files.mjs";

const query = text("Search terms", 400);
const cursor = text("Pagination value from the previous page, not a URL", 4096);
const offset = int(0, 1_000_000);
const limit = int(1, 50);
const name = text("Name", 255);
const title = text("Title", 255);
const comment = text("Comment text", 2000);
const email = { ...text("Email address", 254), pattern: "^[^\\s<>@,;]+@[^\\s<>@,;]+\\.[^\\s<>@,;]+$", examples: ["guest@example.com"] };
const timeZone = { ...text("IANA time zone", 80), pattern: "^(UTC|[A-Za-z_]+(/[A-Za-z0-9_+-]+){1,2})$", examples: ["Europe/Paris"] };
const utc = {
  ...text("UTC date and time, YYYY-MM-DDTHH:mm:ssZ", 20), examples: ["2030-06-04T14:00:00Z"],
  pattern: "^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])T([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\dZ$",
};
const minutesAfter = (start, minutes) => new Date(Date.parse(start) + minutes * 60_000).toISOString();
const week = { start: utc, "days?": int(1, 7) };
const fileName = { ...text("File or folder name, not a path", 255), pattern: "^(?!\\.{1,2}$)[^/\\\\:\\x00-\\x1f]+$", examples: ["Reports"] };
const cellValue = {
  description: "A single text, number or checkbox value", examples: ["Ready"],
  anyOf: [text("Cell text", 2000), { type: "number", minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER }, bool],
};

// Miro and Coda accept rich text. Keep user-supplied prose out of markup and embeds.
const html = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replace(/\r?\n/g, "<br>");

const lucidPage = { "pageSize?": limit, "pageToken?": cursor };
const lucidSearch = { product: ["lucidchart"], excludeTrashed: true };
const lucidchart = service({
  id: "lucidchart", name: "Lucidchart", category: "Design", base: "https://api.lucid.co/v1",
  url: "https://developer.lucid.co/reference/searchdocuments",
  help: "Use a Lucid API key with DocumentReadonly or OAuth with lucidchart.document.content:readonly. Add FolderReadonly or folder:readonly for folders, and Documents: Edit or lucidchart.document.content for changes.",
  description: "Find diagrams, inspect shapes and discussions, create or copy documents, and comment on designs.",
  headers: { ...bearer, "Lucid-Api-Version": "1" }, verify: { path: "/documents/search?pageSize=1", body: lucidSearch },
}, [
  readPost("search_documents", "Search diagram titles and contents, optionally by modification time.", "/documents/search?pageSize=20",
    { query, "lastModifiedAfter?": utc, "lastModifiedBefore?": utc }, ({ query, ...dates }) => ({ ...lucidSearch, keywords: query, ...dates })),
  get("get_document", "Inspect document metadata by ID.", "/documents/{documentId}"),
  get("get_contents", "Read pages and shapes in a diagram.", "/documents/{documentId}/contents"),
  readPost("search_folders", "Find accessible folders by keyword.", "/folders/search?pageSize=20", { query }, ({ query }) => ({ keywords: query })),
  get("list_folder_contents", "Browse a folder by ID or use root for the top level.", "/folders/{folderId}/contents?pageSize=25", {
    ...lucidPage, "filter?": choice("type=folder"),
  }),
  get("list_threads", "Review open and closed discussion threads.", "/documents/{documentId}/threads?pageSize=25", lucidPage),
  get("list_comments", "Read one thread's comments and authors.", "/documents/{documentId}/threads/{threadId}/comments?pageSize=25", lucidPage),
  write("create_document", "Create a blank Lucidchart diagram, optionally in a parent folder.", "POST", "/documents",
    { title, "parent?": int() }, args => ({ product: "lucidchart", ...args })),
  write("copy_document", "Copy a diagram by source document ID, optionally into a folder.", "POST", "/documents/copy",
    { documentId: id, title, "parent?": int() }, ({ documentId, ...args }) => ({ template: documentId, ...args })),
  write("rename_document", "Rename a diagram without changing its contents.", "PATCH", "/documents/{documentId}", { title }),
  write("start_thread", "Comment on an initialized diagram or a specific shape.", "POST", "/documents/{documentId}/threads", { comment, "shapeId?": id }),
  write("reply_to_thread", "Reply to a discussion on a diagram.", "POST", "/documents/{documentId}/threads/{threadId}/comments", { comment }),
]);

const board = "/boards/{boardId}";
const position = object({ x: int(-1_000_000, 1_000_000), y: int(-1_000_000, 1_000_000) });
const noteText = text("Plain text", 2000);
const miro = service({
  id: "miro", name: "Miro", category: "Design", base: "https://api.miro.com/v2",
  url: "https://developers.miro.com/docs/getting-started", verify: "/boards?limit=1",
  help: "Use a team access token with boards:read to browse boards and boards:write to create or change boards and items.",
  description: "Explore boards, frames, items and tags. Add notes, cards and shapes, connect ideas, and organize the canvas.",
}, [
  get("search_boards", "Find whiteboards by title, team or owner.", "/boards?limit=20", {
    query, "team_id?": id, "owner?": id, "offset?": offset, "sort?": choice("last_modified", "last_created", "alphabetically"),
  }),
  get("list_items", "Read items on a board or within a frame.", `${board}/items?limit=50`, {
    "cursor?": cursor, "parent_item_id?": id, "type?": choice("text", "shape", "sticky_note", "image", "document", "card", "app_card", "frame"),
  }),
  get("get_board", "Inspect a board's details.", board),
  get("get_item", "Inspect an item's content, style and position.", `${board}/items/{itemId}`),
  get("list_connectors", "Trace connections between board items.", `${board}/connectors?limit=25`, { "cursor?": cursor }),
  get("get_connector", "Inspect a connector's endpoints and captions.", `${board}/connectors/{connectorId}`),
  get("list_tags", "List a board's color-coded tags.", `${board}/tags?limit=25`, { "offset?": offset }),
  get("list_item_tags", "Check the tags on one board item.", `${board}/items/{itemId}/tags`),
  get("list_tagged_items", "Find board items with a specific tag.", `${board}/items?limit=25`, { tag_id: id, "offset?": offset }),
  get("list_members", "List board members.", `${board}/members?limit=25`, { "offset?": offset }),
  write("create_board", "Create a whiteboard in the connected team.", "POST", "/boards", { name, "description?": text("Board description", 1000) }),
  write("create_sticky_note", "Place a sticky note on a board.", "POST", `${board}/sticky_notes`,
    { content: noteText, "position?": position }, ({ content, position }) => ({ data: { content: html(content) }, position })),
  write("update_sticky_note", "Replace the text of a sticky note.", "PATCH", `${board}/sticky_notes/{itemId}`,
    { content: noteText }, ({ content }) => ({ data: { content: html(content) } })),
  write("create_card", "Create a card with an optional description.", "POST", `${board}/cards`,
    { title, "description?": noteText, "position?": position }, ({ title, description, position }) => ({ data: { title: html(title), description: description && html(description) }, position })),
  write("create_shape", "Add a labeled shape to a board.", "POST", `${board}/shapes`,
    { shape: choice("rectangle", "round_rectangle", "circle", "triangle", "rhombus"), content: noteText, "position?": position },
    ({ shape, content, position }) => ({ data: { shape, content: html(content) }, position })),
  write("create_frame", "Place a named frame of the specified size.", "POST", `${board}/frames`,
    { title, width: int(100, 10000), height: int(100, 10000), "position?": position },
    ({ title, width, height, position }) => ({ data: { title }, geometry: { width, height }, position })),
  write("move_item", "Move an item to new canvas coordinates.", "PATCH", `${board}/items/{itemId}`, { position }),
  write("create_connector", "Connect two items on the board.", "POST", `${board}/connectors`,
    { startItemId: id, endItemId: id, "shape?": choice("straight", "elbowed", "curved") },
    ({ startItemId, endItemId, shape }) => ({ startItem: { id: startItemId }, endItem: { id: endItemId }, shape })),
  write("create_tag", "Create a board tag.", "POST", `${board}/tags`, { title: text("Tag name", 40), "fillColor?": choice("red", "yellow", "green", "blue", "violet", "gray") }),
  write("attach_tag", "Tag a sticky note or card.", "POST", `${board}/items/{itemId}`, { tagId: id }, () => undefined,
    { query: ({ tagId }) => ({ tag_id: tagId }) }),
]);

const graphPage = ({ skip }) => ({ $skip: skip });
const drivePage = ({ skipToken }) => ({ $skipToken: skipToken });
const mailPage = { "skip?": offset, "unreadOnly?": bool };
const messageQuery = ({ skip, unreadOnly }) => ({
  $top: 20, $select: "id,subject,from,receivedDateTime,bodyPreview", $skip: skip, $filter: unreadOnly ? "isRead eq false" : undefined,
});
const driveFields = "id,name,webUrl,lastModifiedDateTime";
const eventTime = { start: utc, durationMinutes: int(1, 1440) };
const eventDates = ({ start, durationMinutes }) => ({
  start: { dateTime: start.slice(0, 19), timeZone: "UTC" },
  end: { dateTime: minutesAfter(start, durationMinutes).slice(0, 19), timeZone: "UTC" },
});
const microsoft365 = service({
  id: "microsoft365", name: "Microsoft 365", category: "Productivity", base: graphBase,
  url: "https://learn.microsoft.com/graph/auth-v2-user", verify: "/me?$select=id",
  help: "Use a delegated work token with User.Read and only the Graph scopes needed for your workflows. Examples: Mail.Read, Mail.ReadWrite, Mail.Send, Contacts.ReadWrite, Calendars.ReadWrite, Tasks.ReadWrite, Files.ReadWrite (including Excel), Sites.ReadWrite.All. Graph, tenant and site permissions still apply. Renew expired tokens.",
  description: "Manage Outlook mail, contacts and meetings, plan tasks, work with OneDrive and SharePoint lists, and edit Excel workbooks.",
}, [
  get("list_messages", "Read recent Outlook message previews, optionally unread only.", "/me/messages", mailPage, messageQuery),
  get("list_events", "Review calendar events.", "/me/events?$top=20&$select=subject,start,end,location", { "skip?": offset }, graphPage),
  get("list_files", "List OneDrive root items.", `/me/drive/root/children?$top=30&$select=${driveFields}`, { "skipToken?": cursor }, drivePage),
  get("get_profile", "Check the connected Microsoft account.", "/me?$select=id,displayName,mail,userPrincipalName"),
  get("list_mail_folders", "Find mail folders and unread counts.", "/me/mailFolders?$top=30&$select=id,displayName,unreadItemCount,totalItemCount", { "skip?": offset }, graphPage),
  get("list_folder_messages", "Read previews from one mail folder, such as inbox or sentitems.", "/me/mailFolders/{folderId}/messages", mailPage, messageQuery),
  get("get_message", "Read one message as plain text without attachments.", "/me/messages/{messageId}?$select=id,subject,from,toRecipients,receivedDateTime,isRead,body",
    {}, undefined, { Prefer: 'outlook.body-content-type="text"' }),
  get("list_calendars", "Find calendars by name and ID.", "/me/calendars?$top=25&$select=id,name,isDefaultCalendar", { "skip?": offset }, graphPage),
  get("calendar_view", "Review a calendar's occurrences for up to seven days.", "/me/calendars/{calendarId}/calendarView",
    { ...week, "skip?": offset }, ({ start, days = 1, skip = 0 }) => ({ startDateTime: start, endDateTime: minutesAfter(start, days * 1440),
      $select: "id,subject,start,end,location,isCancelled", $top: 30, $skip: skip })),
  get("get_event", "Inspect event times, organizer and attendance.", "/me/events/{eventId}?$select=id,subject,start,end,location,organizer,attendees,isCancelled"),
  get("list_folder_items", "Browse one OneDrive folder.", `/me/drive/items/{itemId}/children?$top=30&$select=${driveFields},size,folder`, { "skipToken?": cursor }, drivePage),
  get("get_file", "Inspect OneDrive metadata without fetching content.", `/me/drive/items/{itemId}?$select=${driveFields},size,folder,file,parentReference`),
  write("create_draft", "Create a plain-text Outlook draft for one recipient without sending.", "POST", "/me/messages",
    { to: email, subject: text("Subject"), message: text("Draft text", 10000) },
    ({ to, subject, message }) => ({ subject, body: { contentType: "Text", content: message }, toRecipients: [{ emailAddress: { address: to } }] })),
  write("set_message_read", "Mark one message as read or unread.", "PATCH", "/me/messages/{messageId}", { isRead: bool }),
  write("move_message", "Move a message to another mail folder.", "POST", "/me/messages/{messageId}/move", { destinationId: graphId }),
  write("create_mail_folder", "Create a top-level mail folder.", "POST", "/me/mailFolders", { displayName: name }),
  write("create_event", "Add an appointment without invitees to the default calendar.", "POST", "/me/events",
    { subject: text("Event subject"), ...eventTime }, args => ({ subject: args.subject, ...eventDates(args) })),
  write("reschedule_event", "Change an event's time. Outlook may notify attendees.", "PATCH", "/me/events/{eventId}", eventTime, eventDates),
  write("create_folder", "Create a OneDrive subfolder without replacing an existing item.", "POST", `/me/drive/items/{parentId}/children?$select=${driveFields}`,
    { name: fileName }, ({ name }) => ({ name, folder: {}, "@microsoft.graph.conflictBehavior": "fail" })),
  write("rename_item", "Rename a OneDrive file or folder.", "PATCH", `/me/drive/items/{itemId}?$select=${driveFields}`, { name: fileName }),
  ...outlook, ...productivity, ...files,
]);

const airTable = "/{baseId}/{tableId}";
const airRecord = `${airTable}/{recordId}`;
const airFields = { fields: list(object({
  fieldId: { ...id, pattern: "^fld[A-Za-z0-9]{1,40}$", examples: ["fldAbcdef12345678"] }, value: cellValue,
}), 25) };
const airValues = ({ fields }) => ({ fields: Object.fromEntries(fields.map(({ fieldId, value }) => [fieldId, value])) });
const airtable = service({
  id: "airtable", name: "Airtable", category: "Productivity", base: "https://api.airtable.com/v0",
  url: "https://airtable.com/create/tokens", verify: "/meta/whoami",
  help: "Limit a personal token to selected bases. Use schema.bases:read, data.records:read and data.recordComments:read to browse; add data.records:write or data.recordComments:write for changes.",
  description: "Explore bases and table schemas, browse views, edit individual records and discuss them in comments.",
}, [
  get("list_bases", "Find accessible bases.", "/meta/bases", { "offset?": cursor }),
  get("list_tables", "Inspect table schemas, field IDs and views.", "/meta/bases/{baseId}/tables"),
  get("list_records", "Read 25 records at a time, optionally from a view.", `${airTable}?pageSize=25`, {
    "offset?": cursor, "view?": id, "returnFieldsByFieldId?": bool,
  }),
  get("get_record", "Inspect one record by ID.", airRecord, { "returnFieldsByFieldId?": bool }),
  get("list_comments", "Read a page of record comments.", `${airRecord}/comments?pageSize=25`, { "offset?": cursor }),
  get("get_identity", "Check the Airtable user ID and authorized scopes.", "/meta/whoami"),
  write("create_record", "Create one record using field IDs and simple values.", "POST", airTable, airFields, airValues),
  write("update_record", "Change only the specified fields on one record.", "PATCH", airRecord, airFields, airValues),
  write("add_comment", "Add a comment to a record.", "POST", `${airRecord}/comments`, { text: comment }),
  write("update_comment", "Edit your own record comment.", "PATCH", `${airRecord}/comments/{commentId}`, { text: comment }),
]);

const boxFields = "id,type,name,size,modified_at,parent,description";
const boxPage = { "offset?": int(0, 9999) };
const box = service({
  id: "box", name: "Box", category: "Productivity", base: "https://api.box.com/2.0",
  url: "https://developer.box.com/guides/authentication/", verify: "/users/me?fields=id",
  help: "Use a Box user access token with Read all files and folders stored in Box (root_readonly). Add Write all files and folders (root_readwrite) to organize content, comment or create tasks.",
  description: "Search files, inspect metadata and versions, organize folders, discuss documents and create review tasks.",
}, [
  get("search_files", "Search files and folders by keyword, optionally within a folder.", `/search?limit=20&fields=${boxFields}`,
    { query, ...boxPage, "type?": choice("file", "folder"), "ancestor_folder_ids?": id }),
  get("list_items", "Browse a folder by ID (0 for root).", `/folders/{folderId}/items?limit=25&fields=${boxFields}`, boxPage),
  get("get_file", "Inspect file metadata and current version.", `/files/{fileId}?fields=${boxFields},file_version,version_number`),
  get("get_folder", "Check a folder's description and location.", `/folders/{folderId}?fields=${boxFields},path_collection`),
  get("list_versions", "Review earlier versions of a file.", "/files/{fileId}/versions?limit=25", boxPage),
  get("list_comments", "Read comments on a file.", "/files/{fileId}/comments?limit=25", boxPage),
  get("get_comment", "Inspect one comment and its author.", "/comments/{commentId}"),
  get("get_task", "Review a file task's status, due date and assignments.", "/tasks/{taskId}"),
  write("create_folder", "Create a subfolder under a parent ID (0 for root).", "POST", `/folders?fields=${boxFields}`,
    { parentId: id, name: fileName }, ({ parentId, name }) => ({ parent: { id: parentId }, name })),
  write("rename_file", "Rename one file.", "PUT", `/files/{fileId}?fields=${boxFields}`, { name: fileName }),
  write("rename_folder", "Rename one folder.", "PUT", `/folders/{folderId}?fields=${boxFields}`, { name: fileName }),
  write("copy_file", "Copy a file to a destination folder, optionally under a new name.", "POST", `/files/{fileId}/copy?fields=${boxFields}`,
    { folderId: id, "name?": fileName }, ({ folderId, name }) => ({ parent: { id: folderId }, name })),
  write("add_comment", "Post a comment on a file.", "POST", "/comments",
    { fileId: id, message: comment }, ({ fileId, message }) => ({ item: { type: "file", id: fileId }, message })),
  write("reply_to_comment", "Reply to a file comment.", "POST", "/comments",
    { commentId: id, message: comment }, ({ commentId, message }) => ({ item: { type: "comment", id: commentId }, message })),
  write("update_comment", "Edit your own file comment.", "PUT", "/comments/{commentId}", { message: comment }),
  write("create_task", "Create an unassigned review or completion task on a file.", "POST", "/tasks",
    { fileId: id, action: choice("review", "complete"), message: text("Task instructions", 1000), "due_at?": utc },
    ({ fileId, ...task }) => ({ item: { type: "file", id: fileId }, ...task })),
]);

const calendlyBase = "https://api.calendly.com";
const scheduledEvent = "/scheduled_events/{eventId}";
const calendlyPage = { "page_token?": cursor, "status?": choice("active", "canceled") };
const calendlyWindow = (start, days = 1) => ({ start_time: start, end_time: minutesAfter(start, days * 1440) });
const calendly = service({
  id: "calendly", name: "Calendly", category: "Meetings", base: calendlyBase,
  url: "https://calendly.com/integrations/api_webhooks", verify: "/users/me",
  help: "Create a personal access token under API and webhooks. For OAuth, use users:read, scheduled_events:read, event_types:read and availability:read; add scheduled_events:write or event_types:write for changes.",
  description: "Find available times, review events and invitees, book or cancel meetings, record no-shows and manage event types.",
}, [
  get("get_profile", "Get your user ID from your profile URI.", "/users/me"),
  get("list_events", "Review scheduled meetings for a user UUID, optionally filtered by date or invitee.", `/scheduled_events?count=20&user=${calendlyBase}/users/{userId}`,
    { ...calendlyPage, "min_start_time?": utc, "max_start_time?": utc, "invitee_email?": email, "sort?": choice("start_time:asc", "start_time:desc") }),
  get("list_invitees", "Find event invitees by attendance status or email.", `${scheduledEvent}/invitees?count=20`, { ...calendlyPage, "email?": email }),
  get("get_event", "Inspect one scheduled meeting.", scheduledEvent),
  get("get_invitee", "Inspect one invitee and their answers.", `${scheduledEvent}/invitees/{inviteeId}`),
  get("get_no_show", "Check a no-show record by its UUID.", "/invitee_no_shows/{noShowId}"),
  get("list_event_types", "Browse a user's scheduling options.", `/event_types?count=20&user=${calendlyBase}/users/{userId}`, { "active?": bool, "page_token?": cursor }),
  get("get_event_type", "Read the duration and settings of an event type.", "/event_types/{eventTypeId}"),
  get("list_schedules", "Find a user's availability schedules.", `/user_availability_schedules?user=${calendlyBase}/users/{userId}`),
  get("get_schedule", "Read an availability schedule's time zone and rules.", "/user_availability_schedules/{scheduleId}"),
  get("list_available_times", "Find bookable times from a future UTC start for one to seven days.", "/event_type_available_times",
    { eventTypeId: id, ...week }, ({ eventTypeId, start, days }) => ({ event_type: `${calendlyBase}/event_types/${eventTypeId}`, ...calendlyWindow(start, days) })),
  get("list_busy_times", "Check when a user is unavailable for up to seven days.", "/user_busy_times",
    { userId: id, ...week }, ({ userId, start, days }) => ({ user: `${calendlyBase}/users/${userId}`, ...calendlyWindow(start, days) })),
  write("book_event", "Book one invitee into an available slot with standard notifications. For event types without extra required questions or location selection.", "POST", "/invitees",
    { eventTypeId: id, start_time: utc, invitee: object({ name, email, timezone: timeZone }) },
    ({ eventTypeId, start_time, invitee }) => ({ event_type: `${calendlyBase}/event_types/${eventTypeId}`, start_time, invitee })),
  write("cancel_event", "Cancel the scheduled meeting for all invitees with a reason.", "POST", `${scheduledEvent}/cancellation`, { reason: text("Cancellation reason") }),
  write("mark_no_show", "Mark one scheduled invitee as a no-show.", "POST", "/invitee_no_shows",
    { eventId: id, inviteeId: id }, ({ eventId, inviteeId }) => ({ invitee: `${calendlyBase}/scheduled_events/${eventId}/invitees/${inviteeId}` })),
  write("clear_no_show", "Remove an incorrect no-show mark by no-show UUID.", "DELETE", "/invitee_no_shows/{noShowId}", {}, () => undefined),
  write("rename_event_type", "Change the name displayed for an event type.", "PATCH", "/event_types/{eventTypeId}", { name }),
  write("set_event_type_active", "Enable or pause bookings for an event type.", "PATCH", "/event_types/{eventTypeId}", { active: bool }),
]);

const zoomPage = { "next_page_token?": cursor };
const registrants = { ...zoomPage, "status?": choice("pending", "approved", "denied"), "occurrence_id?": id };
const topic = { topic: text("Topic", 200), "agenda?": text("Agenda", 1000) };
const poll = {
  title: text("Poll title", 64), "anonymous?": bool,
  questions: list(object({ name: text("Question", 500), type: choice("single", "multiple"),
    answers: { ...list(text("Answer option", 255), 10), minItems: 2, examples: [["Yes", "No"]] } }), 10),
};
const zoom = service({
  id: "zoom", name: "Zoom", category: "Meetings", base: "https://api.zoom.us/v2",
  url: "https://developers.zoom.us/docs/integrations/oauth/", verify: "/users/me/meetings?page_size=1",
  help: "Use a user OAuth token with meeting:read and webinar:read (or granular list, registrant, participant and poll scopes). Add meeting:write or webinar:write for edits and polls. Webinars require a license.",
  description: "Review meetings, webinars, attendance and polls. Revise topics and times or add multiple-choice polls to existing sessions.",
}, [
  get("list_meetings", "Review upcoming meetings or filter by meeting type.", "/users/me/meetings?page_size=25",
    { ...zoomPage, "type?": choice("upcoming", "scheduled", "live") }, args => ({ type: "upcoming", ...args })),
  get("list_webinars", "List your webinars.", "/users/me/webinars?page_size=25", { ...zoomPage, "type?": choice("scheduled", "upcoming") }),
  get("list_meeting_registrants", "Review meeting registrations by status.", "/meetings/{meetingId}/registrants?page_size=25", registrants),
  get("list_webinar_registrants", "Review webinar registrations by status.", "/webinars/{webinarId}/registrants?page_size=25", registrants),
  get("list_past_participants", "Review attendance for a past meeting.", "/past_meetings/{meetingId}/participants?page_size=25", zoomPage),
  get("list_meeting_polls", "List the polls configured for one meeting.", "/meetings/{meetingId}/polls"),
  get("get_meeting_poll", "Read one meeting poll's questions and choices.", "/meetings/{meetingId}/polls/{pollId}"),
  get("list_webinar_polls", "List the polls configured for one webinar.", "/webinars/{webinarId}/polls"),
  get("get_webinar_poll", "Read one webinar poll's questions and choices.", "/webinars/{webinarId}/polls/{pollId}"),
  write("update_meeting", "Update a meeting's topic and optionally its agenda.", "PATCH", "/meetings/{meetingId}", topic),
  write("reschedule_meeting", "Change the UTC start and duration in minutes of a scheduled meeting.", "PATCH", "/meetings/{meetingId}", { start_time: utc, duration: int(1, 1440) }),
  write("update_webinar", "Update a webinar's topic and optionally its agenda.", "PATCH", "/webinars/{webinarId}", topic),
  write("reschedule_webinar", "Change the UTC start and duration in minutes of a scheduled webinar.", "PATCH", "/webinars/{webinarId}", { start_time: utc, duration: int(1, 1440) }),
  write("create_meeting_poll", "Add a single- or multiple-choice poll to a meeting.", "POST", "/meetings/{meetingId}/polls", poll),
  write("create_webinar_poll", "Add a single- or multiple-choice poll to a webinar.", "POST", "/webinars/{webinarId}/polls", poll),
]);

const doc = "/docs/{docId}";
const table = `${doc}/tables/{tableId}`;
const codaPage = { "pageToken?": cursor };
const codaCells = { cells: list(object({ column: { ...id, description: "Column ID" }, value: cellValue }), 25) };
const canvasContent = value => ({ format: "html", content: `<p>${html(value)}</p>` });
const coda = service({
  id: "coda", name: "Coda", category: "Productivity", base: "https://coda.io/apis/v1",
  url: "https://coda.io/account", verify: "/whoami",
  help: "Generate a token under API settings. Restrict it to selected docs and read-only access for browsing. Allow writes on editable docs for page and row changes; creating docs needs access to the destination.",
  description: "Search docs and read pages, comments and tables. Create docs and pages, append text, change rows and check queued edits.",
}, [
  get("search_docs", "Find documents by name or folder.", "/docs?limit=20", { query, ...codaPage, "folderId?": id, "isOwner?": bool, "isStarred?": bool }),
  get("list_tables", "Explore tables in a document.", `${doc}/tables?limit=30`, codaPage),
  get("list_rows", "Inspect rows in a table or view.", `${table}/rows?limit=20`, { ...codaPage, "sortBy?": choice("createdAt", "updatedAt"), "visibleOnly?": bool, "useColumnNames?": bool }),
  get("get_doc", "Inspect document metadata and workspace.", doc),
  get("list_pages", "Browse pages in a document.", `${doc}/pages?limit=25`, codaPage),
  get("get_page", "Inspect a page's title and position in the hierarchy.", `${doc}/pages/{pageId}`),
  get("get_page_content", "Read a page in batches of plain-text elements.", `${doc}/pages/{pageId}/content?limit=25`, codaPage),
  get("get_table", "Check table type and row count.", table),
  get("list_columns", "Find column IDs and data types.", `${table}/columns?limit=25`, { ...codaPage, "visibleOnly?": bool }),
  get("get_row", "Read one row by ID.", `${table}/rows/{rowId}`, { "useColumnNames?": bool }),
  get("find_rows", "Find rows matching one column's exact value.", `${table}/rows?limit=20`,
    { columnId: id, value: cellValue, ...codaPage }, ({ columnId, value, pageToken }) => pageToken ? { pageToken } : { query: `${columnId}:${JSON.stringify(value)}` }),
  get("list_formulas", "Review named formulas and calculated values.", `${doc}/formulas?limit=25`, codaPage),
  get("list_comments", "Find active or resolved discussions by page, table or row.", `${doc}/comments?limit=20`,
    { ...codaPage, "pageId?": id, "tableId?": id, "rowId?": id, "state?": choice("Active", "Resolved") }),
  get("get_mutation_status", "Check whether a queued edit was applied.", "/mutationStatus/{requestId}"),
  write("create_doc", "Create a blank document, optionally in a folder.", "POST", "/docs", { title, "folderId?": id }),
  write("rename_doc", "Rename a document.", "PATCH", doc, { title }),
  write("create_page", "Add a page, optionally under another page, with initial plain text.", "POST", `${doc}/pages`,
    { name, "parentPageId?": id, "content?": text("Page text", 8000) },
    ({ name, parentPageId, content }) => ({ name, parentPageId, pageContent: content && { type: "canvas", canvasContent: canvasContent(content) } })),
  write("append_page_text", "Append a paragraph without replacing existing content.", "PUT", `${doc}/pages/{pageId}`,
    { content: text("Text to append", 8000) }, ({ content }) => ({ contentUpdate: { insertionMode: "append", canvasContent: canvasContent(content) } })),
  write("insert_row", "Insert one row in a base table using column IDs.", "POST", `${table}/rows?disableParsing=true`, codaCells, ({ cells }) => ({ rows: [{ cells }] })),
  write("update_row", "Change specified cells of one row using column IDs.", "PUT", `${table}/rows/{rowId}?disableParsing=true`, codaCells, ({ cells }) => ({ row: { cells } })),
]);

// Dropbox paths are RPC data, never URL paths. Only folder listings may default to root.
const dropboxPath = {
  ...text("Absolute path inside Dropbox, such as /Projects/Plan.txt", 1024), examples: ["/Projects/Plan.txt"],
  pattern: "^(/(?!\\.{1,2}(/|$))[^/\\\\:\\x00-\\x1f]+)+$",
};
const revision = { ...text("File revision from list_revisions", 64), pattern: "^[0-9a-f]{9,64}$", examples: ["a1c10ce0dd78"] };
const relocation = { from_path: dropboxPath, to_path: dropboxPath };
const dropboxTag = { dropboxPath, tag_text: { ...text("Dropbox tag", 32), pattern: "^[A-Za-z0-9_ ]+$", examples: ["review"] } };
// `path` is reserved for local filesystem tools by the managed clients.
const dropboxBody = ({ dropboxPath, ...rest }) => ({ path: dropboxPath, ...rest });
const dropbox = service({
  id: "dropbox", name: "Dropbox", category: "Productivity", base: "https://api.dropboxapi.com/2",
  url: "https://www.dropbox.com/developers/apps", verify: { path: "/files/list_folder", body: { path: "", limit: 1 } },
  help: "Use a scoped Dropbox access token with files.metadata.read, plus account_info.read for account and space usage. Add files.metadata.write for tags or files.content.write for folder, copy, move and restore actions.",
  description: "Browse and search Dropbox metadata, inspect revisions and tags, organize files and restore versions without downloading content.",
}, [
  readPost("list_folder", "List one folder, omitting dropboxPath for the Dropbox root.", "/files/list_folder",
    { "dropboxPath?": dropboxPath, "limit?": limit, "include_deleted?": bool }, args => dropboxBody({ dropboxPath: "", limit: 25, ...args })),
  readPost("continue_folder", "Continue a folder listing with its cursor.", "/files/list_folder/continue", { cursor }),
  readPost("get_metadata", "Inspect one file or folder by Dropbox path.", "/files/get_metadata", { dropboxPath }, dropboxBody),
  readPost("search_files", "Search within Dropbox by keyword, optionally limited to filenames or a folder.", "/files/search_v2",
    { query, "dropboxPath?": dropboxPath, "filename_only?": bool, "max_results?": limit },
    ({ query, ...options }) => ({ query, options: dropboxBody({ max_results: 25, ...options }) })),
  readPost("continue_search", "Fetch the next page of a Dropbox search.", "/files/search/continue_v2", { cursor }),
  readPost("list_revisions", "Review previous file versions, optionally before a revision.", "/files/list_revisions",
    { dropboxPath, "before_rev?": revision, "limit?": limit }, dropboxBody),
  readPost("get_tags", "Read the tags on up to ten Dropbox paths.", "/files/tags/get", { paths: list(dropboxPath, 10) }),
  readPost("get_account", "Check the connected Dropbox account.", "/users/get_current_account", {}, () => undefined),
  readPost("get_space_usage", "Check storage usage and allocation.", "/users/get_space_usage", {}, () => undefined),
  write("create_folder", "Create a Dropbox folder at a new path.", "POST", "/files/create_folder_v2", { dropboxPath }, dropboxBody),
  write("copy_item", "Copy a file or folder to a new Dropbox path without overwriting.", "POST", "/files/copy_v2", relocation),
  write("move_item", "Move or rename a file or folder within Dropbox.", "POST", "/files/move_v2", relocation),
  write("add_tag", "Add a tag to a file or folder.", "POST", "/files/tags/add", dropboxTag, dropboxBody),
  write("remove_tag", "Remove a tag from a file or folder.", "POST", "/files/tags/remove", dropboxTag, dropboxBody),
  write("restore_file", "Replace the current file with a specified earlier revision.", "POST", "/files/restore", { dropboxPath, rev: revision }, dropboxBody),
]);

const design = "/designs/{designId}";
const canvaPage = { "continuation?": cursor, "limit?": limit };
const canvaSearch = { ...canvaPage, "query?": text("Search by title", 255), "ownership?": choice("any", "owned", "shared"),
  "sort_by?": choice("relevance", "modified_descending", "modified_ascending", "title_descending", "title_ascending") };
const canva = service({
  id: "canva", name: "Canva", category: "Design", base: "https://api.canva.com/rest/v1",
  url: "https://www.canva.com/developers/integrations", verify: "/users/me",
  help: "Use a Canva Connect OAuth token with design:meta:read, folder:read, asset:read, comment:read or brandtemplate:meta:read. Add design:content:write, folder:write, asset:write or comment:write for the changes you need.",
  description: "Find designs, templates and assets, organize folders, start preset designs and discuss work in comment threads.",
}, [
  get("get_user", "Check the connected Canva user and team IDs.", "/users/me"),
  get("list_designs", "Browse or search designs by title and ownership.", "/designs", canvaSearch),
  get("get_design", "Inspect design metadata, owner and page count.", design),
  get("get_folder", "Inspect a Canva folder by ID.", "/folders/{folderId}"),
  get("list_folder_items", "Browse designs, images and folders. Use root for Projects.", "/folders/{folderId}/items", {
    ...canvaPage, "item_types?": choice("design", "folder", "image", "brand_template"), "sort_by?": choice("created_descending", "modified_descending", "title_ascending"),
  }),
  get("get_asset", "Inspect an uploaded asset's name and tags.", "/assets/{assetId}"),
  get("list_brand_templates", "Search accessible brand templates, optionally those with fillable data.", "/brand-templates",
    { ...canvaSearch, "dataset?": choice("any", "non_empty") }),
  get("get_brand_template", "Inspect metadata for one brand template.", "/brand-templates/{brandTemplateId}"),
  get("get_comment_thread", "Read a design comment thread by ID.", `${design}/comments/{threadId}`),
  get("list_replies", "Read a page of replies to a design comment.", `${design}/comments/{threadId}/replies`, canvaPage),
  write("create_design", "Create a new preset design with an optional existing image asset.", "POST", "/designs",
    { title, preset: choice("doc", "presentation", "whiteboard"), "asset_id?": id },
    ({ preset, title, asset_id }) => ({ type: "type_and_asset", design_type: { type: "preset", name: preset }, title, asset_id })),
  write("create_folder", "Create a subfolder. Use root for Projects or uploads for Uploads.", "POST", "/folders", { parent_folder_id: id, name }),
  write("rename_folder", "Rename a Canva folder.", "PATCH", "/folders/{folderId}", { name }),
  write("move_item", "Move an existing Canva item into a folder.", "POST", "/folders/move", { item_id: id, to_folder_id: id }),
  write("rename_asset", "Rename an uploaded asset.", "PATCH", "/assets/{assetId}", { name: text("Asset name", 50) }),
  write("replace_asset_tags", "Replace an asset's current tags.", "PATCH", "/assets/{assetId}", { tags: list(text("Asset tag", 50), 20) }),
  write("add_comment", "Start a comment thread on a design.", "POST", `${design}/comments`, { message_plaintext: comment }),
  write("reply_to_comment", "Post a plain-text reply to a design comment.", "POST", `${design}/comments/{threadId}/replies`, { message_plaintext: comment }),
]);

const sheet = "/sheets/{sheetId}";
const row = `${sheet}/rows/{rowId}`;
const sheetPage = { "page?": int(1, 100000), "pageSize?": limit };
const sheetCells = { cells: list(object({ columnId: int(), value: cellValue }), 25) };
const discussion = ({ text }) => ({ comment: { text } });
const smartsheet = service({
  id: "smartsheet", name: "Smartsheet", category: "Productivity", base: "https://api.smartsheet.com/2.0",
  url: "https://developers.smartsheet.com/api/smartsheet/guides/basics/authentication", verify: "/users/me",
  headers: { ...bearer, "smartsheet-integration-source": "AI,FlatClaw,Business-MCP" },
  help: "Use a US Business or Enterprise access token from Personal Settings > API Access, or OAuth with READ_SHEETS for browsing and WRITE_SHEETS for row and comment changes.",
  description: "Browse workspaces and sheets, inspect rows and cell history, update selected cells and follow discussions.",
}, [
  get("list_workspaces", "List accessible workspaces using the continuation key.", "/workspaces?maxItems=100", { "lastKey?": cursor }),
  get("list_sheets", "Browse sheets, optionally modified since a UTC time.", "/sheets?pageSize=25", { ...sheetPage, "modifiedSince?": utc }),
  get("get_sheet", "Read a page of rows, optionally limited to those modified since a UTC time.", `${sheet}?pageSize=20`, { ...sheetPage, "rowsModifiedSince?": utc }),
  get("list_columns", "Find column IDs and types for a sheet.", `${sheet}/columns?pageSize=25`, sheetPage),
  get("get_column", "Inspect one column's type and options.", `${sheet}/columns/{columnId}`),
  get("get_row", "Read a single row's cell values.", row),
  get("get_cell_history", "Review earlier values of a single cell.", `${row}/columns/{columnId}/history?pageSize=25`, sheetPage),
  get("list_discussions", "List discussions on a sheet.", `${sheet}/discussions?pageSize=25`, sheetPage),
  get("list_row_discussions", "List discussions attached to one row.", `${row}/discussions?pageSize=25`, sheetPage),
  get("get_discussion", "Read a discussion and its comments.", `${sheet}/discussions/{discussionId}`),
  write("add_row", "Append one row using numeric column IDs and simple values.", "POST", `${sheet}/rows`, sheetCells,
    ({ cells }) => [{ toBottom: true, cells }]),
  write("update_row", "Change only the specified cells in one row.", "PUT", `${sheet}/rows`, { rowId: int(), ...sheetCells },
    ({ rowId, cells }) => [{ id: rowId, cells }]),
  write("start_discussion", "Start a discussion on a sheet.", "POST", `${sheet}/discussions`, { text: comment }, discussion),
  write("comment_on_row", "Start a discussion attached to a particular row.", "POST", `${row}/discussions`, { text: comment }, discussion),
  write("reply_to_discussion", "Post a comment to an existing sheet or row discussion.", "POST", `${sheet}/discussions/{discussionId}/comments`, { text: comment }),
]);

const survey = "/surveys/{surveyId}";
const surveyPage = `${survey}/pages/{pageId}`;
const questions = `${surveyPage}/questions`;
const surveyPaging = { "page?": int(1, 100000), "per_page?": limit };
const surveySorting = { ...surveyPaging, "sort_order?": choice("ASC", "DESC") };
const heading = text("Question text", 500);
const surveymonkey = service({
  id: "surveymonkey", name: "SurveyMonkey", category: "Marketing", base: "https://api.surveymonkey.com/v3",
  url: "https://developer.surveymonkey.com/apps/", verify: "/surveys?per_page=1",
  help: "Use a US app access token with surveys_read, collectors_read and responses_read as needed. Answers and summaries require responses_read_detail and an eligible plan. Add surveys_write to build or edit surveys.",
  description: "Find surveys, review questions and responses, inspect answer counts and build new surveys, pages and questions.",
}, [
  get("list_surveys", "Find surveys by title with response and question counts.", "/surveys?include=response_count,question_count,date_modified",
    { ...surveySorting, "title?": title, "sort_by?": choice("title", "date_modified", "num_responses") }),
  get("list_folders", "Browse survey folders and survey counts.", "/survey_folders", surveyPaging),
  get("get_survey", "Read survey metadata by ID.", survey),
  get("list_pages", "Browse the pages of a survey.", `${survey}/pages`, surveyPaging),
  get("get_page", "Inspect one page's title, description and position.", surveyPage),
  get("list_questions", "Browse questions on a survey page.", questions, surveyPaging),
  get("get_question", "Read question text, type and answer choices.", `${questions}/{questionId}`),
  get("list_collectors", "Review collection channels and response counts by name.", `${survey}/collectors?include=type,status,response_count`,
    { ...surveySorting, "name?": name, "sort_by?": choice("id", "date_modified", "type", "status", "name") }),
  get("list_responses", "List survey response IDs, optionally filtered by completion status.", `${survey}/responses`,
    { ...surveyPaging, "status?": choice("completed", "partial", "overquota", "disqualified") }),
  get("get_response", "Read one response and its answers.", `${survey}/responses/{responseId}/details`),
  get("get_question_rollup", "Summarize response counts for a single question.", `${questions}/{questionId}/rollups`),
  write("create_survey", "Create a new survey, optionally in a folder.", "POST", "/surveys", { title, "folder_id?": id }),
  write("copy_survey", "Copy an existing survey's pages and questions to a new survey.", "POST", "/surveys", { title, from_survey_id: id }),
  write("rename_survey", "Update the survey title.", "PATCH", survey, { title }),
  write("create_folder", "Create a survey folder.", "POST", "/survey_folders", { title }),
  write("create_page", "Add a survey page with an optional description.", "POST", `${survey}/pages`, { title, "description?": text("Page description", 1000) }),
  write("update_page", "Change a page's title and optionally its description.", "PATCH", surveyPage, { title, "description?": text("Page description", 1000) }),
  write("add_text_question", "Add an open-ended single-line or essay question.", "POST", questions,
    { heading, subtype: choice("single", "essay") }, ({ heading, subtype }) => ({ headings: [{ heading }], family: "open_ended", subtype })),
  write("add_choice_question", "Add a single-choice question with two to twenty options.", "POST", questions,
    { heading, choices: { ...list(text("Choice", 255), 20), minItems: 2, examples: [["Yes", "No"]] } },
    ({ heading, choices }) => ({ headings: [{ heading }], family: "single_choice", subtype: "vertical", answers: { choices: choices.map(text => ({ text })) } })),
]);

// Cal.com versions its v2 resources separately, including the booking list itself.
const booking = "/bookings/{bookingUid}";
const bookingHeaders = { "cal-api-version": "2026-02-25" };
const eventTypeHeaders = { "cal-api-version": "2026-06-12" };
const scheduleHeaders = { "cal-api-version": "2024-06-11" };
const calcom = service({
  id: "calcom", name: "Cal.com", category: "Meetings", base: "https://api.cal.com/v2",
  url: "https://cal.com/docs/api-reference/v2/introduction", verify: "/me",
  help: "Use a Cal.com API key from Settings > Security or an OAuth token with PROFILE_READ, BOOKING_READ, EVENT_TYPE_READ and SCHEDULE_READ. Add BOOKING_WRITE or EVENT_TYPE_WRITE for changes.",
  description: "Check schedules and free slots, manage bookings through confirmation or cancellation, and create or revise event types.",
}, [
  get("get_profile", "Check the connected Cal.com account and time zone.", "/me"),
  get("list_bookings", "Review bookings by status, time, attendee or event type. Continue with pagination.nextCursor.", "/bookings", {
    "status?": choice("upcoming", "recurring", "past", "cancelled", "unconfirmed"), "afterStart?": utc, "beforeEnd?": utc,
    "attendeeEmail?": email, "eventTypeId?": id, "cursor?": cursor, "limit?": limit,
  }, undefined, { "cal-api-version": "2026-05-01" }),
  get("get_booking", "Read a booking by its UID.", booking, {}, undefined, bookingHeaders),
  get("list_event_types", "Review your event types in creation order.", "/event-types", { "sortCreatedAt?": choice("asc", "desc") }, undefined, eventTypeHeaders),
  get("get_event_type", "Inspect an event type's duration and booking settings.", "/event-types/{eventTypeId}", {}, undefined, eventTypeHeaders),
  get("list_slots", "Find available slots for one event type over one to seven days.", "/slots",
    { eventTypeId: id, ...week }, ({ eventTypeId, start, days = 1 }) => ({ eventTypeId, start, end: minutesAfter(start, days * 1440) }),
    { "cal-api-version": "2024-09-04" }),
  get("get_default_schedule", "Inspect your default availability schedule.", "/schedules/default", {}, undefined, scheduleHeaders),
  get("get_schedule", "Inspect a schedule and its exceptions by ID.", "/schedules/{scheduleId}", {}, undefined, scheduleHeaders),
  write("create_booking", "Book one attendee into an open slot. Use a standard event type without custom required fields.", "POST", "/bookings",
    { eventTypeId: int(), start: utc, attendee: object({ name, email, timeZone }) }, undefined, { headers: bookingHeaders }),
  write("reschedule_booking", "Move a standard booking to a new UTC start.", "POST", `${booking}/reschedule`,
    { start: utc, "reschedulingReason?": text("Reason for the change") }, undefined, { headers: bookingHeaders }),
  write("confirm_booking", "Confirm a pending booking as its organizer.", "POST", `${booking}/confirm`, {}, () => undefined, { headers: bookingHeaders }),
  write("decline_booking", "Decline a pending booking with a reason.", "POST", `${booking}/decline`, { reason: text("Reason to decline") }, undefined, { headers: bookingHeaders }),
  write("cancel_booking", "Cancel a booking and notify attendees. A recurring series UID cancels the series.", "POST", `${booking}/cancel`,
    { cancellationReason: text("Cancellation reason") }, undefined, { headers: bookingHeaders }),
  write("create_event_type", "Create a personal event type with a duration and booking slug.", "POST", "/event-types", {
    title, lengthInMinutes: int(1, 1440), slug: { ...text("Lowercase booking slug", 80), pattern: "^[a-z0-9]+(-[a-z0-9]+)*$", examples: ["team-review"] },
  }, undefined, { headers: eventTypeHeaders }),
  write("update_event_type", "Update the title and optionally the duration or notice period in minutes.", "PATCH", "/event-types/{eventTypeId}",
    { title, "lengthInMinutes?": int(1, 1440), "minimumBookingNotice?": int(0, 43200) }, undefined, { headers: eventTypeHeaders }),
]);

export default [lucidchart, miro, microsoft365, airtable, box, calendly, zoom, coda, dropbox, canva, smartsheet, surveymonkey, calcom];
