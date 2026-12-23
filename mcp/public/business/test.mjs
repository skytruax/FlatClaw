import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { createServer } from "./server.mjs";
import { catalog } from "./catalog.mjs";
import { providerAuth } from "./auth.mjs";
import { slots } from "./operations.mjs";

const token = "mock-credential";
const credentials = { trello: `fixture-key:${token}`, discord: `bot:${token}`,
  copper: `operator@example.invalid:${token}`, harvest: `123456:${token}` };
async function connect(id, fetcher, mode, secret = credentials[id] ?? token) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await createServer(id, secret, fetcher, mode).connect(a);
  await client.connect(b);
  return client;
}

function sample(schema) {
  if (schema.examples) return schema.examples[0];
  if (schema.enum) return schema.enum[0];
  if (schema.const !== undefined) return schema.const;
  if (schema.oneOf || schema.anyOf) return sample((schema.oneOf ?? schema.anyOf)[0]);
  switch (schema.type) {
    case "array": return Array.from({ length: schema.minItems ?? 1 }, () => sample(schema.items));
    case "object": return Object.fromEntries((schema.required ?? []).map(k => [k, sample(schema.properties[k])]));
    case "number": case "integer": return Math.max(1, schema.minimum ?? 1);
    case "boolean": return true;
    default: return "123";
  }
}

test("each adapter has an independent identity, real workflows and a fixed HTTPS origin", () => {
  assert.equal(new Set(catalog.map(s => s.id)).size, 78);
  for (const s of catalog) {
    assert.ok(s.description && s.category && s.help && s.name, s.id);
    assert.equal(new URL(s.url).protocol, "https:");
    assert.equal(new URL(s.base).protocol, "https:");
    if (s.probe) {
      assert.equal(new URL(s.probe.url).origin, new URL(s.base).origin);
      assert.doesNotMatch(s.probe.url, /[{}]/);
    }
    assert.equal(new Set(s.operations.map(o => o.name)).size, s.operations.length, s.id);
    assert.ok(s.tools.length >= 4, s.id);
    if (s.id !== "google_places") {
      assert.ok(s.operations.length >= 10, s.id);
      assert.ok(s.writes.length >= 3, s.id);
    }
  }
});

const validator = new AjvJsonSchemaValidator();
test("CRM and time credentials use headers and never travel in API URLs or results", async t => {
  for (const [id, headers, invalid] of [
    ["harvest", { Authorization: `Bearer ${token}`, "Harvest-Account-ID": "123456" }, `account:${token}`],
    ["copper", { "X-PW-UserEmail": "operator@example.invalid", "X-PW-AccessToken": token }, `name:${token}`],
    ["close", { Authorization: `Basic ${Buffer.from(`${token}:`).toString("base64")}` }, `other:${token}`],
  ]) {
    const svc = catalog.find(s => s.id === id);
    assert.throws(() => createServer(id, invalid));
    let sent;
    const client = await connect(id, (url, init) => {
      sent = { url, ...init };
      return Response.json({ user: "operator@example.invalid", account: "123456" });
    });
    t.after(() => client.close());
    const [op] = (await client.listTools()).tools;
    const result = await client.callTool({ name: op.name, arguments: sample(op.inputSchema) });
    assert.ok(!result.isError, id);
    assert.doesNotMatch(sent.url.href, /mock-credential|operator|123456/);
    for (const [key, value] of Object.entries(headers)) {
      assert.equal(sent.headers.get(key), value);
      if (svc.probe) assert.equal(providerAuth(id, svc.probe.headers, credentials[id] ?? token).headers.get(key), value);
    }
  }
});

