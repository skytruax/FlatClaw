import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/config";
import { readInferenceSettings, saveInferenceSettings, clearInferenceSettings } from "@/lib/settings/inference";
import { pushInferenceSettings } from "@/lib/settings/push-inference";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The inference wiring as JSON, for scripts: the same two steps the admin
 * Settings form runs (save, then write into every gateway). Admin only.
 * GET masks the key; POST takes { url, modelId, contextWindow, maxOutputTokens,
 * imageModelId, api, apiKey } (apiKey absent = keep, null = remove; the other
 * optional ones absent = their default); DELETE forgets the saved values.
 */
function masked() {
  const s = readInferenceSettings();
  return { ...s, apiKey: s.apiKey ? `set (${s.apiKey.length} chars)` : null };
}

export async function GET() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (session.user.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  return NextResponse.json({ ok: true, inference: masked() });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (session.user.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const body = (await req.json().catch(() => null)) as {
    url?: string | null; modelId?: string; contextWindow?: number; maxOutputTokens?: number | null; imageModelId?: string | null;
    api?: string | null; apiKey?: string | null;
  } | null;
  if (!body || !("url" in body)) return NextResponse.json({ error: "bad request: url is required (null = no model server)" }, { status: 400 });
  try {
    saveInferenceSettings({
      url: body.url ?? null, modelId: body.modelId, contextWindow: body.contextWindow, maxOutputTokens: body.maxOutputTokens,
      imageModelId: body.imageModelId, api: body.api ?? null, apiKey: body.apiKey,
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
  const pushed = await pushInferenceSettings({ keyReplaced: body.apiKey !== undefined });
  return NextResponse.json({ ok: pushed.failed.length === 0, inference: masked(), pushed });
}

export async function DELETE() {
  const session = await auth();
  if (!session?.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (session.user.role !== "admin") return NextResponse.json({ error: "forbidden" }, { status: 403 });
  clearInferenceSettings();
  const pushed = await pushInferenceSettings({ keyReplaced: true });
  return NextResponse.json({ ok: pushed.failed.length === 0, inference: masked(), pushed });
}
