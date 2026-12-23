import { bool, choice, get, graphId, int, list, readPost, text, write } from "./operations.mjs";

const skipToken = { ...text("Opaque nextSkipToken from the previous page, not a URL", 4096),
  pattern: "^(?![A-Za-z][\\w+.-]*://)\\S+$", examples: ["AQEBZA=="] };
const page = { "skip?": int(0, 1_000_000), "skipToken?": skipToken };
const paging = ({ skip, skipToken }) => skipToken ? { $skipToken: skipToken } : { $skip: skip };
const name = text("Display name", 255);
const email = {
  ...text("One email address, without a display name or distribution list", 254), examples: ["guest@example.com"],
  pattern: "^(?=.{1,64}@)[A-Za-z0-9_+'%-]+(?:\\.[A-Za-z0-9_+'%-]+)*@" +
    "(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+[A-Za-z]{2,63}$",
};
const category = text("Outlook category display name", 255);
const categories = { ...list(category, 10), uniqueItems: true, description: "Complete set of category names for this item" };
const categoryColor = choice(...Array.from({ length: 25 }, (_, i) => `preset${i}`));

const contactFolder = "/me/contactFolders/{folderId}";
const contactFolders = "?$top=30&$select=id,displayName,parentFolderId";
const contactFields = "id,displayName,givenName,surname,emailAddresses,mobilePhone,companyName,jobTitle,categories";
const contactQuery = ({ email, ...args }) => ({
  ...paging(args), $top: 25, $select: contactFields,
  $filter: email && `emailAddresses/any(a:a/address eq '${email.replaceAll("'", "''")}')`,
});
const contact = {
  displayName: name, "givenName?": text("Given name", 100), "surname?": text("Family name", 100),
  "mobilePhone?": text("Mobile phone", 64), "companyName?": text("Company", 255), "jobTitle?": text("Job title", 255),
  "categories?": categories,
};
const newContact = ({ folderId, email, ...details }) => ({ ...details, emailAddresses: [{ address: email, name: details.displayName }] });

const mailFolder = "/me/mailFolders/{folderId}";
const folderFields = "id,displayName,parentFolderId,childFolderCount,unreadItemCount,totalItemCount";
const attachments = "/attachments?$top=20&$select=id,name,contentType,size,isInline,lastModifiedDateTime";
const mail = "/me/messages/{messageId}";
const subject = { ...text("Subject", 255), pattern: "^(?=.*\\S)[^\\x00-\\x1f\\x7f\\u2028\\u2029]+$", examples: ["Review"] };
const message = { ...text("Plain-text message", 10000), pattern: "\\S", examples: ["Please review the notes."] };
const plainText = content => ({ contentType: "Text", content });
const mailContent = ({ to, subject, message }) => ({
  subject, body: plainText(message), toRecipients: to ? [{ emailAddress: { address: to } }] : undefined,
});

const calendar = "/me/calendars/{calendarId}";
const event = "/me/events/{eventId}";
const utc = {
  ...text("UTC date and time, YYYY-MM-DDTHH:mm:ssZ", 20), examples: ["2030-06-04T14:00:00Z"],
  pattern: "^[12]\\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])T([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\dZ$",
};
const week = { start: utc, "days?": int(1, 7) };
const meetingTime = { start: utc, durationMinutes: int(1, 1440) };
function minutesAfter(start, minutes = 0) {
  const date = new Date(start);
  // Date normalizes impossible inputs such as February 30 into another month.
  if (date.toISOString().slice(0, 10) !== start.slice(0, 10)) throw new RangeError("Invalid calendar date");
  date.setUTCMinutes(date.getUTCMinutes() + minutes);
  return date.toISOString();
}
const dateTime = (start, minutes) => ({ dateTime: minutesAfter(start, minutes).slice(0, 19), timeZone: "UTC" });
const timeSlot = (start, minutes) => ({ start: dateTime(start), end: dateTime(start, minutes) });
const attendees = address => [{ emailAddress: { address }, type: "required" }];
const comment = { ...text("Plain-text reply to the organizer", 1000), pattern: "^[^<>]+$", examples: ["Thank you."] };
const rsvp = { sendResponse: { ...bool, description: "Send the RSVP to the organizer" }, "comment?": comment };

