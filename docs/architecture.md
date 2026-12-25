# How PromptPort works

```mermaid
flowchart LR
  client["OpenAI-compatible client"] -->|"App key + chat request"| gateway["PromptPort gateway"]
  gateway -->|"Checks key and permissions"| runner["Official Codex app server"]
  runner -->|"Uses the signed-in Codex account"| openai["OpenAI"]
  gateway -.->|"Streamed text reply"| client
  admin["Admin dashboard"] -->|"Sign-in setup, keys, defaults, usage"| gateway
```

- **App keys stay separate from OpenAI sign-in.** A client receives a PromptPort key, which the gateway stores as a hash. It never receives the admin login or OpenAI device credentials.
- **The client owns conversation history.** It sends the text context for each request. PromptPort passes it to a new ephemeral Codex thread with local tools disabled. It does not store prompt transcripts.
- **The account determines access.** Codex returns a model catalogue and supported effort levels. A catalogue entry does not guarantee account entitlement. A successful test is better evidence for the selected model.
- **Usage has two sources.** Codex allowance is reported by the provider when available. Local per-key totals store reported token counts and separately labelled estimates. See [Usage](usage.md).
- **Local setup and remote sign-in are separate.** The LAN listener can create the first admin. The remote listener cannot. If you expose the service, route HTTPS to the configured remote listener only. See [Install](install.md).
