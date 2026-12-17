/**
 * The whole text of long messages.
 *
 * `chat.history` shortens every text over 8,000 characters (about 1,100
 * words), ends it with "...(truncated)..." and marks the entry
 * `__openclaw.truncated`. The stored transcript keeps the whole message, and
 * `chat.message.get` returns it. Only what a person reads in the chat is
 * fetched; the output of a tool stays short.
 */
interface GatewayCaller {
  call(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown>;
}
export interface HistoryEntry {
  role?: string;
  __openclaw?: { id?: string; truncated?: boolean };
}

export async function withFullText<T extends HistoryEntry>(client: GatewayCaller, sessionKey: string, entries: T[]): Promise<T[]> {
  return Promise.all(entries.map(async (entry) => {
    const id = entry.__openclaw?.id;
    if (!entry.__openclaw?.truncated || !id || (entry.role !== "assistant" && entry.role !== "user")) return entry;
    try {
      const r = (await client.call("chat.message.get", { sessionKey, messageId: id })) as { ok?: boolean; message?: T };
      if (r.ok && r.message) return r.message;
      console.warn(`[chat.history] ${sessionKey}: the gateway has no full text for message ${id}; showing the shortened one`);
    } catch (err) {
      // One message that cannot be fetched must not take the whole chat away.
      console.error(`[chat.history] ${sessionKey}: could not read the full text of message ${id}:`, err);
    }
    return entry;
  }));
}
