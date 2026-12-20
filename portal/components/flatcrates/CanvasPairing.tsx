"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export default function CanvasPairing({ crateId, name, paired }: { crateId: string; name: string; paired: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!code) return;
    const timer = setTimeout(() => setCode(""), 5 * 60_000);
    return () => clearTimeout(timer);
  }, [code]);

  async function change(disconnect: boolean) {
    setPending(true);
    setCode("");
    setError("");
    try {
      const response = await fetch("/api/portal/me/figma-canvas", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", redirect: "error",
        body: JSON.stringify({ crateId, ...(disconnect && { disconnect: true }) }),
      });
      if (!response.ok) throw new Error("Pairing unavailable");
      if (disconnect) router.refresh();
      else setCode((await response.json()).code);
    } catch {
      setError("Could not update Figma Canvas. Check your access and try again over HTTPS.");
    } finally { setPending(false); }
  }

  return <div className="space-y-2 border-t border-[hsl(var(--fc-bg-tertiary))] pt-3 text-sm">
    <p>{paired ? `Figma Canvas is paired with ${name}.` : `Open the FlatClaw plugin in the Figma file you want to use with ${name}.`}</p>
    {code && <><p>Enter this one-time code in the plugin within five minutes. Do not share it or paste it in chat.</p>
      <code className="block select-all rounded bg-[hsl(var(--fc-bg-soft))] p-2 wrap-anywhere">{code}</code></>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <div className="flex flex-wrap gap-2">
      {code && <button type="button" className="fc-btn fc-btn-sm fc-btn-secondary" onClick={() => { setCode(""); router.refresh(); }}>Hide and check pairing</button>}
      <button type="button" disabled={pending} className="fc-btn fc-btn-sm fc-btn-secondary" onClick={() => change(paired || !!code)}>
        {paired ? "Disconnect Canvas" : code ? "Cancel pairing" : "Pair Figma Canvas"}
      </button>
    </div>
  </div>;
}