test("Azure revisions, Power BI workspace boundaries and Statuspage notifications cannot be overridden", async t => {
  const guid = "11111111-2222-4333-a444-555555555555";
  const project = { organization: "example", projectId: guid };
  const calls = [];
  async function dispatch(id, name, args, extra) {
    const client = await connect(id, (url, init) => {
      calls.push({ url, ...init });
      return Response.json({});
    }, "write");
    t.after(() => client.close());
    const invalid = await client.callTool({ name, arguments: { ...args, ...extra } });
    assert.ok(invalid.isError);
    assert.equal(calls.length, 0);
    const valid = await client.callTool({ name, arguments: args });
    assert.ok(!valid.isError);
    return calls.pop();
  }
  const created = await dispatch("azure_devops", "create_work_item", { ...project, type: "Task", title: "Review" }, { bypassRules: true });
  assert.equal(created.url.href, `https://dev.azure.com/example/${guid}/_apis/wit/workitems/$Task?api-version=7.1`);
  assert.equal(created.headers.get("Content-Type"), "application/json-patch+json");
  const changed = await dispatch("azure_devops", "change_work_item_state", { ...project, workItemId: 12, revision: 3, state: "Active" }, { revision: 0 });
  assert.deepEqual(JSON.parse(changed.body), [{ op: "test", path: "/rev", value: 3 }, { op: "add", path: "/fields/System.State", value: "Active" }]);
  const clone = await dispatch("powerbi", "clone_report", { workspaceId: guid, reportId: guid, name: "Copy" }, { targetWorkspaceId: "other" });
  assert.deepEqual(JSON.parse(clone.body), { name: "Copy", targetWorkspaceId: guid });
  const incident = await dispatch("statuspage", "update_incident", { pageId: "p1", incidentId: "i1", status: "monitoring", body: "Monitoring" },
    { deliver_notifications: true });
  assert.deepEqual(JSON.parse(incident.body), { incident: { status: "monitoring", body: "Monitoring", deliver_notifications: false } });
});

test("three independent Microsoft services with a majority of reviewed write tools", () => {
  for (const key of ["microsoft365", "entra", "teams"]) {
    const service = catalog.find(s => s.id === key);
    assert.equal(service.base, "https://graph.microsoft.com/v1.0");
    assert.equal(service.probe.url, `${service.base}/me?$select=id`);
    assert.ok(service.operations.length >= (key === "microsoft365" ? 101 : 30), key);
    assert.ok(service.writes.length > service.tools.length, key);
    assert.ok(service.operations.every(op => !/\$batch|passwordProfile|roleAssignments|authenticationMethods|invite|createLink/i.test(op.path)));
  }
});

test("Entra lookup filters, membership checks and metadata-only changes stay scoped", async t => {
  const guid = "11111111-2222-4333-a444-555555555555";
  const calls = [];
  const fetcher = (url, init) => {
    calls.push({ url, ...init });
    return Response.json({ value: [], "@odata.nextLink": "https://graph.microsoft.com/v1.0/users?$skiptoken=cursor%2B1%3D" });
  };
  const reader = await connect("entra", fetcher);
  const writer = await connect("entra", fetcher, "write");
  t.after(() => Promise.all([reader.close(), writer.close()]));
  const result = await reader.callTool({ name: "list_users", arguments: { prefix: "O'Brien", skipToken: "previous+1" } });
  assert.deepEqual(JSON.parse(result.content[0].text), { value: [], nextSkipToken: "cursor+1=" });
  const filter = calls.pop().url.searchParams;
  assert.equal(filter.get("$filter"), "startsWith(displayName,'O''Brien')");
  assert.equal(filter.get("$skiptoken"), "previous+1");
  await reader.callTool({ name: "check_group_membership", arguments: { userId: guid, groupIds: [guid] } });
  const check = calls.pop();
  assert.equal(check.url.pathname, `/v1.0/users/${guid}/checkMemberGroups`);
  assert.deepEqual(JSON.parse(check.body), { groupIds: [guid] });
  await writer.callTool({ name: "create_private_group", arguments: { displayName: "Project", mailNickname: "project" } });
  assert.deepEqual(JSON.parse(calls.pop().body), { displayName: "Project", mailNickname: "project", mailEnabled: true,
    securityEnabled: false, visibility: "Private", groupTypes: ["Unified"] });
  for (const [name, args] of [
    ["update_user_job", { userId: guid, jobTitle: "Analyst", accountEnabled: true }],
    ["update_group_details", { groupId: guid, description: "Project", "members@odata.bind": [guid] }],
    ["create_private_group", { displayName: "Group", mailNickname: "group", visibility: "Public" }],
    ["send_mail", { to: "user@example.invalid", subject: "Hello", message: "Test" }],
    ["send_channel_message", { teamId: guid, channelId: "19:demo@thread.tacv2", message: "Hello" }],
  ]) assert.ok((await writer.callTool({ name, arguments: args })).isError, name);
  assert.equal(calls.length, 0);
});

