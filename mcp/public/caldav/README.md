# Mailbox MCP server (CalDAV, CardDAV, IMAP, SMTP)

One server for an ordinary mailbox account: calendars and invitations over
CalDAV, contacts over CardDAV, mail over IMAP and sending over SMTP. The
provider must support the protocols and password authentication you use.

## FlatClaw Gateway preview

In v0.4.11 this is an **administrator-configured** [Mailbox service](../../../portal/lib/openclaw/services/caldav.plugin.ts), not a member OAuth connection. Configure the user's email address, mailbox password (not a cPanel token), DAV URL and mail hosts under **Service connections** in the Portal. Use trusted servers with TLS. Do not put mailbox credentials into FlatCode or FlatCoworker.

Review **Tool access** before granting access. This connector has **no FlatCrate read-only mode and no Portal approval gate**. Calendar and contact tools can change records, SMTP can send mail and even the IMAP group includes moving, deleting and expunging messages. Leave it off unless the permitted operations are appropriate for that account. See [service boundaries](../README.md#direct-action-connectors).

## How it gets the password

Under the Portal the server uses `CAPABILITY_TOKEN` and `PORTAL_BASE_URL`
to request the user's credentials from the internal bridge. It caches the
result in memory. Rotate a compromised password with the provider as well
as updating or disconnecting the Portal connection.

For standalone testing only, `MAILBOX_EMAIL`, `MAILBOX_PASSWORD` and
`MAILBOX_DAV_URL` together take priority over the bridge. Set
`MAILBOX_IMAP_HOST` and `MAILBOX_SMTP_HOST` for mail. Keep these direct
credentials out of a managed deployment. See [credential resolution](src/auth.ts).

## Layout

| Path | What it is |
|---|---|
| `src/index.ts` | Starts the server and registers the tools of the enabled parts |
| `src/tools/caldav.ts` | Calendars, events, invitations, free and busy times |
| `src/tools/carddav.ts` | Address books and contacts |
| `src/tools/imap.ts` | Mailboxes, search, read, threads, attachments, flags, folders |
| `src/tools/smtp.ts` | Send, reply, forward, calendar invitations and cancellations |
| `src/ical.ts` | Reading and writing iCalendar text |
| `src/catalog-wrapper.ts`, `src/tool-compress.ts`, `src/tool-helpers.ts` | Shared with the other servers: catalog mode, shorter tool text for the model, result helpers |

## Build

```bash
npm ci
npm run build        # writes build/index.js
```

The control image builds it with every other server under `mcp/`, and the
Portal finds it through `FLATCLAW_CALDAV_MCP_ENTRY`, which the image build
writes. On a development machine set that variable to the path of
`build/index.js`.

Apache 2.0, like the rest of FlatClaw.
