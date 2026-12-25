# Connect a client

In PromptPort, create a key with **All** permissions, or **Restricted** with **Models → Read** and **Chat completions → Write**. In your client, choose **OpenAI-compatible** or **OpenAI** with a custom Base URL.

| Field | Value |
| --- | --- |
| Base URL | The value in PromptPort’s **Connect** tab, including `/v1` |
| API key | Your PromptPort app key |
| Model | Pick a listed OpenAI model or use `promptport-codex` for the saved default. |

Use the local base URL for clients on your network; use your own remote URL only if you configured remote access. A domain is not required locally. The client’s backend must be able to reach whichever URL you use. A container on your server cannot use its own localhost to reach a different container. Keep keys and the admin login separate.

Supported: GET `/v1/models`; POST `/v1/chat/completions` for text messages with or without streaming. Model list-only keys cannot send chats. Clients that require the Responses API, tool calls, structured responses, multimodal requests, embeddings, or a fixed OpenAI hostname aren’t compatible.

**Open WebUI example:** use Admin Panel → Settings → Connections → OpenAI-compatible connection, enter the URL and key, and pick an available model. Refresh the connection’s model list if you only see the old entry. Set up other clients using the same values if they support a custom Chat Completions endpoint.

## Key permissions

- **All** can list models and send chat completions. It does not provide dashboard or account access.
- **Read only** can list models. It cannot send prompts.
- **Restricted** lets you allow each supported endpoint separately. If Models is disabled, a compatible client may need the model ID entered manually.

You can edit an active key’s permissions without issuing a new key. Existing keys keep their previous access after an upgrade.

## Choosing a model

**Connect → OpenAI models** lists the text models returned by Codex. Listings can be cached by Codex and do not guarantee access on your plan; **Test model** sends one short request to check. You can copy a model ID for clients without discovery. **Set as default** changes what existing clients using `promptport-codex` receive; a model chosen explicitly by a client is unaffected. Select **Automatic** and save to go back to the native Codex default.

### Thinking effort

Under **Connect → OpenAI models**, pick a model and one of the thinking levels its Codex listing reports. **Set as default** applies the model and effort to requests that use `promptport-codex`. To restore normal Codex selection, pick **Automatic** and **Model default**, then save. Clients that choose a named model use that model’s default effort unless they send an explicit override.

Clients that accept extra Chat Completions parameters can send `reasoning_effort` in the request JSON. Open **Example API request** to copy an example. Unsupported levels are rejected before inference. Test prompts consume the connected account’s allowance but aren’t assigned to an application key.
