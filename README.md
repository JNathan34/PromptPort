# PromptPort

PromptPort is a planned, self-hosted gateway for connecting OpenAI-compatible apps to a signed-in Codex agent.

The first milestone is a local prototype that can send a text prompt from Open WebUI and stream the reply. PromptPort would issue separate, revocable keys for client apps; those keys would authenticate to PromptPort, not to OpenAI. Each person would sign in through the official Codex client with their own account, subject to its supported integrations and usage limits.

## Status

Design stage. No working gateway, billing behaviour, or client compatibility has been verified yet. Other providers are not part of the first milestone.
