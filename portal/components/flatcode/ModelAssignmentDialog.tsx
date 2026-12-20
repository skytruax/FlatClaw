import { useState } from "react";
import { ModelChoices, type Assignment, type GatewayData } from "./AccessCard";
import { ErrorMessage, GatewayDialog, GatewayLoad, request } from "./GatewayUI";

export default function ModelAssignmentDialog({ user, close, onSaved }: {
  user: { id: string; email: string };
  close: () => void;
  onSaved: (message: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [draft, setDraft] = useState<Assignment | null>(null);
  const [error, setError] = useState("");
  const url = `/api/portal/users/${encodeURIComponent(user.id)}/gateway`;

  async function save(selection: Assignment) {
    setPending(true);
    setError("");
    try {
      await request(url, "PATCH", selection);
      onSaved(`Models saved for ${user.email}.`);
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save models.");
      setPending(false);
    }
  }

  return (
    <GatewayDialog title="Assign models" pending={pending} close={close}>
      <p className="font-semibold wrap-anywhere">{user.email}</p>
      <GatewayLoad<GatewayData> url={url}>
        {data => {
          const { modelIds, defaultModelId, reasoning } = draft ?? data.access;
          const valid = modelIds.includes(defaultModelId) && modelIds.every(id => data.models.some(m => m.id === id));
          return (
            <fieldset disabled={pending} className="min-w-0 space-y-4">
              <p className="text-xs text-[hsl(var(--fc-fg-secondary))]">FlatClaw Gateway connects both apps to the providers below.</p>
              <ModelChoices data={data} draft={{ modelIds, defaultModelId, reasoning }} edit={setDraft} />
              {!data.access.enabled && <p className="text-xs text-amber-900">Access will stay disabled. <a className="underline" href={`/admin/users/${encodeURIComponent(user.id)}#gateway-access`}>Manage access and device keys</a>.</p>}
              {error && <ErrorMessage>{error}</ErrorMessage>}
              <button type="button" className="fc-btn fc-btn-primary w-full" disabled={!valid}
                onClick={() => save({ modelIds, defaultModelId, reasoning })}>{pending ? "Saving..." : "Save models"}</button>
            </fieldset>
          );
        }}
      </GatewayLoad>
      <div className="flex justify-end"><button type="button" disabled={pending} className="fc-btn fc-btn-secondary" onClick={close}>Close</button></div>
    </GatewayDialog>
  );
}
