# Connect an app

Create a key under **API keys**, then open **Connect**. Your client needs a custom OpenAI-compatible base URL and the relevant endpoint permission.

| Field | Value |
| --- | --- |
| Base URL | The address under **Connect**, including `/v1` |
| API key | The PromptPort key for this app |
| Model | A listed model ID or the profile’s default alias below |

## Choose a provider

**ChatGPT** supports account sign-in. Choose **Overview → Connect ChatGPT**, open the OpenAI link or scan the QR code under **Scan on another device**, then enter your device code on OpenAI’s page. Once connected, send a test prompt and create a PromptPort app key. A model of `promptport-codex` uses the profile’s saved default. Each app key stays on the profile that issued it.

**Settings → Models** shows which providers can issue standard app keys. Only ChatGPT is enabled. Opening the details of another provider leaves your current profile and its defaults unchanged.

- **Gemini**. [Google’s subscription pilot](https://aistudio.google.com/docs/google-ai-plan-in-other-apps) covers a list of eligible apps that excludes PromptPort. [Google’s Antigravity FAQ](https://antigravity.google/docs/faq/) also rules out using its sign-in for a general model gateway.
- **Claude**. [Anthropic’s authentication rules](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use) exclude routing third-party app requests through a personal Claude login. Any [included API credits](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans) are separate from chat usage.

PromptPort has no paid fallback or provider-key form. See the [0.5.0 upgrade notes](install.md#upgrading-from-050) if you previously used a built-in chat.

## Upgrading from 0.4.0

ChatGPT sign-ins, PromptPort app keys and the server address stay the same. PromptPort no longer accepts provider API keys. Gemini and Claude profiles created in 0.4.0 cannot send requests, and their app keys never switch to another account. Empty profiles are hidden and don’t take a profile slot.

If an old profile has a saved credential or app key history, select it using the **Account profile** menu. It is marked **inactive**.

1. Open **API keys → Usage** to export any history you want to keep.
2. On **Overview**, choose **Remove saved key** if present. This deletes the local copy. Revoke the original credential with its issuer too. Backups may contain earlier copies.
3. Under **API keys**, revoke any remaining app keys. You can then remove the profile from **Settings → Account profiles**.

## Client address

Use a base URL the client’s backend can reach. Localhost in a container points back to that container. A domain is optional on a LAN. For access away from home, see [remote access](install.md#optional-remote-access).

For **Open WebUI**, open Admin Panel → Settings → Connections. Add an OpenAI connection with the base URL and key. Allow **Models** and **Chat Completions**. Refresh model discovery if only the old entry appears.

## Browser apps

Give keys only to trusted clients. Set the [allowed browser origins](install.md#browser-clients) on the server. Some clients add `/v1` to the host automatically. Check that the final path contains exactly one `/v1`, as in `/v1/chat/completions`. Client-side discovery needs **Models** access and sending messages needs the appropriate write permission.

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

Open **Settings → Models → ChatGPT → Edit models** or **Connect → OpenAI models**. Both views share one editor. Select a model and thinking effort, then choose **Set as default**. The dashboard lists text models reported by Codex. The catalogue is cached for up to two minutes. A listing does not guarantee plan access. **Test model** sends a short request using the selected settings and consumes allowance without adding to an app key’s totals.

A client using `promptport-codex` follows the dashboard’s saved model and effort. To restore native selection, choose **Automatic** and **Model default**, then save. A named client model uses that model’s own default effort. Override the effort with `reasoning_effort` in Chat Completions or `reasoning.effort` in Responses. Use a level listed for the chosen model.

## Inputs and outputs

- Send up to 100 conversation items. The JSON body limit is 4 MiB. The normalised conversation, including decoded documents, function definitions and schema, must fit 80,000 characters.
- Include up to four inline attachments in user messages. Only base64 data URLs are accepted. PromptPort does not download remote URLs, read local paths or resolve file IDs.
- For images, select a model labelled **images**. Use PNG, JPEG or WebP. Chat Completions accepts `{"type":"image_url","image_url":{"url":"data:image/png;base64,…"}}`. Responses accepts `{"type":"input_image","image_url":"data:image/png;base64,…"}`.
- For documents, use UTF-8 plain text, Markdown, CSV or JSON. Chat Completions accepts `{"type":"file","file":{"filename":"notes.md","file_data":"data:text/markdown;base64,…"}}`. For Responses, use `{"type":"input_file","filename":"notes.md","file_data":"data:text/markdown;base64,…"}`. PDFs and office binaries are unsupported.
- For object output, use `response_format.type = "json_schema"` with `response_format.json_schema.schema` in Chat Completions, or `text.format.type = "json_schema"` with `text.format.schema` in Responses. Choose an object schema supported by the selected provider. Validate the result in your app. Schemas and functions cannot be combined in one request.
- Embeddings, audio, generated images, provider-hosted tools and multiple completions are outside this gateway. Sampling temperature is not forwarded. Codex does not accept a client-defined output token limit.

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

For Chat Completions, put the name, description and parameters inside `{"type":"function","function":{…}}`. Use automatic tool choice or `"none"`. Forced selection, strict argument validation and parallel calls are unsupported. The gateway returns at most one requested function per turn. When functions are enabled, streamed text is buffered until the provider chooses between text and a function.

1. Inspect the returned `function_call` item or assistant `tool_calls`. Treat names and arguments as untrusted. Check them against the expected schema and authorise the operation in your app.
2. Execute allowed functions in your client. PromptPort never runs your functions.
3. Resend the conversation including the returned call. Append a Responses `function_call_output` with the matching `call_id` and string `output`, or a Chat Completions `tool` message with matching `tool_call_id` and text `content`.

## Failures

An unsupported input returns 400, a missing or revoked key 401, a denied endpoint 403 and oversized input 413. For 429, honour `Retry-After` and see [queue settings](install.md#request-queue). If streaming has already begun, handle a Chat Completions error chunk or `response.failed`. Partial output is not a completed answer.
