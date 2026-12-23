"use client";

import Link from "next/link";
import { Fragment, memo, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { FolderOpen, History, MessageSquarePlus, Paperclip, Send, ShieldCheck, Square, X } from "lucide-react";
import { SidebarTabs } from "../sidebar/SidebarTabs";
import { ErrorMessage, GatewayDialog } from "../flatcode/GatewayUI";
import BrowserFiles from "./BrowserFiles";
import { Bubble, type ChatBubble } from "./ChatPanel";
import { connect, type Gateway } from "./browser-gateway";
import { checkAttachments, runTurn, type Attachment, type Exchange, type Proposal } from "./browser-turn";

type Member = { account: string; agent: string; identity: string; history?: string; admin?: boolean };
type Chats = { revision: string; model: string; selected: number; threads: Exchange[][] };
type Review = Proposal & { decide: (allow: boolean) => void };
const muted = "text-[hsl(var(--fc-fg-secondary))]";
const message = (err: unknown) => err instanceof Error ? err.message : "The request did not complete.";

function ApprovalLink({ request }: { request?: string }) {
  return <Link href={request ? `/me/approvals?request=${request}` : "/me/approvals"} prefetch={false}
    target="_blank" rel="noopener noreferrer" className="fc-btn fc-btn-sm fc-btn-secondary">
    <ShieldCheck aria-hidden size={15} /> {request ? "View request" : "Approval queue"}
  </Link>;
}

export default function GatewayChat(member: Member) {
  const [project, setProject] = useState("personal");
  const [memory, setMemory] = useState(new Map<string, Chats>());
  const [expired, setExpired] = useState(false);
  const [automaticReads, setAutomaticReads] = useState(true);
  const [setup, setSetup] = useState(false);
  const [connected, setConnected] = useState<Pick<Gateway, "active" | "connections" | "webTools">>();
  const main = `agent:${member.agent}:main`;
  function invalidate() {
    setMemory(new Map());
    setExpired(true);
  }

  return <div className="mx-auto flex h-[calc(100dvh-6rem)] min-h-[720px] w-full max-w-[1500px] flex-col gap-3 p-3 sm:min-h-[540px] sm:p-4">
    <header className="flex flex-wrap items-center gap-2">
      <h1 className="fc-title mr-auto text-lg">{member.history ? "OpenClaw history" : "Browser chat"}</h1>
      <Link href={member.history ? "/me/chat" : `/me/chat?session=${encodeURIComponent(main)}`} prefetch={false}
        className="fc-btn fc-btn-sm hover:underline"><History aria-hidden size={15} /> {member.history ? "Back to browser chat" : "OpenClaw history"}</Link>
      <Link href="/me/scheduled" target="_blank" rel="noopener noreferrer" prefetch={false} className="fc-btn fc-btn-sm hover:underline">Scheduled tasks</Link>
      <button type="button" className="fc-btn fc-btn-sm fc-btn-secondary" onClick={() => setSetup(true)}>Tools &amp; services</button>
      <ApprovalLink />
    </header>
    {setup && <GatewayDialog title="Tools & services" pending={false} close={() => setSetup(false)}>
      {!expired && !member.history && connected?.active.id === project && <section>
        <h3 className="mb-2 font-semibold">Active connections for {connected.active.name} ({connected.connections.length})</h3>
        {connected.connections.length ? <ul className="divide-y rounded-lg border px-3">
          {connected.connections.map(({ id, name, mode }) => <li key={id} className="flex items-center justify-between gap-2 py-2">
            <span className="min-w-0 break-words font-medium">{name}
              {mode && <small className={`block ${muted}`}>{mode === "write" ? "Read & write" : "Read only"}</small>}
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs"><span className="size-2 rounded-full bg-emerald-500" />Connected</span>
          </li>)}
        </ul> : <p>No service connections for this project.</p>}
        {!!connected.webTools.length && <p className="mt-2">Built in: {connected.webTools.map(name => name === "web_search" ? "Web search" : "Public page reading").join(", ")}. Only use public information. Search terms or URLs leave your organization.</p>}
      </section>}
      <p>Choose a model that supports tools. Your project determines which connected services it can use.</p>
      <a href="/me/flatcrates#connections" target="_blank" rel="noopener noreferrer" className="fc-btn fc-btn-primary">Connect accounts</a>
      <p>Built-in tools can create PDFs, run isolated Python calculations, summarize numbers and count text when enabled by your administrator. PDFs start in Local files. Upload one only when you want to share it.</p>
      <label className="flex items-center gap-2"><input type="checkbox" checked={automaticReads} onChange={e => setAutomaticReads(e.target.checked)} />Auto-approve lookups and direct service requests</label>
      <p className={`text-xs ${muted}`}>Turn this off to review lookups, calculations and direct requests in this tab. Results go to the model. File tools ask first. Team changes run with your assigned access unless the Gateway holds them for approval.</p>
      <div className="flex justify-end"><button type="button" className="fc-btn fc-btn-secondary" onClick={() => setSetup(false)}>Close</button></div>
      {member.admin && <div className="flex flex-wrap gap-3 border-t pt-3 text-sm">
        <Link target="_blank" rel="noopener noreferrer" className="underline" href="/admin/settings#built-in-tools">Manage built-ins</Link>
        <Link target="_blank" rel="noopener noreferrer" className="underline" href="/admin/settings">Installed services</Link>
        <Link target="_blank" rel="noopener noreferrer" className="underline" href="/admin/users">Member access</Link>
        <Link target="_blank" rel="noopener noreferrer" className="underline" href="/admin/flatcrates">FlatCrate grants</Link>
      </div>}
    </GatewayDialog>}
    {expired ?
      <ErrorMessage>Your account or access changed. <button type="button" className="underline" onClick={() => location.reload()}>Reload browser chat</button></ErrorMessage> :
      member.history ? <Archive key={member.history} {...member} sessionKey={member.history} invalidate={invalidate} /> :
      <Workspace key={project} {...member} project={project} changeProject={setProject} memory={memory} automaticReads={automaticReads} onConnect={setConnected}
        save={(key, chats) => setMemory(previous => new Map(previous).set(key, chats))} invalidate={invalidate} />}
  </div>;
}

function Workspace({ account, agent, identity, project, memory, save, changeProject, invalidate, automaticReads, onConnect }: Member & {
  onConnect: (current?: Pick<Gateway, "active" | "connections" | "webTools">) => void;
  automaticReads: boolean;
  project: string; memory: Map<string, Chats>; save: (key: string, chats: Chats) => void;
  changeProject: (id: string) => void; invalidate: () => void;
}) {
  const [gateway, setGateway] = useState<Gateway>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const expired = useEffectEvent(invalidate);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const expire = () => {
      if (signal.aborted) return;
      controller.abort();
      expired();
    };
    let current: Gateway | undefined;
    let checking = false;
    const verify = async () => {
      if (!current || checking || document.hidden || signal.aborted) return;
      checking = true;
      try {
        await current.revalidate();
      } catch (error) {
        // A lost connection or one bad answer from the server is not a change of
        // access: the chats stay and the next check tries again. A real change
        // (sign-out, revoked access, new assignments) already expired the tab,
        // because the Gateway client calls expire() for those answers itself.
        if (!signal.aborted) console.warn("Could not recheck Gateway access. Trying again at the next check.", error);
      } finally {
        checking = false;
      }
    };
    connect(account, agent, project, signal, expire).then(result => {
      if (signal.aborted) return;
      current = result;
      onConnect({ active: result.active, connections: result.connections, webTools: result.webTools });
      setGateway(result);
    }, err => {
      if (!signal.aborted) setError(message(err));
    });
    document.addEventListener("visibilitychange", verify);
    window.addEventListener("focus", verify);
    window.addEventListener("pageshow", verify);
    const timer = setInterval(verify, 60_000);
    return () => {
      controller.abort();
      onConnect();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", verify);
      window.removeEventListener("focus", verify);
      window.removeEventListener("pageshow", verify);
    };
  }, [account, agent, project, attempt, onConnect]);

  if (error) return <ErrorMessage>{error} <button type="button" className="underline" onClick={() => {
    setError(""); setAttempt(n => n + 1);
  }}>Retry connection</button></ErrorMessage>;
  if (!gateway) return <p role="status" className={`p-4 text-sm ${muted}`}>Connecting to FlatClaw Gateway...</p>;
  const previous = memory.get(gateway.scopeKey);
  const chats = previous?.revision === gateway.revision ? previous :
    { revision: gateway.revision, model: gateway.defaultModel.id, selected: 0, threads: [[]] };
  return <Conversation key={chats.selected} gateway={gateway} chats={chats} agent={agent} account={account} identity={identity}
    changeProject={changeProject} automaticReads={automaticReads} save={next => save(gateway.scopeKey, next)} />;
}

