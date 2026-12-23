import type { Exchange } from "./browser-turn";
import { jiraReason } from "@/lib/openclaw/services/jira/rejection";

const jiraConfirmation = /^Created Jira issue \[([A-Z][A-Z0-9_]{0,63}-[1-9][0-9]{0,23})\]\(https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.atlassian\.net\/browse\/\1\)\.$/;

export function jiraReceipt(service: string, name: string, text: unknown): text is string {
  return service === "jira" && (name === "create_issue" || name === "jira_create_issue") &&
    typeof text === "string" && jiraConfirmation.test(text);
}

// Only thread-owned references can select records. Never return inbox rows,
// titles, request bodies, confirmation references or arbitrary provider text.
export async function refreshApprovals(history: Exchange[], account: string, agent: string, signal: AbortSignal, stale: () => never) {
  const requests = new Map<string, NonNullable<Exchange["write"]>>();
  for (const turn of history) {
    if (turn.approval && turn.write) requests.set(turn.approval, turn.write);
  }
  const answers = new Map<string, string>();
  const missing = "Not found in the current approval queue. I can't confirm the outcome. Check the service before taking any further action.";
  const unavailable = "I couldn't check the approval queue. The outcome is unconfirmed. Do not submit the action again.";
  signal.throwIfAborted();
  let inbox;
  try {
    const response = await fetch("/api/portal/approvals", {
      method: "GET", mode: "same-origin", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
    });
    signal.throwIfAborted();
    if (response.status === 401 || response.status === 403) stale();
    if (response.ok) inbox = await response.json();
  } catch (error) {
    // Network loss and malformed replies must not leave an old decision in context.
    if (!(error instanceof TypeError || error instanceof SyntaxError)) throw error;
  }
  signal.throwIfAborted();
  if (inbox && (inbox.targetUserId !== account || inbox.agentId !== agent)) stale();
  const loaded = Array.isArray(inbox?.pending) && Array.isArray(inbox?.resolved);
  if (loaded) {
    for (const pending of [true, false]) {
      for (const row of pending ? inbox.pending : inbox.resolved) {
        if (row?.origin !== "flatcode" || row.requestedByAgentId !== agent) continue;
        const id = row.toolCallId;
        const request = requests.get(id);
        if (!request || row.service !== request.service || row.toolName !== request.name) continue;
        // A duplicate or contradictory record is not proof of completion.
        if (answers.has(id)) {
          answers.set(id, unavailable);
          continue;
        }
        let answer = unavailable;
        if (pending) {
          if (row.decision === undefined) answer = "Pending human approval. The action has not run. Review the original request in the approval queue.";
        } else {
          switch (row.decision) {
            case "approved": answer = "Approved, but execution is not yet confirmed. Do not submit the action again."; break;
            case "done": answer = jiraReceipt(request.service, request.name, row.executionSummary) ? row.executionSummary :
              "The Gateway confirmed completion. No further details or link were provided."; break;
            case "failed": {
              const reason = row.service === "jira" && jiraReason(row.rejection);
              answer = reason ? `Jira rejected the request. ${reason}` : "The Gateway reported a failure. Completion is unconfirmed. Check the service before taking any further action.";
              break;
            }
            case "denied": answer = "Denied. The action was not performed."; break;
            case "expired": answer = "The request expired without approval. The action was not performed."; break;
          }
        }
        answers.set(id, answer);
      }
    }
  }
  return history.map(turn => {
    if (!turn.approval || !turn.write) return turn;
    const status = answers.get(turn.approval) ?? (loaded ? missing : unavailable);
    return { ...turn, answer: `${turn.write.service}: ${turn.write.name} (${turn.approval}). ${status}` };
  });
}

// Keep acknowledgements and status questions away from both inference and
// discovery. A new, unrelated request still goes through the normal turn.
function followUp(question: string) {
  const text = question.toLowerCase().replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
  if (/\b(approved|denied|rejected|signed off|clicked approve|hit approve|gave approval|accepted it)\b/.test(text)) return true;
  if (/^(?:please )?(?:approve|deny|proceed|continue|go ahead|done|status|update|any updates?|what happened|whats next|now what|check again|check now|try again|link|ticket|issue|url|key|id)(?: please| now| it| that)?$/.test(text)) return true;
  const target = /\b(it|that|this|they|request|change|action|ticket|issue|approval)\b/.test(text);
  const checking = /\b(did|has|have|was|were|is|are|check|verify|confirm)\b/.test(text);
  if (checking && (target || /\byou\b/.test(text)) &&
      /\b(through|work|worked|run|ran|happen|succeed|succeeded|fail|failed|finish|finished|complete|completed|executed?|submit|submitted|created?|open|opened|filed|posted|send|sent|updated|saved|done|pending|successful|yet|do it|in jira)\b/.test(text)) return true;
  if (/\b(?:create|file|open|submit|draft|add|make) (?:a |an |another |the )?(?:new |different |second |separate )?(?:jira )?(?:issue|ticket|request)\b/.test(text)) return false;
  if (/\b(?:jira|ticket|issue|request|approval) (?:status|key|id|number|link|url|result)\b/.test(text)) return true;
  if (/\b(?:the |its |current |latest |approval )(?:status|outcome|result|decision|receipt|confirmation)(?: now| yet| please)?$/.test(text) ||
      /\bstatus of (?:it|that|this|(?:the |my |our )?(?:last |original )?(?:request|ticket|approval|issue|action))\b/.test(text)) return true;
  if (target && /\b(what happened|any updates?|check on|where is|wheres|go through|went through)\b/.test(text)) return true;
  return /\b(what|whats|where|wheres|which|show|give|send|share|get|find|provide|check|any|confirm|see|have|need|want)\b/.test(text) &&
    /\b(approval|ticket|issue|link|url|key|number|id)(?: please| now| yet| (?:for|to|was) (?:it|that|this)| you created)?$/.test(text);
}

export function statusAnswer(history: Exchange[], question: string) {
  const refs = new Set(question.toUpperCase().match(/\bFC-[A-F0-9]{20}\b/g));
  if (!refs.size && (!history.some(turn => turn.write) || !followUp(question))) return;
  const answers: string[] = [];
  const byReference = refs.size > 0;
  for (const { write, approval, answer } of history) {
    if (!write || (byReference && (!approval || !refs.delete(approval)))) continue;
    answers.push(approval ? answer : `${write.service}: ${write.name}. ${answer}`);
  }
  if (refs.size) answers.push("I couldn't match that reference to a Gateway request in this chat. Check the approval queue.");
  return answers.join("\n\n");
}