test("Teams sends only a plain reply and does not forward attachment or meeting links", async t => {
  const calls = [];
  const client = await connect("teams", (url, init) => {
    calls.push({ url, ...init });
    return Response.json({ value: [{ id: "42", body: { contentType: "html", content: '<a href="private">Review</a><br>today' },
      attachments: [{ contentUrl: "private" }], onlineMeetingInfo: { joinWebUrl: "private" } }] });
  }, "write");
  t.after(() => client.close());
  const channel = { teamId: "11111111-2222-4333-a444-555555555555", channelId: "19:demo@thread.tacv2" };
  const read = await client.callTool({ name: "list_channel_messages", arguments: channel });
  assert.doesNotMatch(read.content[0].text, /private/);
  assert.deepEqual(JSON.parse(read.content[0].text).value[0].body, { contentType: "text", content: "Review\ntoday" });
  const reply = { ...channel, messageId: "42", message: "Reviewed" };
  await client.callTool({ name: "reply_to_channel_message", arguments: reply });
  assert.equal(calls[1].url.pathname, `/v1.0/teams/${channel.teamId}/channels/19%3Ademo%40thread.tacv2/messages/42/replies`);
  assert.deepEqual(JSON.parse(calls[1].body), { body: { contentType: "text", content: "Reviewed" } });
  assert.ok((await client.callTool({ name: "reply_to_channel_message", arguments: { ...reply, message: "<at>Team</at>" } })).isError);
  assert.equal(calls.length, 2);
});

test("Outlook sends one approved message; Planner uses conditional writes without retries", async t => {
  const calls = [];
  const client = await connect("microsoft365", (url, init) => {
    calls.push({ url, ...init });
    return url.pathname.endsWith("/sendMail") ? new Response(null, { status: 202 }) : new Response("private", { status: 412 });
  }, "write");
  t.after(() => client.close());
  const mail = { to: "user@example.invalid", subject: "Review", message: "One update" };
  const sent = await client.callTool({ name: "send_mail", arguments: mail });
  assert.match(sent.content[0].text, /accepted/i);
  assert.deepEqual(JSON.parse(calls[0].body), { message: { subject: mail.subject, body: { contentType: "Text", content: mail.message },
    toRecipients: [{ emailAddress: { address: mail.to } }] } });
  assert.ok((await client.callTool({ name: "send_mail", arguments: { ...mail, bccRecipients: [] } })).isError);
  const edit = etag => client.callTool({ name: "update_planner_task", arguments: { taskId: "task1", etag, changes: { percentComplete: 50 } } });
  for (const tag of ["*", "\"abc\"\r\nAuthorization: secret", "wrong"]) assert.ok((await edit(tag)).isError);
  const stale = await edit('W/"abc="');
  assert.ok(stale.isError);
  assert.doesNotMatch(stale.content[0].text, /private/);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].headers.get("If-Match"), 'W/"abc="');
  assert.deepEqual(JSON.parse(calls[1].body), { percentComplete: 50 });
});

