import { z } from "zod";
import { crateId } from "@/lib/flatcode/crates";
import { memberRequest } from "@/lib/flatcode/member-access";
import { publicOrigin } from "@/lib/http/public-origin";
import { CanvasError, disconnectCanvas, issueCode, pluginRequest } from "./bridge";

const noStore = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
// Figma runs the packaged UI in an opaque-origin sandbox. This is NOT
// authentication: only the dedicated bearer endpoint accepts this origin.
const pluginHeaders = {
  ...noStore, Vary: "Origin", "Access-Control-Allow-Origin": "null", "Access-Control-Allow-Methods": "POST",
  "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "300",
};

async function read(req: Request, maxBytes: number): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) throw new CanvasError(400, "Missing request.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "", size = 0;
  try {
    if (Number(req.headers.get("content-length")) > maxBytes) throw new CanvasError(413, "Request too large.");
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return JSON.parse(text + decoder.decode());
      size += chunk.value.byteLength;
      if (size > maxBytes) throw new CanvasError(413, "Request too large.");
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    if (error instanceof CanvasError) throw error;
    throw new CanvasError(400, "Invalid JSON.");
  } finally {
    await reader.cancel();
  }
}

function failure(error: unknown, headers: HeadersInit) {
  // Never return the JSON parser, database, or credential-bearing request.
  const safe = error instanceof CanvasError ? error : new CanvasError(500, "Figma Canvas is unavailable.");
  return Response.json({ error: safe.message }, { status: safe.status, headers });
}

function secure(req: Request) {
  const url = new URL(req.url);
  // The standalone server can see its internal bind address here; use the
  // same ingress headers as publicOrigin, including the external protocol.
  const protocol = req.headers.get("x-forwarded-proto")?.split(",")[0].trim() || url.protocol.slice(0, -1);
  const host = req.headers.get("x-forwarded-host")?.split(",")[0].trim() || req.headers.get("host") || url.host;
  return protocol === "https" && `https://${host}` === publicOrigin(req) && !url.search;
}

export async function memberPairing(req: Request, userId: string | undefined) {
  try {
    const member = memberRequest(req, userId, "application/json");
    if (member instanceof Response) return member;
    if (!secure(req) || req.method !== "POST") throw new CanvasError(403, "Use the HTTPS Portal.");
    const body = z.strictObject({ crateId: z.string().regex(crateId), disconnect: z.literal(true).optional() }).safeParse(await read(req, 1024));
    if (!body.success) throw new CanvasError(400, "Select a FlatCrate.");
    if (body.data.disconnect) {
      disconnectCanvas(member.userId, body.data.crateId);
      return Response.json({ disconnected: true }, { headers: noStore });
    }
    return Response.json(issueCode(member.userId, body.data.crateId), { headers: noStore });
  } catch (error) { return failure(error, noStore); }
}

export async function pluginBridge(req: Request) {
  try {
    if (!secure(req) || req.headers.get("origin") !== "null" || req.headers.has("cookie")) {
      return failure(new CanvasError(403, "Use the paired plugin."), noStore);
    }
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: pluginHeaders });
    if (req.method !== "POST" || req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new CanvasError(415, "Send JSON via POST.");
    }
    const result = await pluginRequest(req.headers.get("authorization") ?? "", max => read(req, max));
    return Response.json(result, { headers: pluginHeaders });
  } catch (error) { return failure(error, pluginHeaders); }
}