export default [
  get("list_contacts", "Browse default Outlook contacts, optionally by exact email address.", "/me/contacts",
    { ...page, "email?": email }, contactQuery),
  get("get_contact", "Look up a contact's addresses, phones, work details and categories.",
    `/me/contacts/{contactId}?$select=${contactFields},businessPhones,homePhones,department,officeLocation,parentFolderId`),
  get("list_contact_folders", "List top-level Outlook contact folders.", `/me/contactFolders${contactFolders}`, page, paging),
  get("list_contact_subfolders", "Browse the child folders of one contact folder.", `${contactFolder}/childFolders${contactFolders}`, page, paging),
  get("list_folder_contacts", "Find contacts in one contact folder, optionally by exact email address.", `${contactFolder}/contacts`,
    { ...page, "email?": email }, contactQuery),
  write("create_contact", "Save a contact in the default Contacts folder.", "POST", "/me/contacts", { ...contact, email }, newContact),
  write("create_folder_contact", "Save a contact in a specific contact folder.", "POST", `${contactFolder}/contacts`, { ...contact, email }, newContact),
  write("update_contact", "Update one contact without replacing email addresses. Include the current display name to keep it.",
    "PATCH", "/me/contacts/{contactId}", contact),
  write("create_contact_folder", "Create a top-level Outlook contact folder.", "POST", "/me/contactFolders", { displayName: name }),
  write("create_contact_subfolder", "Create a child folder under one contact folder.", "POST", `${contactFolder}/childFolders`, { displayName: name }),
  write("rename_contact_folder", "Rename one contact folder without moving it.", "PATCH", contactFolder, { displayName: name }),

  get("get_mail_folder", "Check a mail folder's parent, subfolder count and message counts.", `${mailFolder}?$select=${folderFields}`),
  get("list_mail_subfolders", "Browse one mail folder's visible child folders.", `${mailFolder}/childFolders?$top=30&$select=${folderFields}`, page, paging),
  get("search_messages", "Search Outlook by words in the sender, subject or body. Return message metadata and follow-up status.", "/me/messages",
    { query: { ...text("Search words, not a query expression", 200), pattern: "^[\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N} ._+@-]*$", examples: ["review notes"] },
      "skipToken?": skipToken },
    ({ query, skipToken }) => ({ $search: `"${query}"`, $top: 20, $skipToken: skipToken,
      $select: "id,subject,from,receivedDateTime,isRead,isDraft,hasAttachments,importance,flag,categories,inferenceClassification" })),
  get("list_drafts", "Review recipients, subjects and attachment status in Drafts without sending anything.",
    "/me/mailFolders/drafts/messages?$top=20&$select=id,isDraft,subject,toRecipients,ccRecipients,bccRecipients,hasAttachments,lastModifiedDateTime", page, paging),
  get("list_message_attachments", "List attachment metadata for one message without downloading content.", `${mail}${attachments}`, page, paging),
  write("create_mail_subfolder", "Create one visible child folder under a mail folder.", "POST", `${mailFolder}/childFolders`, { displayName: name }),
  write("rename_mail_folder", "Rename one mail folder without moving its messages.", "PATCH", mailFolder, { displayName: name }),
  write("copy_message", "Copy one message to another folder in this mailbox.", "POST", `${mail}/copy`, { destinationId: graphId }),
  write("set_message_flag", "Flag one message for follow-up, mark it complete or clear its flag.", "PATCH", mail,
    { flagStatus: choice("flagged", "complete", "notFlagged") }, ({ flagStatus }) => ({ flag: { flagStatus } })),
  write("set_message_importance", "Set the importance of one message.", "PATCH", mail, { importance: choice("low", "normal", "high") }),
  write("set_message_focus", "Classify one message as Focused or Other without changing future mail.", "PATCH", mail,
    { inferenceClassification: choice("focused", "other") }),
  write("set_message_categories", "Replace the category names on one message.", "PATCH", mail, { categories }),
  write("update_draft", "Replace a draft's subject and plain text without sending. Providing a recipient replaces the To list, not Cc or Bcc.",
    "PATCH", mail, { subject, message, "to?": email }, mailContent),
  write("send_mail", "Send a new plain-text email to one recipient now. Outlook saves a copy in Sent Items.", "POST", "/me/sendMail",
    { to: email, subject, message }, args => ({ message: mailContent(args) })),

  get("get_calendar", "Inspect a calendar's owner, color and access capabilities.",
    `${calendar}?$select=id,name,color,isDefaultCalendar,owner,canEdit,canShare,canViewPrivateItems`),
  get("list_event_instances", "Find occurrences and exceptions of one recurring event over up to seven days.", `${event}/instances`,
    { ...week, ...page }, ({ start, days = 1, ...args }) => ({ ...paging(args), startDateTime: start, endDateTime: minutesAfter(start, days * 1440),
      $top: 30, $select: "id,subject,start,end,type,isCancelled,responseStatus,allowNewTimeProposals,isReminderOn,reminderMinutesBeforeStart" })),
  get("list_event_attachments", "List attachment metadata for one calendar event without downloading content.", `${event}${attachments}`, page, paging),
  readPost("get_schedule", "Check free/busy for one mailbox for up to seven days (work or school accounts).", "/me/calendar/getSchedule",
    { email, ...week, "availabilityViewInterval?": int(5, 1440) }, ({ email, start, days = 1, availabilityViewInterval }) => ({
      schedules: [email], startTime: dateTime(start), endTime: dateTime(start, days * 1440), availabilityViewInterval,
    })),
  readPost("find_meeting_times", "Suggest times with one attendee over up to seven days without inviting them (work or school accounts).",
    "/me/findMeetingTimes", { attendee: email, ...week, durationMinutes: int(5, 480), "maxCandidates?": int(1, 10) },
    ({ attendee, start, days = 1, durationMinutes, maxCandidates = 5 }) => ({ attendees: attendees(attendee),
      timeConstraint: { timeSlots: [timeSlot(start, days * 1440)] }, meetingDuration: `PT${durationMinutes}M`, maxCandidates, minimumAttendeePercentage: 100 })),
  write("create_calendar", "Create a new personal Outlook calendar.", "POST", "/me/calendars", { name }),
  write("rename_calendar", "Rename one editable personal calendar.", "PATCH", calendar, { name }),
  write("set_calendar_color", "Set the display color of one personal calendar.", "PATCH", calendar,
    { color: choice("auto", "lightBlue", "lightGreen", "lightOrange", "lightGray", "lightYellow", "lightTeal", "lightPink", "lightBrown", "lightRed") }),
  write("create_meeting", "Schedule a meeting on the default calendar and send a plain-text invitation to one attendee.", "POST", "/me/calendar/events",
    { attendee: email, subject, message, ...meetingTime, "location?": text("Meeting place", 255) },
    ({ attendee, subject, message, start, durationMinutes, location }) => ({ subject, body: plainText(message), ...timeSlot(start, durationMinutes),
      attendees: attendees(attendee), location: location && { displayName: location } })),
  write("accept_event", "Accept a meeting invitation and choose whether to notify the organizer.", "POST", `${event}/accept`, rsvp),
  write("tentatively_accept_event", "Tentatively accept an invitation and choose whether to notify the organizer.", "POST", `${event}/tentativelyAccept`, rsvp),
  write("decline_event", "Decline an invitation and choose whether to notify the organizer.", "POST", `${event}/decline`, rsvp),
  write("propose_meeting_time", "Tentatively accept and send an alternative time to the organizer if proposals are allowed.", "POST", `${event}/tentativelyAccept`,
    { ...meetingTime, "comment?": comment }, ({ start, durationMinutes, comment }) => ({ sendResponse: true, proposedNewTime: timeSlot(start, durationMinutes), comment })),
  write("snooze_reminder", "Postpone one event reminder until a new UTC time.", "POST", `${event}/snoozeReminder`,
    { newReminderTime: utc }, ({ newReminderTime }) => ({ newReminderTime: dateTime(newReminderTime) })),
  write("dismiss_reminder", "Dismiss a triggered reminder without cancelling the event.", "POST", `${event}/dismissReminder`),

  get("list_categories", "Find Outlook category names, IDs and preset colors.", "/me/outlook/masterCategories?$top=30&$select=id,displayName,color", page, paging),
  write("create_category", "Add a unique category name and preset color to Outlook.", "POST", "/me/outlook/masterCategories",
    { displayName: category, color: categoryColor }),
  write("set_category_color", "Change the color of one Outlook category without renaming it.", "PATCH", "/me/outlook/masterCategories/{categoryId}",
    { color: categoryColor }),
  get("get_working_hours", "Read the mailbox's working days, hours and working time zone.", "/me/mailboxSettings/workingHours"),
  get("get_mailbox_time_zone", "Check the mailbox's default time zone.", "/me/mailboxSettings/timeZone"),
];
