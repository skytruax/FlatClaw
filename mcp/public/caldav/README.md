# Mailbox MCP server (CalDAV, CardDAV, IMAP, SMTP)

One server for an ordinary mailbox account: calendars and invitations over
CalDAV, contacts over CardDAV, reading mail over IMAP and sending over SMTP.
It works with any provider that offers those protocols.

In the Portal it is the service "Mailbox (CalDav, IMAP, SMTP)"
(`portal/lib/openclaw/services/caldav.plugin.ts`). A user connects it with an
email address, the mailbox password, and the server addresses, and chooses
which of its four parts an agent may use: calendar, contacts, mail read, mail
send.

## How it gets the password

Under the Portal the server holds no password in its configuration. At start
it calls the Portal's internal route `/api/internal/caldav-token` with the
capability token the Portal gave it (`CAPABILITY_TOKEN`, `PORTAL_BASE_URL`),
and receives that user's account settings from the Portal's vault.

Run by itself, without a Portal, it reads `MAILBOX_EMAIL`, `MAILBOX_PASSWORD`
and `MAILBOX_DAV_URL` from the environment instead. `src/auth.ts` is the whole
of both.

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
