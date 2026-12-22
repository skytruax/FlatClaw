import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { GoogleApiClient } from "../google-client.js";
import { handleToolCall, formatData, formatSuccess } from "../tool-helpers.js";
import { id, name, page, required, timestamp, tools } from "./workspace.js";

const CAL = "https://www.googleapis.com/calendar/v3";
const options = {
  colorId: z.string().regex(/^(?:[1-9]|1[01])$/).optional(), visibility: z.enum(["default", "public", "private", "confidential"]).optional(),
  transparency: z.enum(["opaque", "transparent"]).optional(), guestsCanModify: z.boolean().optional(), guestsCanInviteOthers: z.boolean().optional(),
  guestsCanSeeOtherGuests: z.boolean().optional(), reminders: z.strictObject({ useDefault: z.boolean(), overrides: z.array(z.strictObject({
    method: z.enum(["email", "popup"]), minutes: z.int().min(0).max(40320),
  })).max(5).optional() }).optional(),
};

const attendeeSchema = z.object({
  email: z.string(),
  displayName: z.string().optional(),
  optional: z.boolean().optional(),
  responseStatus: z
    .enum(["needsAction", "accepted", "declined", "tentative"])
    .optional(),
});

export function registerCalendarTools(server: McpServer, api: GoogleApiClient): void {
  const tool = tools(server);
  const calendar = (key = "primary") => `${CAL}/calendars/${encodeURIComponent(key)}`;
  tool("list_calendar_sharing", "List calendar sharing rules.", { calendar_id: id.optional(), page_token: page.page_token }, a =>
    api.request(`${calendar(a.calendar_id)}/acl`, { query: { pageToken: a.page_token } }));
  tool("manage_calendar", "Create a secondary calendar or grant, change or remove a sharing rule.", {
    action: z.enum(["create", "share", "update_sharing", "unshare"]), calendar_id: id.optional(), summary: name.optional(), description: z.string().optional(), timezone: name.optional(),
    scope_type: z.enum(["default", "user", "group", "domain"]).optional(), scope_value: name.optional(),
    rule_id: z.string().regex(/^(default|(?:user|group|domain):[\w.+@-]+)$/).optional(), role: z.enum(["freeBusyReader", "reader", "writer", "owner", "none"]).optional(), send_notifications: z.boolean().optional(),
  }, a => {
    if (a.action === "create") return api.request(`${CAL}/calendars`, { method: "POST", json: { summary: required(a.summary, "summary"), description: a.description, timeZone: a.timezone } });
    const acl = `${calendar(a.calendar_id)}/acl`, query = { sendNotifications: a.send_notifications };
    if (a.action === "share") {
      const type = a.scope_type ?? "user";
      const scope = { type, value: type === "default" ? undefined : required(a.scope_value, "scope_value") };
      return api.request(acl, { method: "POST", query, json: { scope, role: required(a.role, "role") } });
    }
    const url = `${acl}/${encodeURIComponent(required(a.rule_id, "rule_id"))}`;
    return a.action === "unshare" ? api.request(url, { method: "DELETE" }) : api.request(url, { method: "PATCH", query, json: { role: required(a.role, "role") } });
  });
  tool("calendar_move_event", "Move a default event to another calendar, changing its organizer.", {
    calendar_id: id.optional(), event_id: id, destination_calendar_id: id, send_updates: z.enum(["none", "all", "externalOnly"]).optional(),
  }, a => api.request(`${calendar(a.calendar_id)}/events/${a.event_id}/move`, { method: "POST", query: { destination: a.destination_calendar_id, sendUpdates: a.send_updates ?? "none" } }));
  for (const [key, eventType] of [["manage_focus_time", "focusTime"], ["manage_out_of_office", "outOfOffice"]] as const) {
    tool(key, `Create, update or remove ${eventType} on the primary calendar; list with calendar_events and event_type.`, {
      action: z.enum(["create", "update", "delete"]), event_id: id.optional(), start_time: timestamp.optional(), end_time: timestamp.optional(), timezone: name.optional(),
      summary: name.optional(), description: z.string().optional(), recurrence: z.array(name).optional(), decline_message: z.string().optional(),
      auto_decline_mode: z.enum(["declineAllConflictingInvitations", "declineOnlyNewConflictingInvitations", "declineNone"]).optional(),
      ...(eventType === "focusTime" ? { chat_status: z.enum(["doNotDisturb", "available"]).optional() } : {}),
    }, async a => {
      const create = a.action === "create";
      const url = `${calendar()}/events` + (create ? "" : `/${required(a.event_id, "event_id")}`);
      if (!create) {
        const current = await api.request<{ eventType: string }>(url);
        if (current.eventType !== eventType) throw new Error("Unexpected event type");
        if (a.action === "delete") return api.request(url, { method: "DELETE" });
      }
      if (create) { required(a.start_time, "start_time"); required(a.end_time, "end_time"); }
      if (a.start_time && a.end_time && Date.parse(a.start_time) >= Date.parse(a.end_time)) throw new Error("Invalid time range");
      const time = (dateTime?: string) => dateTime ? { dateTime, timeZone: a.timezone } : undefined;
      return api.request(url, { method: create ? "POST" : "PATCH", json: {
        eventType: create ? eventType : undefined, transparency: "opaque", summary: a.summary, description: a.description,
        recurrence: a.recurrence, start: time(a.start_time), end: time(a.end_time), [`${eventType}Properties`]: {
          autoDeclineMode: a.auto_decline_mode, declineMessage: a.decline_message, chatStatus: a.chat_status,
        },
      } });
    });
  }
  server.tool(
    "calendar_list_calendars",
    "List the user's calendars (calendar list entries).",
    { page_token: page.page_token },
    async ({ page_token }) =>
      handleToolCall(async () => {
        const r = await api.request<{ items?: unknown[] }>(
          `${CAL}/users/me/calendarList`, { query: { pageToken: page_token } },
        );
        return formatData(r);
      }),
  );

  server.tool(
    "calendar_events",
    "List events in a calendar within a time range. Default: primary calendar, today through 7 days ahead. If you omit `time_min_iso`/`time_max_iso` the server uses 'now' from the host's clock — no need to compute the date yourself. For specific windows (\"next week\", \"this month\"), call `exec` with `node -e \"console.log(new Date().toISOString())\"` first to read the actual current time.",
    {
      calendar_id: z
        .string()
        .optional()
        .describe("Calendar id, defaults to 'primary'."),
      time_min_iso: z.string().optional().describe("RFC3339 start; default now."),
      time_max_iso: z
        .string()
        .optional()
        .describe("RFC3339 end; default now+7d."),
      q: z.string().optional().describe("Free-text search across event fields."),
      page_token: page.page_token, event_type: z.enum(["default", "outOfOffice", "focusTime", "workingLocation", "birthday", "fromGmail"]).optional(),
      max: z.number().int().min(1).max(2500).optional(),
      single_events: z
        .boolean()
        .optional()
        .describe(
          "Expand recurring events into instances. Default true (matches what humans expect from 'list events').",
        ),
    },
    async ({ calendar_id, time_min_iso, time_max_iso, q, max, single_events, page_token, event_type }) =>
      handleToolCall(async () => {
        const now = time_min_iso ? new Date(time_min_iso) : new Date();
        const timeMin = time_min_iso ?? now.toISOString();
        const timeMax = time_max_iso ?? new Date(now.getTime() + 7 * 86400_000).toISOString();
        const r = await api.request<{ items?: unknown[] }>(
          `${CAL}/calendars/${encodeURIComponent(calendar_id ?? "primary")}/events`,
          {
            query: {
              timeMin, timeMax,
              q,
              maxResults: max ?? 100,
              pageToken: page_token, eventTypes: event_type,
              singleEvents: single_events ?? true,
              orderBy: (single_events ?? true) ? "startTime" : undefined,
            },
          },
        );
        return formatData({ ...r, timeMin, timeMax });
      }),
  );

  server.tool(
    "calendar_get_event",
    "Get a single calendar event by id.",
    {
      calendar_id: z.string().optional(),
      event_id: z.string(),
    },
    async ({ calendar_id, event_id }) =>
      handleToolCall(async () => {
        const r = await api.request(
          `${CAL}/calendars/${encodeURIComponent(calendar_id ?? "primary")}/events/${encodeURIComponent(event_id)}`,
        );
        return formatData(r);
      }),
  );

  server.tool(
    "calendar_create_event",
    "Create a calendar event. If `attendees` is non-empty AND `send_invites` is true (the default), Google emails iTIP REQUEST to every attendee on our behalf — no separate SMTP send needed. **Important: do not assume the current date.** For relative times (\"tomorrow at 9am\", \"next Tuesday\") first call `exec` with `node -e \"console.log(new Date().toISOString())\"` to read the host clock, then compute the target time, then pass an absolute RFC3339 string to `start_iso`/`end_iso`.",
    {
      calendar_id: z.string().optional(),
      summary: z.string(),
      options: z.strictObject(options).optional(),
      description: z.string().optional(),
      location: z.string().optional(),
      start_iso: z
        .string()
        .describe(
          "Start time. RFC3339 (e.g. '2026-05-07T09:00:00-04:00') for timed events, or 'YYYY-MM-DD' for all-day.",
        ),
      end_iso: z.string(),
      timezone: z
        .string()
        .optional()
        .describe("IANA timezone for start/end (e.g. 'America/New_York')."),
      all_day: z.boolean().optional(),
      attendees: z.array(attendeeSchema).optional(),
      send_invites: z
        .boolean()
        .optional()
        .describe("Default true. Google dispatches iTIP REQUEST to attendees."),
      recurrence: z
        .array(z.string())
        .optional()
        .describe("RRULE strings, e.g. ['RRULE:FREQ=WEEKLY;BYDAY=MO']."),
      conference_data: z
        .boolean()
        .optional()
        .describe(
          "If true, Google generates a Meet link for the event (sets conferenceDataVersion=1).",
        ),
    },
    async (args) =>
      handleToolCall(async () => {
        const start = args.all_day
          ? { date: args.start_iso, timeZone: args.timezone }
          : { dateTime: args.start_iso, timeZone: args.timezone };
        const end = args.all_day
          ? { date: args.end_iso, timeZone: args.timezone }
          : { dateTime: args.end_iso, timeZone: args.timezone };
        const event: Record<string, unknown> = {
          ...args.options,
          summary: args.summary,
          description: args.description,
          location: args.location,
          start,
          end,
        };
        if (args.attendees?.length) event.attendees = args.attendees;
        if (args.recurrence?.length) event.recurrence = args.recurrence;
        if (args.conference_data) {
          event.conferenceData = {
            createRequest: {
              requestId: `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`,
              conferenceSolutionKey: { type: "hangoutsMeet" },
            },
          };
        }
        const sendUpdates =
          args.attendees?.length && args.send_invites !== false ? "all" : "none";
        const result = await api.request(
          `${CAL}/calendars/${encodeURIComponent(args.calendar_id ?? "primary")}/events`,
          {
            method: "POST",
            query: {
              sendUpdates,
              conferenceDataVersion: args.conference_data ? 1 : undefined,
            },
            json: event,
          },
        );
        return formatSuccess(
          args.attendees?.length && args.send_invites !== false
            ? `event created + invites dispatched to ${args.attendees.length} attendee(s)`
            : `event created`,
          result,
        );
      }),
  );

  server.tool(
    "calendar_update_event",
    "Update a calendar event (PATCH). Only the supplied fields change. If attendees change and `send_updates` is 'all' (default when attendees touched), Google emails the iTIP UPDATE.",
    {
      calendar_id: z.string().optional(),
      event_id: z.string(),
      summary: z.string().optional(),
      options: z.strictObject(options).optional(), recurrence: z.array(name).optional(),
      description: z.string().optional(),
      location: z.string().optional(),
      start_iso: z.string().optional(),
      end_iso: z.string().optional(),
      timezone: z.string().optional(),
      all_day: z.boolean().optional(),
      attendees: z.array(attendeeSchema).optional(),
      send_updates: z.enum(["all", "externalOnly", "none"]).optional(),
    },
    async (args) =>
      handleToolCall(async () => {
        const patch: Record<string, unknown> = { ...args.options, recurrence: args.recurrence };
        if (args.summary !== undefined) patch.summary = args.summary;
        if (args.description !== undefined) patch.description = args.description;
        if (args.location !== undefined) patch.location = args.location;
        if (args.start_iso) {
          patch.start = args.all_day
            ? { date: args.start_iso, timeZone: args.timezone }
            : { dateTime: args.start_iso, timeZone: args.timezone };
        }
        if (args.end_iso) {
          patch.end = args.all_day
            ? { date: args.end_iso, timeZone: args.timezone }
            : { dateTime: args.end_iso, timeZone: args.timezone };
        }
        if (args.attendees) patch.attendees = args.attendees;
        const sendUpdates =
          args.send_updates ??
          (args.attendees ? "all" : "none");
        const result = await api.request(
          `${CAL}/calendars/${encodeURIComponent(args.calendar_id ?? "primary")}/events/${encodeURIComponent(args.event_id)}`,
          {
            method: "PATCH",
            query: { sendUpdates },
            json: patch,
          },
        );
        return formatSuccess(`event updated`, result);
      }),
  );

  server.tool(
    "calendar_delete_event",
    "Delete (cancel) a calendar event. If the event has attendees, `send_updates: 'all'` (default) emails iTIP CANCEL to them.",
    {
      calendar_id: z.string().optional(),
      event_id: z.string(),
      send_updates: z.enum(["all", "externalOnly", "none"]).optional(),
    },
    async ({ calendar_id, event_id, send_updates }) =>
      handleToolCall(async () => {
        await api.request(
          `${CAL}/calendars/${encodeURIComponent(calendar_id ?? "primary")}/events/${encodeURIComponent(event_id)}`,
          {
            method: "DELETE",
            query: { sendUpdates: send_updates ?? "all" },
          },
        );
        return formatSuccess(`event ${event_id} cancelled`);
      }),
  );

  server.tool(
    "calendar_respond",
    "Update the user's responseStatus on an event they were invited to (accept / decline / tentative). Google routes the iTIP REPLY back to the organizer.",
    {
      calendar_id: z.string().optional(),
      event_id: z.string(),
      response: z.enum(["accepted", "declined", "tentative"]),
      comment: z.string().optional(),
    },
    async ({ calendar_id, event_id, response, comment }) =>
      handleToolCall(async () => {
        const myEmail = await api.identity();
        if (!myEmail) throw new Error("Reconnect your Google account in Portal");
        const cur = await api.request<{
          attendees?: Array<{ email?: string; self?: boolean; responseStatus?: string; comment?: string }>;
        }>(
          `${CAL}/calendars/${encodeURIComponent(calendar_id ?? "primary")}/events/${encodeURIComponent(event_id)}`,
        );
        const attendees = (cur.attendees ?? []).map((a) =>
          a.self || (a.email && a.email.toLowerCase() === myEmail.toLowerCase())
            ? { ...a, responseStatus: response, comment: comment ?? a.comment }
            : a,
        );
        // If we weren't on the attendee list at all (rare — e.g. responding to
        // a forwarded invite), add ourselves.
        if (!attendees.some((a) => a.email?.toLowerCase() === myEmail.toLowerCase() || a.self)) {
          attendees.push({ email: myEmail, responseStatus: response, comment });
        }
        const result = await api.request(
          `${CAL}/calendars/${encodeURIComponent(calendar_id ?? "primary")}/events/${encodeURIComponent(event_id)}`,
          {
            method: "PATCH",
            query: { sendUpdates: "all" },
            json: { attendees },
          },
        );
        return formatSuccess(`responded ${response}`, result);
      }),
  );

  server.tool(
    "calendar_freebusy",
    "Query free/busy time for one or more calendars within a window.",
    {
      calendar_ids: z
        .array(z.string())
        .optional()
        .describe("Calendar ids; default ['primary']."),
      time_min_iso: z.string(),
      time_max_iso: z.string(),
      timezone: z.string().optional(),
    },
    async ({ calendar_ids, time_min_iso, time_max_iso, timezone }) =>
      handleToolCall(async () => {
        const r = await api.request(`${CAL}/freeBusy`, {
          method: "POST",
          json: {
            timeMin: time_min_iso,
            timeMax: time_max_iso,
            timeZone: timezone,
            items: (calendar_ids ?? ["primary"]).map((id) => ({ id })),
          },
        });
        return formatData(r);
      }),
  );
}