test("Graph file, worksheet and list requests reject ambiguous or unbounded changes", async t => {
  const calls = [];
  const client = await connect("microsoft365", (url, init) => {
    calls.push({ url, ...init });
    return Response.json({ id: "1", "@microsoft.graph.downloadUrl": "https://example.invalid/private",
      "@odata.nextLink": "https://other.invalid/?$skipToken=unexpected" });
  }, "write");
  t.after(() => client.close());
  const sheet = { itemId: "item", sheetId: "Sheet1" };
  const call = (name, args) => client.callTool({ name, arguments: args });
  const files = await call("list_files", {});
  assert.deepEqual(JSON.parse(files.content[0].text), { id: "1" });
  calls.pop();
  await call("get_message", { messageId: "AAMkAGJj+/ABCD==" });
  assert.equal(calls.pop().url.pathname, "/v1.0/me/messages/AAMkAGJj%2B%2FABCD%3D%3D");
  await call("write_cell_range", { ...sheet, address: "B2:C2", values: [["Quote", -12]] });
  const update = calls.pop();
  assert.equal(decodeURIComponent(update.url.pathname), "/v1.0/me/drive/items/item/workbook/worksheets/Sheet1/range(address='B2:C2')");
  assert.deepEqual(JSON.parse(update.body), { values: [["Quote", -12]] });
  const uid = "11111111-2222-4333-a444-555555555555";
  const row = { siteId: `example.sharepoint.com,${uid},${uid}`, listId: uid, rowId: "42" };
  await call("update_list_item", { ...row, fields: [{ column: "Status", value: "Reviewed" }] });
  const edit = calls.pop();
  assert.equal(decodeURIComponent(edit.url.pathname), `/v1.0/sites/${row.siteId}/lists/${uid}/items/42/fields`);
  assert.deepEqual(JSON.parse(edit.body), { Status: "Reviewed" });
  for (const [name, args] of [
    ["get_message", { messageId: "../../users" }], ["get_message", { messageId: "A%2FB" }],
    ["get_cell_range", { ...sheet, address: "A1:XFD1000000" }], ["get_cell_range", { ...sheet, address: "B2:A1" }],
    ["write_cell_range", { ...sheet, address: "A1:B2", values: [[1]] }],
    ["write_cell_range", { ...sheet, address: "A1", values: [["=1+2"]] }],
    ["update_list_item", { ...row, fields: [{ column: "Status", value: 1 }, { column: "status", value: 2 }] }],
    ["update_list_item", { ...row, fields: [{ column: "constructor", value: "invalid" }] }],
  ]) assert.ok((await call(name, args)).isError, name);
  assert.equal(calls.length, 0);
});

for (const service of catalog) {
  test(`${service.id}: both grants, closed schemas and fixed provider dispatch`, async t => {
    const calls = [];
    const fetcher = (url, init) => {
      calls.push({ url, ...init });
      return Response.json({ result: service.id, password: "sensitive" });
    };
    const reader = await connect(service.id, fetcher);
    const writer = await connect(service.id, fetcher, "write");
    t.after(() => Promise.all([reader.close(), writer.close()]));
    assert.deepEqual((await reader.listTools()).tools.map(t => t.name), service.tools);
    const { tools } = await writer.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), [...service.tools, ...service.writes].sort());
    const expectedAuth = providerAuth(service.id, service.headers, credentials[service.id] ?? token);
    for (const { name, inputSchema, annotations } of tools) {
      const op = service.operations.find(o => o.name === name);
      assert.equal(annotations.readOnlyHint, !op.write, name);
      assert.equal(inputSchema.additionalProperties, false);
      assert.doesNotMatch(JSON.stringify(inputSchema), /"(?:path|local_path|file_path|content_file|command|shell|cwd|api_key|access_token|authorization|password|credential)":/i);
      const args = sample(inputSchema);
      const checked = validator.getValidator(inputSchema)(args);
      assert.ok(checked.valid, `${name}: ${checked.errorMessage}`);
      const request = { name, arguments: args };
      if (op.write) assert.ok((await reader.callTool(request)).isError, name);
      assert.ok((await writer.callTool({ name, arguments: { ...args, endpoint: "https://example.invalid/" } })).isError, name);
      for (const [, key] of op.path.matchAll(slots)) {
        assert.ok((await writer.callTool({ name, arguments: { ...args, [key]: "../me?" } })).isError, name);
      }
      assert.equal(calls.length, 0, name);
      const result = await (op.write ? writer : reader).callTool(request);
      assert.ok(!result.isError, `${name}: ${result.content[0].text}`);
      if (op.write) assert.equal(result.content[0].text, "Action completed.");
      else assert.deepEqual(JSON.parse(result.content[0].text), { result: service.id });
      assert.equal(calls.length, 1, name);
      const call = calls.pop();
      assert.equal(call.url.origin, new URL(service.base).origin);
      assert.equal(call.redirect, "error");
      assert.equal(call.credentials, "omit");
      for (const [key, value] of expectedAuth.headers) if (key !== "accept") assert.equal(call.headers.get(key), value, name);
      assert.doesNotMatch(call.url.href + (call.body ?? ""), /mock-credential|fixture-key|undefined|%7B\w+%7D/);
      assert.equal(call.method, op.method);
      if (!op.write) assert.ok(["GET", "POST"].includes(call.method));
      if (call.method === "GET") assert.equal(call.body, undefined);
      if (call.body && !op.form) {
        const body = JSON.parse(call.body);
        if (name === "search_documents" && service.id === "lucidchart") assert.equal(body.keywords, args.query);
        if (["linear", "monday", "hashnode"].includes(service.id)) assert.match(body.query, op.write ? /^\s*mutation\b/ : /^\s*query\b/);
      }
    }
  });
}

