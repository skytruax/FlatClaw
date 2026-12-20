// Loaded only by the standalone Portal child of managed.mjs.
const localFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.href === "https://example.atlassian.net/rest/api/3/myself" && (init?.method ?? "GET") === "GET") {
    return Promise.resolve(Response.json({ accountId: "example-office", emailAddress: "office@example.org", active: true }));
  }
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("Unexpected external request in Portal fixture");
  return localFetch(input, { ...init, redirect: "error" });
};
