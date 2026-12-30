# How PromptPort works

```mermaid
flowchart LR
  client["OpenAI-compatible client"] -->|"App key + chat request"| gateway["PromptPort gateway"]
  gateway -->|"Checks key and permissions"| queue["Bounded request queue"]
  queue -->|"Key selects its profile"| runner["Profile's Codex app server"]
  runner -->|"Uses the signed-in Codex account"| openai["OpenAI"]
  runner -.->|"Text or a requested client function"| gateway
  gateway -.->|"JSON or streamed events"| client
  admin["Admin dashboard"] -->|"Sign-in setup, keys, defaults, usage"| gateway
  gateway -->|"Admin session only · private socket"| gemini["Google Antigravity agent"]
  gateway -->|"Admin session only · private socket"| claude["Claude Code terminal"]
```

- **App keys stay separate from provider credentials.** A client receives a PromptPort key, which the gateway stores as a hash. It never receives the admin login, device credentials or upstream API keys.
- **Profiles isolate sign-ins.** Each ChatGPT profile starts its own Codex process on demand with a dedicated home and empty working directory. Main keeps the original data paths. Extra profiles use server-generated IDs. App requests select a profile exclusively from the stored key record. A failed request never moves to another profile.
- **The app API stays on ChatGPT.** Old 0.4.0 Gemini and Claude profiles can expose usage history and allow explicit credential removal. Requests using their keys stop before model discovery or queue entry.
- **The client owns history.** The gateway normalises Chat Completions and Responses into a conversation and starts a fresh ephemeral Codex thread. Images travel separately from the text. PromptPort does not store transcripts in its database.
- **Functions stay with the client.** Isolated threads disable built-in tools. PromptPort forwards only declared functions. It returns a single function name and arguments for the app to validate. No client-supplied function runs on the server.
- **One queue serves the installation.** Requests wait in arrival order. The queue keeps no durable jobs. Client disconnects, key rotation and lost permissions cancel affected work. Thread IDs route concurrent events to their own reply stream.
- **The account determines access.** Codex returns the available model catalogue and supported effort levels. A catalogue entry does not guarantee account entitlement. A successful test is better evidence for the selected model.
- **Usage has two sources.** Codex allowance is reported by the provider when available. Local per-key totals store reported token counts and separately labelled estimates. See [Usage](usage.md).
- **Local setup and remote sign-in are separate.** The LAN listener can create the first admin. The remote listener cannot. If you expose the service, route HTTPS to the configured remote listener only. See [Install](install.md).

## Interactive agents

The dashboard uses same-origin, session-protected POST requests with no browser API CORS grant. Each worker gets a derived owner ID and a random window ID. Only one window can control an agent at once. Taking over starts a fresh session and discards the previous output. Each worker has its own non-root container with an empty temporary workspace and a separate private account volume. The gateway mounts only its socket volume read-only. Workers never receive a PromptPort session cookie, app key or direct access to the dashboard database.

The Gemini service delegates sign-in and account storage to Google’s unmodified Antigravity executable. It reads quota with the CLI usage command and opens a conversation over the Agent Client Protocol. The UI lists only Gemini choices reported by that session. File, shell and MCP client capabilities are absent. Permission requests are declined. The chat displays answer chunks as text.

The Claude service starts the unmodified Claude Code terminal in safe mode with built-in model tools disabled. A sandboxed frame renders the session with locally served xterm.js assets. Only a private message channel connects that frame to the dashboard. Terminal packets are acknowledged in sequence so a transport retry cannot submit a line twice. All CLI authentication choices stay in the native interface.

The official tools can retain state in their account volumes. PromptPort stores no agent prompts, codes or terminal transcript in its SQLite database. A Compose rebuild updates the worker code, pins and terminal assets.

## Server updates

`launcher.mjs` supervises one HTTP process and holds an exclusive lock for the volume. The authenticated dashboard can ask it to check or install a version. The launcher accepts no user-provided download URLs, paths or shell commands. It fetches the latest stable GitHub release asset, verifies its Ed25519 signature against the bundled public key before decompression, and checks the release version and runtime compatibility.

The signed package contains application sources and dashboard files. The launcher revalidates the saved package and unpacks it into a new private temporary directory on every start. It reuses the read-only production dependencies. It never runs a package manager during an update. The image supplies the launcher, verifier, Node and Codex.

Before switching, the old server drains existing work and closes SQLite. The launcher publishes a checked SQLite snapshot and records a pending trial in `/data/.updates`. The trial serves only health probes until database checks, static file checks and two rounds of probes on every configured listener pass. Only then does the launcher commit the new active version and open the server to clients. An interrupted trial restores its snapshot before a normal start. [Recovery and backup instructions](install.md#recovery) cover manual intervention.
