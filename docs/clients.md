# Connect an app

Create a key under **API keys**, then open **Connect**. Your client needs a custom OpenAI-compatible base URL and the relevant endpoint permission.

| Field | Value |
| --- | --- |
| Base URL | The address under **Connect**, including `/v1` |
| API key | The PromptPort key for this app |
| Model | A listed model ID or the profile’s default alias below |

## Choose a provider

Open **Overview → Providers** to add a provider or switch profiles. Each app key belongs to the profile selected when you create it. Switching the dashboard never moves another app. Use a separate OpenAI-compatible connection and a new PromptPort app key for each provider.

| Profile | Default alias | Setup |
| --- | --- | --- |
| ChatGPT | `promptport-codex` | Choose **Connect ChatGPT** and follow OpenAI’s device sign-in. Existing profiles continue to use Codex. |
| Gemini | `promptport-gemini` | Choose **Gemini → Add**. Create or select a [Google AI Studio key](https://aistudio.google.com/apikey) for a **Free Tier** project. Keep [billing](https://aistudio.google.com/projects) off. |
| Claude | `promptport-claude` | Choose **Claude → Add** only if you have API access. Check [Console credits and billing](https://platform.claude.com/spending/billing), then create a [Console API key](https://platform.claude.com/keys/api-keys). |

Use the HTTPS or localhost dashboard to enter a provider key. **Check key and connect** verifies the model list without sending a chat. **Send test prompt** makes a real request. Once it works, open **API keys → Create key**. Paste only the new PromptPort key into the client. You can disconnect from Overview to remove the saved provider key from this installation. Revoke the upstream key at its issuer if needed.

**Avoid unexpected costs.** [Gemini API billing](https://aistudio.google.com/docs/billing) is separate from the Gemini chat plan. For Claude, [eligible plans include API credits](https://support.claude.com/en/articles/8977456-how-do-i-pay-for-my-claude-api-usage), but free chat alone does not include them. Use an organization with only included credits, no auto-reload, no purchased balance and no invoicing. Skip Claude if unsure. PromptPort cannot verify billing settings or enforce a spending cap. If you enable paid usage at the provider later, existing keys may generate charges. Requests never fall back to a different provider.

## Client address

Use a base URL the client’s backend can reach. Localhost in a container points back to that container. A domain is optional on a LAN. For access away from home, see [remote access](install.md#optional-remote-access).

For **Open WebUI**, open Admin Panel → Settings → Connections. Add an OpenAI connection with the base URL and key. Allow **Models** and **Chat Completions**. Refresh model discovery if only the old entry appears.

## Chatbox Web

In **Settings → Model Provider → OpenAI**, paste a PromptPort key with **Models** and **Chat Completions** access. Use your HTTPS origin for **API Host**, for example `https://promptport.example.com`. Chatbox adds the path itself. Check that the preview ends in `/v1/chat/completions` with only one `/v1`. Choose **Fetch** to discover models, then **Check** and select a model your server lists.

PromptPort 0.3.2 and later allow `https://web.chatboxai.app` by default. For other apps that call the gateway directly from the browser, configure [browser origins](install.md#browser-clients). Only give keys to clients you trust. For SDKs and server-side apps, use the full base URL ending in `/v1`.

If a browser reports a network error, check that the proxy forwards `OPTIONS` without a login or redirect and preserves CORS headers on errors and streams. A successful preflight returns 204. The actual call sends `Authorization: Bearer YOUR_KEY` and still checks its permissions.

## App keys

| Permission | Method and path | Action |
| --- | --- | --- |
| Models | `GET /v1/models` | List models |
| Chat Completions | `POST /v1/chat/completions` | Send a conversation using `messages` |
| Responses | `POST /v1/responses` | Send a stateless request using `input` |

**All** enables all three endpoints. **Read only** enables model listing. **Restricted** lets you pick endpoints individually. Without Models access you may need to type the model ID manually. App keys cannot access the admin dashboard.

Under **API keys → Edit**, rename an app or change its permissions without changing the key. **Rotate key** immediately invalidates the previous secret and reveals its replacement once. Save the new key and update the app. **Revoke key** disables the key permanently. Rotation, revocation and loss of write permission cancel affected queued and active requests. The provider may still count work already done. All three actions retain usage history.

Keys from 0.1.x keep their original endpoints. To enable Responses on an existing key, choose **Edit → Restricted → Responses → Write** and save.

## Examples

**Connect → Example API request** builds JSON, cURL, Python and JavaScript examples for the selected model, effort and endpoint. For these shell examples, set `PROMPTPORT_BASE` to your base URL without a trailing slash and `PROMPTPORT_KEY` to an app key in a private environment. Keep keys out of browser bundles and public logs.

### Chat Completions

```sh
curl "$PROMPTPORT_BASE/chat/completions" \
  -H "Authorization: Bearer $PROMPTPORT_KEY" \
  -H "Content-Type: application/json" \
  --data '{"model":"promptport-codex","messages":[{"role":"user","content":"Hello"}]}'
```

Read `choices[0].message.content`. For streaming, send `"stream":true`, read `choices[0].delta` chunks and stop at `[DONE]`. To request a final reported usage chunk, include `"stream_options":{"include_usage":true}`.

### Responses

```sh
curl -N "$PROMPTPORT_BASE/responses" \
  -H "Authorization: Bearer $PROMPTPORT_KEY" \
  -H "Content-Type: application/json" \
  --data '{"model":"promptport-codex","instructions":"Answer briefly.","input":"Hello","store":false,"stream":true}'
```

Read typed server-sent events, including `response.output_text.delta` and a terminal `response.completed` or `response.failed`. For ordinary JSON, omit `stream` and read text from `output[0].content[0].text`. The OpenAI SDK provides an `output_text` helper.

Supply a string or a list of message items in `input`. Replay prior output items with the next input for conversation history. Each call is independent. Storage, background jobs, conversation IDs, response retrieval and `previous_response_id` are unavailable.

## Models and thinking effort

The dashboard lists text models reported by the selected provider. The catalogue is cached for up to two minutes. A listing does not guarantee plan access. **Test model** sends a short request using the selected settings and consumes allowance without adding to an app key’s totals.

A client using `promptport-codex` follows the dashboard’s saved model and effort. To restore native selection, choose **Automatic** and **Model default**, then save. A named client model uses that model’s own default effort. Override the effort with `reasoning_effort` in Chat Completions or `reasoning.effort` in Responses. Use a level listed for the chosen model.

## Inputs and outputs

- Send up to 100 conversation items. The JSON body limit is 4 MiB. The normalised conversation, including decoded documents, function definitions and schema, must fit 80,000 characters.
- Include up to four inline attachments in user messages. Only base64 data URLs are accepted. PromptPort does not download remote URLs, read local paths or resolve file IDs.
- For images, select a model labelled **images**. Use PNG, JPEG or WebP. Chat Completions accepts `{"type":"image_url","image_url":{"url":"data:image/png;base64,…"}}`. Responses accepts `{"type":"input_image","image_url":"data:image/png;base64,…"}`.
- For documents, use UTF-8 plain text, Markdown, CSV or JSON. Chat Completions accepts `{"type":"file","file":{"filename":"notes.md","file_data":"data:text/markdown;base64,…"}}`. For Responses, use `{"type":"input_file","filename":"notes.md","file_data":"data:text/markdown;base64,…"}`. PDFs and office binaries are unsupported.
- For object output, use `response_format.type = "json_schema"` with `response_format.json_schema.schema` in Chat Completions, or `text.format.type = "json_schema"` with `text.format.schema` in Responses. Choose an object schema supported by the selected provider. Validate the result in your app. Schemas and functions cannot be combined in one request.
- Embeddings, audio, generated images, provider-hosted tools and multiple completions are outside this gateway. Sampling temperature is not forwarded. Gemini and Claude use `max_completion_tokens` or `max_tokens` for Chat Completions and `max_output_tokens` for Responses, defaulting to 8,192 and capped at 16,384. Codex does not take an output limit. A reply that reaches its limit has Chat Completions finish reason `length` or Responses status `incomplete`. These options cannot enforce a spending limit.

### Client functions

Send up to 32 distinct function tools. For Responses, a tool can look like this.

```json
{
  "type": "function",
  "name": "lookup_colour",
  "description": "Look up an item's colour",
  "parameters": {
    "type": "object",
    "properties": {"item": {"type": "string"}},
    "required": ["item"]
  }
}
```

For Chat Completions, put the name, description and parameters inside `{"type":"function","function":{…}}`. Use automatic tool choice or `"none"`. Forced selection, strict argument validation and parallel calls are unsupported. The gateway returns at most one requested function per turn. When functions are enabled, streamed text is buffered until the provider chooses between text and a function. For Gemini, preserve the full function call including any `extra_content.google.thought_signature` when sending back results.

1. Inspect the returned `function_call` item or assistant `tool_calls`. Treat names and arguments as untrusted. Check them against the expected schema and authorise the operation in your app.
2. Execute allowed functions in your client. PromptPort never runs your functions.
3. Resend the conversation including the returned call. Append a Responses `function_call_output` with the matching `call_id` and string `output`, or a Chat Completions `tool` message with matching `tool_call_id` and text `content`.

## Failures

An unsupported input returns 400, a missing or revoked key 401, a denied endpoint 403 and oversized input 413. For 429, honour `Retry-After` and see [queue settings](install.md#request-queue). If streaming has already begun, handle a Chat Completions error chunk or `response.failed`. Partial output is not a completed answer.