function Conversation({ gateway, chats, account, agent, identity, changeProject, save, automaticReads }: Member & {
  automaticReads: boolean;
  gateway: Gateway; chats: Chats;
  changeProject: (id: string) => void; save: (chats: Chats) => void;
}) {
  const { active, models, services } = gateway;
  const model = models.find(m => m.id === chats.model) ?? gateway.defaultModel;
  const provider = model.source;
  const thread = chats.threads[chats.selected];
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [review, setReview] = useState<Review>();
  const [partial, setPartial] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [showFiles, setShowFiles] = useState(false);
  const [tools, setTools] = useState(true);
  const [revision, setRevision] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const editor = useRef<string | null>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const run = useRef<AbortController | null>(null);
  const busy = !!status;

  useLayoutEffect(() => () => run.current?.abort(), []);
  useEffect(() => {
    const element = transcript.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [thread, status, partial]);

  function attach(items: Attachment[]) {
    if (run.current) return;
    const next = [...attachments, ...items];
    try {
      checkAttachments(next);
      setError("");
      setAttachments(next);
      setShowFiles(false);
    } catch (err) {
      setError(message(err));
    }
  }

  async function send() {
    const question = draft.trim();
    if (run.current || !question) return;
    const controller = new AbortController();
    const { signal } = controller;
    run.current = controller;
    setStatus("Preparing message...");
    setError("");
    try {
      let current = thread;
      const exchange = await runTurn(gateway, model, thread, question, attachments, signal, {
        automaticReads, isDirty: name => editor.current === "" || editor.current === name,
        reconciled: items => { current = items; },
        status: setStatus, progress: setPartial, refresh: () => setRevision(n => n + 1),
        consent: proposal => new Promise((resolve, reject) => {
          signal.throwIfAborted();
          const abort = () => reject(signal.reason);
          signal.addEventListener("abort", abort, { once: true });
          setReview({ ...proposal, decide(allow) {
            signal.removeEventListener("abort", abort);
            setReview(undefined);
            resolve(allow);
          } });
        }),
      }, tools);
      signal.throwIfAborted();
      if (exchange.approval) window.dispatchEvent(new Event("flatclaw:approvals-refresh"));
      save({ ...chats, threads: chats.threads.map((items, index) => index === chats.selected ? [...current, exchange] : items) });
      setDraft("");
      if (!exchange.statusOnly) setAttachments([]);
    } catch (err) {
      setError(signal.aborted ? "Stopped. Any tool already submitted may still complete." : message(err));
    } finally {
      run.current = null;
      setReview(undefined);
      setPartial("");
      setStatus("");
    }
  }

  return <>
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-[1_1_9rem] text-xs font-semibold">Project
        <select className="fc-input mt-1" value={active.id} disabled={busy} onChange={e => changeProject(e.target.value)}>
          {gateway.projects.map(root => <option key={root.id} value={root.id}>{root.kind === "personal" ? "Personal" : `FlatCrate: ${root.name}`}</option>)}
        </select>
      </label>
      <label className="min-w-0 flex-[1_1_9rem] text-xs font-semibold">Model
        <select className="fc-input mt-1" value={model.id} disabled={busy} onChange={e => save({ ...chats, model: e.target.value })}>
          {models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      <label className="min-w-0 flex-[1_1_10rem] text-xs font-semibold">Chats in this tab
        <select className="fc-input mt-1" value={chats.selected} disabled={busy} onChange={e => save({ ...chats, selected: Number(e.target.value) })}>
          {chats.threads.map((items, index) => <option key={index} value={index}>{items[0]?.question.slice(0, 70) || "New conversation"}</option>)}
        </select>
      </label>
      <button type="button" disabled={busy || !thread.length} className="fc-btn fc-btn-secondary" onClick={() => save({
        ...chats, selected: chats.threads.length, threads: [...chats.threads, []],
      })}><MessageSquarePlus aria-hidden size={16} /> New chat</button>
      <button type="button" aria-expanded={showFiles} disabled={busy} className="fc-btn fc-btn-secondary lg:hidden" onClick={() => setShowFiles(!showFiles)}>
        <FolderOpen aria-hidden size={16} /> Workspace
      </button>
    </div>
    <div className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] gap-3 lg:grid-cols-[300px_minmax(0,1fr)]">
      <SidebarTabs agentId={agent} targetUserId={account} activeSessionKey={`agent:${agent}:main`} className={`min-h-0 min-w-0 ${showFiles ? "flex" : "hidden lg:flex"}`}
        gatewayFiles={<BrowserFiles key={gateway.scopeKey} scopeKey={gateway.scopeKey} roots={gateway.roots} busy={busy}
          requestFiles={gateway.files} revision={revision} editor={editor} onAttach={(file, source) => attach([{ file, source }])} />} />
      <section aria-label="Gateway chat" className={`fc-card min-h-0 min-w-0 flex-col overflow-y-auto ${showFiles ? "hidden lg:flex" : "flex"}`}>
        <div className={`flex items-center gap-2 border-b border-[hsl(var(--fc-bg-tertiary))] px-4 py-2 text-xs wrap-anywhere ${muted}`}>
          <span className="mr-auto min-w-0"><strong>{provider}</strong> / {model.tools ? `Services: ${services.join(", ") || "none connected"}` : "This model cannot use tools. Attach files directly."}</span>
          {model.tools && <label className="flex shrink-0 items-center gap-1.5">
            <input type="checkbox" checked={tools} disabled={busy} onChange={e => setTools(e.target.checked)} /> Use tools
          </label>}
        </div>
        <div ref={transcript} role="log" aria-label="Conversation" className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 wrap-anywhere sm:p-6">
          {!thread.length && !busy && <div className="mx-auto flex h-full max-w-md flex-col justify-center gap-2 text-center">
            <h2 className="fc-title text-xl">What should we work on?</h2>
            <p className={`text-sm ${muted}`}>Chat history clears when you reload or leave. Each project has its own chats and local files.</p>
            {tools && model.tools && gateway.webTools.includes("web_search") && <p className={`text-sm ${muted}`}>Ask to search the web using public terms only.</p>}
            {tools && model.tools && <p className={`text-xs ${muted}`}>File tools ask first. {automaticReads ? "Permitted lookups and direct requests can run automatically." : "Lookups and direct requests ask first."} The Gateway holds selected changes for review.</p>}
          </div>}
          {thread.map(({ question, answer, attachments, actions, approval }, index) => <Fragment key={index}>
            <TurnMessage identity={identity} text={question} files={attachments} />
            {actions.length > 0 && <p className={`text-xs ${muted}`}>{actions.join(" / ")}</p>}
            <TurnMessage identity={identity} text={answer} />
            {approval && <ApprovalLink request={approval} />}
          </Fragment>)}
          {busy && <>
            <TurnMessage identity={identity} text={draft.trim()} files={attachments.map(a => a.file.name)} />
            {partial && <TurnMessage identity={identity} text={partial} streaming />}
            <p role="status" className={`text-xs ${muted}`}>{status}</p>
          </>}
        </div>
        <form className="space-y-2 border-t border-[hsl(var(--fc-bg-tertiary))] p-3" onSubmit={event => { event.preventDefault(); void send(); }}>
          {error && <ErrorMessage>{error}</ErrorMessage>}
          {!!attachments.length && <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto text-xs">
            {attachments.map(({ file, source }, index) => <button type="button" key={index} disabled={busy} aria-label={`Remove ${file.name}`}
              onClick={() => setAttachments(items => items.filter((_, i) => i !== index))}
              className="flex min-w-0 items-center gap-1 rounded-md bg-[hsl(var(--fc-bg-soft))] px-2 py-1 text-left wrap-anywhere">
              {source}: {file.name} <X aria-hidden size={14} className="shrink-0" />
            </button>)}
          </div>}
          <textarea className="fc-input max-h-40 resize-y" rows={2} value={busy ? "" : draft} disabled={busy} aria-label="Message"
            placeholder="Message FlatClaw" onChange={e => setDraft(e.target.value)} onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
            }} />
          <div className="flex items-center gap-2">
            <input ref={input} type="file" hidden multiple aria-label="Chat attachments" disabled={busy} onChange={e => {
              attach(Array.from(e.target.files ?? [], file => ({ file, source: "This device" })));
              e.target.value = "";
            }} />
            <button type="button" disabled={busy} aria-label="Attach files" title="Attach files" className="fc-btn fc-btn-secondary" onClick={() => input.current?.click()}>
              <Paperclip aria-hidden size={16} />
            </button>
            <span className={`mr-auto min-w-0 text-xs wrap-anywhere ${muted}`}>{attachments.length ? `Send shares the selected files with ${model.name}.` :
              `Text up to 256 KiB${model.images ? " or images" : ""}. 4 MiB total.`}</span>
            {busy ? <button type="button" className="fc-btn fc-btn-secondary" onClick={() => run.current?.abort()}><Square size={14} aria-hidden /> Stop</button> :
              <button disabled={!draft.trim()} type="submit" className="fc-btn fc-btn-primary"><Send aria-hidden size={15} /> Send</button>}
          </div>
        </form>
      </section>
    </div>
    {review && <GatewayDialog title="Review tool request" pending={false} close={() => review.decide(false)}>
      <p className="wrap-anywhere"><strong>{review.source} / {review.name}</strong><br />{active.name} / {model.name} ({provider})</p>
      <p>{review.effect}</p>
      <pre dir="ltr" className="max-h-[40dvh] overflow-auto rounded-md bg-[hsl(var(--fc-bg-soft))] p-3 text-xs whitespace-pre-wrap wrap-anywhere">{JSON.stringify(review.args, null, 2)}</pre>
      <div className="flex justify-end gap-2">
        <button type="button" className="fc-btn fc-btn-secondary" onClick={() => review.decide(false)}>Deny</button>
        <button type="button" className="fc-btn fc-btn-primary" onClick={() => review.decide(true)}>Allow once</button>
      </div>
    </GatewayDialog>}
  </>;
}

