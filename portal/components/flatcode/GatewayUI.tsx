import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CodeXml, PanelsTopLeft, Waypoints, type LucideIcon } from "lucide-react";

export interface Option {
  id: string;
  name: string;
}

export async function request<T>(url: string, method = "GET", body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method, signal, cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => {
    throw new Error(`Unexpected FlatClaw Gateway response (HTTP ${response.status}).`);
  });
  if (!response.ok || result?.error || !result) {
    throw new Error(result?.error || `FlatClaw Gateway request failed (HTTP ${response.status}).`);
  }
  return result;
}

export function GatewayLoad<T>({ url, children }: { url: string; children: (data: T) => ReactNode }) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    request<T>(url, "GET", undefined, controller.signal).then(setData).catch((err) => {
      if (!controller.signal.aborted) setError(err.message);
    });
    return () => controller.abort();
  }, [url, attempt]);

  if (data) return children(data);
  return (
    <div className="p-4 text-sm">
      {error ? <ErrorMessage>
        FlatClaw Gateway: {error}{" "}
        <button type="button" className="cursor-pointer underline" onClick={() => {
          setError("");
          setAttempt(attempt + 1);
        }}>Try again</button>
      </ErrorMessage> : <span role="status">Loading FlatClaw Gateway...</span>}
    </div>
  );
}

export function GatewayDialog({ title, pending, close, children }: {
  title: string;
  pending: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(event) => {
      event.preventDefault();
      if (!pending) close();
    }} className="fc-card m-auto w-[min(32rem,92vw)] max-w-none space-y-4 p-5 text-sm text-[hsl(var(--fc-fg-primary))] backdrop:bg-[hsl(var(--pal-offblack)/.55)]">
      <h3 className="fc-title text-lg">{title}</h3>
      {children}
    </dialog>
  );
}

export function GatewayHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="fc-hero fc-dots flex flex-wrap items-center justify-between gap-4 rounded-t-xl p-4 @xl:px-6 @xl:py-5">
      <div className="flex items-center gap-4">
        <div className="hidden size-12 items-center justify-center rounded-xl border border-white/20 bg-white/10 @xl:flex">
          <Waypoints size={27} aria-hidden />
        </div>
        <div>
          <h2 className="fc-title text-xl @xl:text-[22px]">{title}</h2>
          <div className="mt-2 flex items-center gap-2 text-[13px] font-medium text-white/85">
            <CodeXml size={16} aria-hidden /> FlatCode
            <span className="mx-1 h-3 border-l border-white/30" />
            <PanelsTopLeft size={15} aria-hidden /> FlatCoworker
          </div>
        </div>
      </div>
      <svg aria-hidden viewBox="0 0 320 96" className="pointer-events-none absolute right-1/4 hidden h-full text-[hsl(var(--pal-highlight))] @4xl:block" fill="none" stroke="currentColor">
        <path opacity=".45" d="M12 12h72l36 36h83l33-33h52M58 80h32l32-32m78 0 32 32h78M8 48h63l57 57M190 48l57-57M132-8l56 56m-58 56 56-56" />
        {[ [12,12], [58,80], [8,48], [121,48], [201,48], [288,15], [310,80] ].map(([x,y]) => (
          <circle key={x} cx={x} cy={y} r="3" fill="currentColor" opacity=".8" />
        ))}
      </svg>
      {children}
    </div>
  );
}

export function Heading({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <span className="fc-card-title flex items-center gap-2">
      <Icon aria-hidden size={18} className="shrink-0 text-[hsl(var(--brand-accent-deep))]" />
      {children}
    </span>
  );
}

export function ErrorMessage({ children }: { children: ReactNode }) {
  return <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 wrap-anywhere">{children}</p>;
}
