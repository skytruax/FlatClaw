# The contract between the panel and the control server

This is the whole interface between FlatCode (the panel in VS Code) and a FlatClaw control server (the Portal).
The panel track and the server track are built against this file. Change it here first, then in both places, in
the same pull request.

`prototypes/control-stub.mjs` speaks this contract with one made-up user. The files in `panel/` are the client, and
`prototypes/connect.mjs` is the same client without VS Code. All were run with the real engine on December 16, 2026.

## 1. The key

- Form: `flatcode_<id>_<secret>`. `id` is 10 characters and public: it is what the admin pages and the log show.
  `secret` is 32 random bytes in base64url.
- The server stores the `id` and the SHA-256 of the secret. The whole key is shown once, when it is created.
- One key belongs to one user and one device. An administrator creates it, names it, gives it an end date if
  wanted, and can revoke it. Revoking works on the next request.
- The panel keeps it in VS Code's SecretStorage and nowhere else. It never goes into `settings.json`, a config
  file, the engine's environment, a URL or a log line.

Every request carries:

```
Authorization: Bearer flatcode_…
X-FlatCode-Panel: 7.9.1          the version of FlatCode (PUBLISHING.md section 4)
X-FlatCode-Device: <random id>   made by the panel when it connects, so that two laptops can be told apart
```

The server's address must start with `https://`. The panel accepts `http://` only for `localhost`.

## 2. Errors

Every error, on every route, has the OpenAI shape, because the engine shows `message` to the user:

```json
{ "error": { "type": "policy", "code": "model_not_allowed", "message": "Kimi K3.1 Pro is not on your list. Ask your administrator." } }
```

| HTTP | `code` | When | What the panel does |
|---|---|---|---|
| 401 | `unknown_key` | unknown, ended or revoked key | forgets the rules, shows the connect page |
| 403 | `flatcode_off` | FlatCode is off for this user or this server | shows the message |
| 403 | `model_not_allowed`, `tool_not_allowed` | a request for something that is not on the user's list | shows the message, fetches the rules again |
| 426 | `panel_too_old` | the panel is older than the server accepts | asks the user to update FlatCode |
| 429 | `limit_reached` | the user's token limit is used up; `Retry-After` says when it comes back | shows the message |
| 429 | `busy` | no free place at the model; `Retry-After` in seconds | the engine tries again by itself |
| 502 | `upstream_error` | the model or the MCP server failed | shows the message |

Messages are written for the user. They never carry a provider's name for an account, a key or an inner address.

## 3. `GET /api/flatcode/v1/session`

Who the key belongs to, and the rules for that user. The panel calls it when it starts, when VS Code gets the
focus after ten minutes or more, every five minutes while it is open, and after any 401 or 403.

The answer carries an `ETag`. With `If-None-Match` and nothing new, the server answers 304 with no body.

```json
{
  "server": { "name": "Example Company", "approvalsUrl": "https://control.example/me/approvals", "minimumPanel": "7.9.1" },
  "user": { "name": "Ana Reyes" },
  "notice": null,
  "managed": { "providers": true, "mcp": true, "rules": true },
  "instructions": "Our code style is in docs/style.md. Ask before you add a dependency.",
  "config": {
    "enabled_providers": ["flatclaw"],
    "model": "flatclaw/ergo",
    "small_model": "flatclaw/titles",
    "share": "disabled",
    "autoupdate": false,
    "provider": {
      "flatclaw": {
        "name": "FlatClaw",
        "npm": "@ai-sdk/openai-compatible",
        "options": { "baseURL": "${FLATCODE}/openai", "apiKey": "held-by-the-panel" },
        "models": {
          "ergo": { "name": "Amazon Ergo", "reasoning": true, "tool_call": true,
                    "limit": { "context": 524288, "input": 262144, "output": 32000 } },
          "kimi": { "name": "Kimi K3.1 Pro", "reasoning": true, "tool_call": true, "attachment": true,
                    "modalities": { "input": ["text", "image"], "output": ["text"] },
                    "limit": { "context": 524288, "input": 262144, "output": 32000 } },
          "titles": { "name": "GLM-4.7 Flash", "reasoning": true, "tool_call": true,
                      "limit": { "context": 196608, "input": 131072, "output": 32000 } }
        }
      }
    },
    "mcp": {
      "google": { "type": "remote", "url": "${FLATCODE}/mcp/google", "enabled": true, "oauth": false }
    },
    "permission": {
      "edit": "ask",
      "bash": { "*": "ask", "git status*": "allow", "sudo *": "deny" }
    }
  }
}
```