// Saved exchanges keep the same props, so typing or a streamed chunk does not
// parse the markdown of the whole thread again.
const TurnMessage = memo(function TurnMessage({ identity, text, files, streaming }: { identity: string; text: string; files?: string[]; streaming?: boolean }) {
  return <Bubble restricted identityName={identity} bubble={{ id: "", timestamp: 0, role: files ? "user" : "assistant", text, tools: [], streaming,
    attachments: files?.map(fileName => ({ fileName, mimeType: "", dataUrl: "" })) }} />;
});

type Session = { sessionKey: string; title: string | null; description: string | null; isMain: boolean };

// This view only fetches history. It must not open an OpenClaw stream,
// mutate sessions, or mount a second composer for a Gateway user.
function Archive({ account, agent, identity, sessionKey, invalidate }: Member & { sessionKey: string; invalidate: () => void }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [bubbles, setBubbles] = useState<ChatBubble[]>();
  const [error, setError] = useState("");
  const expire = useEffectEvent(invalidate);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read(path: string) {
      const response = await fetch(`/api/portal/sessions${path}`, {
        headers: { "x-flatclaw-account": account }, cache: "no-store", redirect: "error", credentials: "same-origin", signal,
      });
      signal.throwIfAborted();
      if (response.status === 401 || response.status === 403) expire();
      if (!response.ok) throw new Error(`Could not load OpenClaw history (HTTP ${response.status}).`);
      const result = await response.json();
      signal.throwIfAborted();
      return result;
    }
    let checking = false;
    async function load() {
      if (checking || signal.aborted) return;
      checking = true;
      try {
        const list = await read("");
        if (list.agentId !== agent) return expire();
        setSessions(list.sessions.filter((s: Session) => s.sessionKey.startsWith(`agent:${agent}:`)));
        const data = await read(`/${encodeURIComponent(sessionKey)}/history`);
        if (data.sessionKey !== sessionKey) throw new Error("The selected session is unavailable.");
        setBubbles(data.bubbles);
        setError("");
      } catch (err) {
        if (!signal.aborted) {
          setBubbles(undefined);
          setError(message(err));
        }
      } finally {
        checking = false;
      }
    }
    void load();
    window.addEventListener("focus", load);
    window.addEventListener("pageshow", load);
    return () => {
      controller.abort();
      window.removeEventListener("focus", load);
      window.removeEventListener("pageshow", load);
    };
  }, [account, agent, sessionKey]);
  return <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,28%)_minmax(0,1fr)] gap-3 lg:grid-cols-[300px_minmax(0,1fr)] lg:grid-rows-1">
    <nav className="fc-card overflow-y-auto p-2" aria-label="OpenClaw sessions">
      {sessions.map(s => <Link key={s.sessionKey} prefetch={false} replace scroll={false} href={`/me/chat?session=${encodeURIComponent(s.sessionKey)}`}
        aria-current={s.sessionKey === sessionKey ? "page" : undefined} className="block rounded-lg p-2 text-sm wrap-anywhere hover:bg-[hsl(var(--fc-bg-soft))] aria-[current=page]:bg-[hsl(var(--brand-accent)/.12)]">
        {s.title || (s.isMain ? "Main" : s.sessionKey.split(":").at(-1))}
        <span className={`line-clamp-2 text-xs ${muted}`}>{s.description}</span>
      </Link>)}
    </nav>
    <div className="fc-card min-w-0 space-y-4 overflow-y-auto p-4 wrap-anywhere">
      <h2 className="fc-card-title">Past conversation (read only)</h2>
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {bubbles?.map(bubble => <Bubble key={bubble.id} restricted identityName={identity} bubble={bubble} />)}
      {!error && !bubbles?.length && <p role="status" className={`text-sm ${muted}`}>{bubbles ? "No messages in this session." : "Loading history..."}</p>}
    </div>
  </div>;
}