test("only exact write mode exposes actions on the installed entry point", async t => {
  for (const mode of ["true", "read", "write"]) {
    const client = new Client({ name: "test", version: "1" });
    t.after(() => client.close());
    await client.connect(new StdioClientTransport({ command: process.execPath, args: ["index.mjs"], cwd: import.meta.dirname,
      env: { FLATCLAW_ADDON: "spotify", FLATCLAW_ADDON_MODE: mode, ADDON_TOKEN: token } }));
    assert.equal((await client.listTools()).tools.some(t => t.name === "play"), mode === "write");
  }
});

test("credential formats agree between setup and dispatch, with no Discord self-bot", async t => {
  assert.throws(() => createServer("trello", token));
  assert.throws(() => createServer("trello", `fixture-key:${token}\"`));
  assert.throws(() => createServer("toggl", `name:${token}`));
  assert.throws(() => createServer("spotify", `${token}\n`));
  const seen = [];
  for (const [id, secret, expected] of [
    ["trello", credentials.trello, `OAuth oauth_consumer_key="fixture-key", oauth_token="${token}"`],
    ["toggl", token, `Basic ${Buffer.from(`${token}:api_token`).toString("base64")}`],
    ["discord", credentials.discord, `Bot ${token}`], ["discord", token, `Bearer ${token}`],
  ]) {
    const client = await connect(id, (_, init) => {
      seen.push(init.headers.get("Authorization"));
      return Response.json({ text: token });
    }, "write", secret);
    t.after(() => client.close());
    const { tools } = await client.listTools();
    if (id === "discord" && secret === token) {
      assert.deepEqual(tools.map(t => t.name), ["get_profile", "list_servers"]);
      assert.ok((await client.callTool({ name: "send_message", arguments: { channelId: "123", content: "hello" } })).isError);
    }
    const result = await client.callTool({ name: tools[0].name, arguments: sample(tools[0].inputSchema) });
    assert.deepEqual(seen.splice(0), [expected]);
    assert.ok(result.isError && !JSON.stringify(result).includes(token));
  }
});

test("bodyless, query, JSON, form and POST lookup encodings", async t => {
  const seen = [];
  async function invoke(id, name, args) {
    const client = await connect(id, (url, init) => {
      seen.push({ url, ...init });
      return id === "google_places" ? Response.json({ places: [] }) : new Response(null, { status: 204 });
    }, "write");
    t.after(() => client.close());
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return seen.pop();
  }
  const pause = await invoke("spotify", "pause", { device_id: "a+b&x=1" });
  assert.equal(pause.url.href, "https://api.spotify.com/v1/me/player/pause?device_id=a%2Bb%26x%3D1");
  assert.equal(pause.body, undefined);
  const draft = await invoke("wordpress", "create_draft", { siteId: "42", title: "A & B", content: "a=1" });
  assert.equal(draft.body, "title=A+%26+B&content=a%3D1&status=draft");
  const msg = await invoke("discord", "send_message", { channelId: "42", content: "@everyone" });
  assert.deepEqual(JSON.parse(msg.body), { content: "@everyone", allowed_mentions: { parse: [], replied_user: false } });
  const folder = await invoke("dropbox", "create_folder", { dropboxPath: "/Example" });
  assert.deepEqual(JSON.parse(folder.body), { path: "/Example" });
  const commits = await invoke("github", "list_commits", { owner: "owner", repo: "test", repoPath: "docs/a+b.md", page: 2 });
  assert.equal(commits.url.href, "https://api.github.com/repos/owner/test/commits?page=2&path=docs%2Fa%2Bb.md");
  const lookup = await invoke("google_places", "search_nearby", { type: "cafe", latitude: 40, longitude: -74, radius: 150 });
  assert.equal(lookup.method, "POST");
  assert.equal(lookup.headers.get("X-Goog-Api-Key"), token);
  assert.deepEqual(JSON.parse(lookup.body), { includedTypes: ["cafe"], locationRestriction: { circle: { center: { latitude: 40, longitude: -74 }, radius: 150 } } });
});

