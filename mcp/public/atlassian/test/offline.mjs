import assert from "node:assert/strict";

const workspace = "https://example.atlassian.net";
const cloudId = "11223344-a1b2-3b33-c444-def123456789";
const oauth = process.env.TEST_JIRA_AUTH === "oauth";
const binding = process.env.TEST_JIRA_BINDING ?? "a".repeat(64);
const page = "<h2>Intro</h2><p>Old</p><ac:layout><h2>Keep</h2></ac:layout>";
const image = Buffer.from("89504e470d0a1a0a", "hex");
globalThis.fetch = async (input, init) => {
  assert.equal(init.redirect, "error");
  assert.equal(init.cache, "no-store");
  assert.equal(init.credentials, "omit");
  assert.ok(init.signal);
  if (input === "https://portal.example/api/internal/jira-token") {
    assert.equal(init.headers.Authorization, "Bearer synthetic-cap");
    return Response.json({ ok: true, workspace_url: workspace, binding, ...(oauth
      ? { auth: "oauth", cloud_id: cloudId, access_token: "synthetic-token" }
      : { auth: "form", email: "test@example.org", api_token: "synthetic-token" }) });
  }
  const { origin, pathname, searchParams } = new URL(input);
  const path = oauth ? pathname.replace(/^\/ex\/(jira|confluence)\/[^/]+/, "") : pathname;
  assert.equal(origin, oauth ? "https://api.atlassian.com" : workspace);
  if (oauth) assert.equal(pathname, `/ex/${path.startsWith("/wiki/") ? "confluence" : "jira"}/${cloudId}${path}`);
  assert.equal(init.headers.Authorization, oauth ? "Bearer synthetic-token" : `Basic ${Buffer.from("test@example.org:synthetic-token").toString("base64")}`);
  if (init.method !== "GET") {
    assert.equal(init.method, "POST");
    const data = JSON.parse(init.body);
    if (path === "/rest/api/3/changelog/bulkfetch") {
      assert.deepEqual(data.issueIdsOrKeys, ["TEST-1"]);
      return Response.json({ issueChangeLogs: [{ issueId: "1", changeHistories: [{ created: "today" }] }] });
    }
    assert.ok(["/rest/api/3/search/jql", "/rest/api/3/search/approximate-count"].includes(path));
    assert.ok(data.jql);
    return Response.json({ count: 1, issues: [{ key: "TEST-1", fields: { summary: "ok" } }] });
  }
  if (path.endsWith("/TEST-400")) return new Response("private-marker", { status: 403 });
  if (path.endsWith("/TEST-401")) return Response.json({ echo: "synthetic-token" });
  if (path.endsWith("/TEST-402")) return Response.json({ status: "PENDING_HUMAN_APPROVAL" });
  if (path.endsWith("/TEST-403")) return Response.redirect("https://other.example", 302);
  if (path.endsWith("/TEST-404")) return new Response("{}", { headers: { "content-length": "5000000" } });
  if (path.endsWith("/TEST-405")) return new Response('{"echo":"synthetic\\u002dtoken"}');
  if (path === "/rest/api/3/issue/TEST-1") return Response.json({ key: "TEST-1", fields: {
    created: "2026-01-01", status: { name: "Done" }, summary: "ok", customfield_1: 42,
    attachment: [{ id: "7", filename: "image.png", content: "https://other.example" }],
  }, names: { customfield_1: "Points" } });
  if (path.endsWith("/changelog")) return Response.json({ isLast: true, values: [
    { created: "2026-01-02", items: [{ field: "status", fromString: "Open", toString: "Done" }] },
  ] });
  if (path.endsWith("/transitions")) return Response.json({ transitions: [{ id: "2", name: "Done" }] });
  if (path.endsWith("/field")) return Response.json([{ id: "customfield_1", name: "Points" }]);
  if (path.endsWith("/context")) return Response.json({ values: [{ id: "1", isGlobalContext: true }] });
  if (path.endsWith("/option")) return Response.json({ values: [{ id: "1", value: "Example" }] });
  if (path.endsWith("/user/search")) return Response.json([]);
  if (path === "/wiki/api/v2/spaces") return Response.json({ results: [{ id: "1", key: "TEST" }] });
  if (path === "/wiki/api/v2/spaces/1/pages") return Response.json(searchParams.get("cursor") ?
    { results: [{ id: "2", parentId: "1" }] } : { results: [{ id: "1" }], _links: { next: "https://other.example/?cursor=next" } });
  if (path === "/wiki/api/v2/pages/1") return Response.json({ id: "1", title: "Doc", version: { number: 4 },
    body: { storage: { value: searchParams.get("version") === "1" ? "<p>First</p>" : page } } });
  if (oauth) {
    assert.notEqual(path, "/rest/api/3/project/picker");
    if (path === "/wiki/api/v2/pages/1/attachments") return Response.json({ results: [{ id: "att7", title: "file", mediaType: "image/png" }] });
    if (path === "/wiki/api/v2/pages/1/direct-children") return Response.json(searchParams.get("cursor")
      ? { results: [{ id: "1", type: "page" }] }
      : { results: [{ id: "2", type: "folder" }], _links: { next: "https://other.example/?cursor=second" } });
    if (path === "/wiki/api/v2/pages/1/footer-comments") return Response.json({ results: [{ id: "5" }] });
    if (path === "/wiki/api/v2/pages/1/inline-comments") return Response.json({ results: [{ id: "6" }] });
    if (path === "/wiki/api/v2/footer-comments/5/children") return Response.json({ results: [{ id: "7", parentCommentId: "5" }] });
    if (path === "/wiki/api/v2/footer-comments/1") return new Response(null, { status: 404 });
    if (path === "/wiki/api/v2/inline-comments/1") return Response.json({ id: "1" });
    if (path === "/wiki/api/v2/pages/1/labels") return Response.json({ results: [{ name: "test" }] });
    if (path.startsWith("/wiki/rest/api/content/")) assert.ok(path.endsWith("/download"));
  }
  if (path.endsWith("/child/attachment")) return Response.json({ results: [{ id: "att7", title: "image.png" }] });
  if (path === "/rest/api/3/attachment/content/7" || path === "/wiki/rest/api/content/1/child/attachment/7/download") {
    assert.equal(searchParams.get("redirect"), "false");
    return new Response(image);
  }
  return Response.json({ path, query: Object.fromEntries(searchParams) });
};
await import("../build/index.js");