- `config` is a configuration of Kilo's engine, in the engine's own format. The panel writes it into a folder of its
  own that the engine reads last, after the user's and the project's files. The server builds it and is the only place
  that knows the format, so a change of format upstream is a change on the server. It looks at `X-FlatCode-Panel` when
  two formats have to be served at once.
- `${FLATCODE}` is what the panel fills in: the address of its relay (section 6).
- `managed` says what the administrator has reserved. The panel then refuses changes to it and says who manages it.
  `providers`: no providers besides FlatClaw. `mcp`: only the connections in `config`; the person's own are switched
  off. `rules`: what is asked and what is forbidden, and no switch that answers every question with yes.
- `instructions` is text for the agent, from the administrator. It comes on top of the project's `AGENTS.md`.
- Model ids (`ergo`) are ours. The provider's own id, address and key never leave the server.
- `small_model` writes the titles and other short texts. A small, fast model is enough.
- `limit.context` is the model's real window. `limit.input` is where the panel summarizes the session. A smaller
  `context` in its place makes the engine cut answers to 1,024 tokens near the end (measured).
- `notice` is one short line the panel shows once, for example about planned maintenance.

## 4. Models: `/api/flatcode/v1/openai`

`GET /models` lists the user's models in the OpenAI shape. `POST /chat/completions` is OpenAI Chat Completions,
streamed or not. Other OpenAI routes answer 404.

For each request the server, in this order:

1. finds the user by the key, and refuses if FlatCode is off for them;
2. checks `model` against the user's list;
3. checks the user's token limit;
4. takes a place at that model. Waits up to 60 seconds for one, then answers `busy`. A streamed request gets a
   comment line (`: waiting`) every 10 seconds, so that nothing on the way closes it;
5. builds the request to the provider from the fields on this list and drops every other one:
   `messages`, `tools`, `tool_choice`, `parallel_tool_calls`, `temperature`, `top_p`, `stop`, `seed`,
   `response_format`, `reasoning_effort`, `stream`, `stream_options`, `max_tokens`, `max_completion_tokens`.
   It puts in the provider's model id and key, lowers the answer limit to the model's, and asks for usage;
6. passes the answer on as it comes, and stops the provider's request when the panel goes away;
7. adds the counts to the user's day: requests, input, cached input, output. Nothing else is written down.

Prompts and answers are never stored and never logged, not even on an error.

## 5. Connections: `/api/flatcode/v1/mcp/<service>`

MCP over Streamable HTTP, without a session on the server's side. `<service>` is the id of a FlatClaw service
(`google`, `jira`). It exists for a user when the administrator has connected that service for them and allowed it
in FlatCode.

- `tools/list` leaves out what the user may not use: the tools denied to them in FlatClaw, and tools that read or
  write files on the server (section 9 of the architecture).
- `tools/call` checks the same list again. A refused call is a normal MCP result with `isError: true` and one
  sentence for the user.
- A tool that needs approval is not carried out. The server stores the composed request and answers:

  ```
  Not done yet. Sending this email needs approval (FC-204). Tell the user to approve it at
  https://control.example/me/approvals, and do not try again.
  ```

  After the approval the server carries it out with the user's own credentials, as it does for their agent.

## 6. The relay in the panel

The engine never gets the key. The panel runs a small HTTP relay on `127.0.0.1`, on a free port, and gives the
engine `http://127.0.0.1:<port>/<nonce>` in place of `${FLATCODE}`. `nonce` is 24 random bytes, new for every start.

The relay
- answers only paths that begin with the nonce, and only requests whose `Host` is `127.0.0.1:<port>`;
- passes on `/openai/…` and `/mcp/…` to `<server>/api/flatcode/v1/…`, and nothing else;
- removes any `Authorization` header from the engine and adds the key and the two `X-FlatCode` headers;
- streams both ways and keeps nothing;
- tells the panel when the server answers 401 or 403, so that it asks for the rules again.

Why: on Linux, any program of the same user can read another process's starting environment. With the key in the
engine's environment, the agent's own shell could print it. Tried on December 16, 2026: it could, and with the
relay it found nothing in the environment, the process or the files.

## 7. Versions

`v1` in the path changes only when an old panel would break. New fields may be added at any time, and both sides
ignore fields they do not know. The server keeps serving the panels it lists as accepted, from `minimumPanel` on.