test("header pagination returns only a cursor, never a URL", async t => {
  const projectId = "515fb9337c1074f6fd000003";
  const bugsnag = await connect("bugsnag", url => Response.json([], { headers: {
    link: `<https://example.invalid${url.pathname}?offset=untrusted>; rel="next", <${url.origin}${url.pathname}?offset=a%2Bb%3D&other=private>; rel="next"`,
  } }));
  t.after(() => bugsnag.close());
  const page = await bugsnag.callTool({ name: "list_errors", arguments: { projectId } });
  assert.deepEqual(JSON.parse(page.content[0].text), { nextCursor: "a+b=", data: [] });
  for (const [id, name, headers] of [
    ["flyio", "list_apps", { "fly-next-cursor": "123:1:0" }],
    ["sentry", "list_organizations", { link: '<https://example.invalid>; rel="previous"; results="true"; cursor="321:0:0", <https://example.invalid>; rel="next"; results="true"; cursor="123:1:0"' }],
  ]) {
    const client = await connect(id, () => Response.json([], { headers }));
    t.after(() => client.close());
    const result = await client.callTool({ name, arguments: id === "flyio" ? { org_slug: "demo" } : {} });
    assert.deepEqual(JSON.parse(result.content[0].text), { nextCursor: "123:1:0", data: [] });
  }
});

test("nested provider secrets and signed links are stripped, page cursors survive", async t => {
  const client = await connect("zoom", () => Response.json({ next_page_token: "next", data: [{ access_token: "secret",
    join_url: "private", downloadUrl: "private", thumbnail: { url: "https://example.invalid/x?X-Amz-Signature=secret" },
    deploy_hook: "private", session_id: "private", automation_email: "private", serviceExceptionJson: "private",
    environment: { secret: "secret" } }] }));
  t.after(() => client.close());
  const result = await client.callTool({ name: "list_meetings" });
  assert.deepEqual(JSON.parse(result.content[0].text), { next_page_token: "next", data: [{ thumbnail: {} }] });
});

test("no arbitrary operations, path traversal, or credentials in replies", async () => {
  assert.throws(() => createServer("custom", token));
  let calls = 0;
  const client = await connect("lucidchart", () => { calls++; return Response.json({ text: token }); });
  for (const args of [{documentId:".."}, {documentId:"abc?"}, {documentId:"a", url:"b"}]) {
    assert.ok((await client.callTool({ name: "get_document", arguments: args })).isError);
  }
  assert.ok((await client.callTool({ name: "delete_document" })).isError);
  assert.equal(calls, 0);
  const result = await client.callTool({ name: "get_document", arguments: { documentId: "abc" } });
  assert.equal(calls, 1);
  assert.ok(result.isError && !JSON.stringify(result).includes(token));
  await client.close();
});

test("an empty error list is a success, a filled one is a refusal with a fixed sentence", async () => {
  // Cloudflare answers every success with "errors": [].
  const reply = { success: true, errors: [], messages: [], result: [{ name: "example.invalid" }] };
  const ok = await connect("cloudflare", () => Response.json(reply));
  const { tools } = await ok.listTools();
  const args = Object.fromEntries(tools[0].inputSchema.required.map(k => [k, "123"]));
  const listed = await ok.callTool({ name: tools[0].name, arguments: args });
  assert.ok(!listed.isError, JSON.stringify(listed));
  assert.match(listed.content[0].text, /example\.invalid/);
  const refused = await connect("cloudflare", () => Response.json({ success: false, errors: [{ code: 10000, message: "private-fixture" }] }));
  const failed = await refused.callTool({ name: tools[0].name, arguments: args });
  assert.deepEqual([failed.isError, failed.content[0].text], [true, "The provider rejected the request."]);
  // A status chooses the sentence. The provider's own words stay behind.
  const limited = await connect("cloudflare", () => new Response("private-fixture", { status: 429 }));
  const slowed = await limited.callTool({ name: tools[0].name, arguments: args });
  assert.deepEqual([slowed.isError, slowed.content[0].text], [true, "The provider is limiting requests, or the plan's quota is used up. Try again later."]);
});
