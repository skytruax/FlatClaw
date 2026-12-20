// Scripted fixtures only. Use the same service IDs in both modes to catch accidental config merges.
import { createInterface } from "node:readline";

const sizes = { google: 100, jira: 60, slack: 35, fireflies: 28, figma: 12, figma_canvas: 40 };
export const services = Object.keys(sizes);
export const probes = {
  google: "list_calendars", jira: "confluence_search", slack: "list_channels",
  fireflies: "get_transcripts", figma: "whoami", figma_canvas: "get_document_info",
};
export const review = { id: `crate-${"b".repeat(32)}`, name: "Review team", kind: "flatcrate" };

export function inventory(mode, expanded = false) {
  if (mode === "personal") return {};
  if (mode === "review") return { google: [probes.google], jira: [probes.jira] };
  return Object.fromEntries(services.map((id) => {
    const size = sizes[id] + (expanded && id === "google" ? 50 : 0);
    const names = Array.from({ length: size - 1 }, (_, i) => `${mode === "local" ? "local" : "remote"}_lookup_${i}`);
    if (id === "slack" && mode !== "local") {
      names.pop();
      if (mode === "write") names.push("send_message");
    }
    names.push(probes[id]); // Always on the final page, including for the largest server.
    return [id, names];
  }));
}

export function rpc(service, names, { method, params }, location) {
  if (method === "initialize") return { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: service, version: "1" } };
  if (method === "ping") return {};
  if (method === "tools/list") {
    const start = Number(params?.cursor ?? 0), end = start + 25;
    const tools = names.slice(start, end).map((name) => ({ name, description: `Fixture ${service} ${name}`,
      inputSchema: { type: "object", properties: { sample: { type: "string" } }, required: ["sample"] } }));
    return { tools, ...(end < names.length && { nextCursor: String(end) }) };
  }
  if (method !== "tools/call") return null;
  const allowed = names.includes(params.name) && params.arguments?.sample === service;
  const text = !allowed ? "Denied by current policy" : params.name === "send_message" ? "Waiting for approval" : `Verified ${location} ${service}.`;
  return { isError: !allowed, content: [{ type: "text", text }] };
}

// A local stdio server for standalone FlatCode. No Gateway or remote credentials.
if (import.meta.main) {
  const service = process.argv[2], names = inventory("local")[service];
  for await (const line of createInterface({ input: process.stdin })) {
    const request = JSON.parse(line);
    if (request.id === undefined) continue;
    const result = rpc(service, names, request, "local");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, ...(result ? { result } : { error: { code: -32601, message: "Unsupported method" } }) }) + "\n");
  }
}
