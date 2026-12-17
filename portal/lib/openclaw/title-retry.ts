/**
 * What the second request for a session title adds, when the model spent the
 * first one's 64 tokens on thinking and returned no text.
 *
 * Self-hosted: switch thinking off. That is an SGLang chat-template argument,
 * and a hosted endpoint rejects fields it does not know. Hosted: some models
 * always think, so give them room for it. Amazon Ergo needed up to 1,000
 * tokens and then returned a title 24 times out of 24 (2026-12-16).
 */
export function titleRetry(hosted: boolean): Record<string, unknown> {
  return hosted ? { max_tokens: 2000, reasoning_effort: "low" } : { max_tokens: 400, chat_template_kwargs: { enable_thinking: false } };
}
