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
```

- **App keys stay separate from OpenAI sign-in.** A client receives a PromptPort key, which the gateway stores as a hash. It never receives the admin login or OpenAI device credentials.
- **Profiles isolate sign-ins.** Each profile starts its own Codex process on demand with a dedicated home and empty working directory. Main keeps the original data paths. Extra profiles use server-generated IDs. App requests select a profile exclusively from the stored key record. A failed request never moves to another profile.
- **The client owns history.** The gateway normalises Chat Completions and Responses into a conversation and sends each request to a fresh ephemeral thread. Images travel separately from the text. PromptPort does not store transcripts in its database.
- **Functions stay with the client.** Isolated threads disable built-in tools. PromptPort passes only the declared function descriptions to Codex. A matching function request interrupts the turn and returns the name and arguments for the app to validate. No client-supplied function runs on the server.
- **One queue serves the installation.** Requests wait in arrival order. The queue keeps no durable jobs. Client disconnects, key rotation and lost permissions cancel affected work. Thread IDs route concurrent events to their own reply stream.
- **The account determines access.** Codex returns a model catalogue and supported effort levels. A catalogue entry does not guarantee account entitlement. A successful test is better evidence for the selected model.
- **Usage has two sources.** Codex allowance is reported by the provider when available. Local per-key totals store reported token counts and separately labelled estimates. See [Usage](usage.md).
- **Local setup and remote sign-in are separate.** The LAN listener can create the first admin. The remote listener cannot. If you expose the service, route HTTPS to the configured remote listener only. See [Install](install.md).

## Server updates

`launcher.mjs` supervises one HTTP process and holds an exclusive lock for the volume. The authenticated dashboard can ask it to check or install a version. The launcher accepts no user-provided download URLs, paths or shell commands. It fetches the latest stable GitHub release asset, verifies its Ed25519 signature against the bundled public key before decompression, and checks the release version and runtime compatibility.

The signed package contains application sources and dashboard files. The launcher revalidates the saved package and unpacks it into a new private temporary directory on every start. It reuses the read-only production dependencies. It never runs a package manager during an update. The image supplies the launcher, verifier, Node and Codex.

Before switching, the old server drains existing work and closes SQLite. The launcher publishes a checked SQLite snapshot and records a pending trial in `/data/.updates`. The trial serves only health probes until database checks, static file checks and two rounds of probes on every configured listener pass. Only then does the launcher commit the new active version and open the server to clients. An interrupted trial restores its snapshot before a normal start. [Recovery and backup instructions](install.md#recovery) cover manual intervention.
