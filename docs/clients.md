# Connect a client

In PromptPort, create a key with **Chat and models** permission. In your client, choose **OpenAI-compatible** or **OpenAI** with a custom Base URL.

| Field | Value |
| --- | --- |
| Base URL | The value in PromptPort’s **Connect** tab, including `/v1` |
| API key | Your PromptPort app key |
| Model | `promptport-codex` |

The client’s backend must be able to reach this URL. A container on your server cannot use its own localhost to reach a different container. Keep keys and the admin login separate.

Supported: GET `/v1/models`; POST `/v1/chat/completions` for text messages with or without streaming. Model list-only keys cannot send chats. Clients that require the Responses API, tool calls, structured responses, multimodal requests, embeddings, or a fixed OpenAI hostname aren’t compatible.

**Open WebUI example:** use Admin Panel → Settings → Connections → OpenAI-compatible connection, enter the URL and key, and pick `promptport-codex`. Set up other clients using the same values if they support a custom Chat Completions endpoint.
