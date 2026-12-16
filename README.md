# pi-telegram-companion

Outbound-only Telegram alert extension for [pi](https://pi.dev) with zero runtime dependencies. It notifies you on Telegram when Pi finishes a run or blocks mid-run on a user-facing dialog.

## Install

```bash
# from GitHub
pi install git:github.com/lukbaak/pi-telegram-companion

# from a local checkout
pi install ./path/to/pi-telegram-companion

# try for one session without installing
pi -e ./extensions/index.ts
```

Requires pi 1.9.0+ and Node >= 22.19.

Restart pi or run `/reload` after installing.

## Configuration

Set `TELEGRAM_BOT_TOKEN` (from [@BotFather](https://t.me/BotFather)) and `TELEGRAM_CHAT_ID` (one ID or a comma-separated list of chat IDs) in your environment:

```bash
export TELEGRAM_BOT_TOKEN="123456789:AAH..."
export TELEGRAM_CHAT_ID="987654321"
```

You can also configure options in Pi's `settings.json` (`~/.pi/agent/settings.json` or trusted `.pi/settings.json`) under `"telegramCompanion"`. Environment variables always take precedence over `settings.json`. Keep `TELEGRAM_BOT_TOKEN` in an environment variable rather than committing secrets into a project `.pi/settings.json`.

```json
{
  "telegramCompanion": {
    "chatIds": ["987654321"],
    "notifyOnAbort": false,
    "disableNotification": false,
    "parseMode": "HTML"
  }
}
```

### Options

| Env variable | `settings.json` key (`telegramCompanion.*`) | Default | Description |
|---|---|---|---|
| `TELEGRAM_BOT_TOKEN` | `botToken` | (none) | Telegram Bot API token. |
| `TELEGRAM_CHAT_ID` | `chatIds` / `chatId` | (none) | Target chat ID, or comma-separated list / JSON array of chat IDs. |
| `TELEGRAM_ENABLED` | `enabled` | `true` | Master toggle; `false` silences alerts and unconfigured warnings. |
| `TELEGRAM_NOTIFY_ON_ABORT` | `notifyOnAbort` | `false` | Send completion alerts even when the run was aborted (for example via Escape). |
| `TELEGRAM_MESSAGE_THREAD_ID` | `messageThreadId` | (none) | Optional positive integer forum topic / message thread ID. |
| `TELEGRAM_DISABLE_NOTIFICATION` | `disableNotification` | `false` | Send alerts silently without notification sound. |
| `TELEGRAM_PARSE_MODE` | `parseMode` | `"HTML"` | Outbound message format: `"HTML"` (entity-escaped) or `"plain"`. |
| `TELEGRAM_API_BASE_URL` | `apiBaseUrl` | `https://api.telegram.org` | Custom Telegram Bot API base URL (`http://` or `https://`). |
| `TELEGRAM_TIMEOUT_MS` | `timeoutMs` | `10000` | Per-attempt HTTP request timeout in milliseconds (minimum `100`). |
| `TELEGRAM_MAX_RETRIES` | `maxRetries` | `2` | Maximum retries on transient errors (`0`–`5`). |

## Alerts

- **Completion alerts (`agent_settled`)**: Fires once a run fully settles (not on low-level `agent_end`), so retries, auto-compaction, and queued follow-up turns do not produce duplicate messages. Messages are metadata-only (project folder, full session id, and session name when named); assistant output is never transmitted.
- **Waiting-for-you dialog alerts (`ui_prompt_start`)**: Notifies with the dialog title (when present), dialog kind (`confirm`, `select`, `input`, `editor`, `custom`), project folder, full session id, and session name when named whenever Pi blocks on a dialog while a run is active (`ctx.isIdle() === false`). Idle dialogs (such as `/model` or `/resume` opened at the prompt) do not trigger alerts.

Both alert types include the full session id on a `Session:` line and add a `Session name:` line when the session is named.

## Behavior and resilience

Multiple concurrent Pi sessions all send outbound alerts independently to the same configured chat(s). Because the extension is outbound-only, there is no polling, no lock files, and nothing written to disk.

Outbound sends are non-blocking, honor `AbortSignal.timeout`, and retry only transient failures (`408`, `429` honoring `retry_after`, `5xx`, timeouts, and network errors) with bounded exponential backoff. On `session_shutdown` with `reason: "quit"`, in-flight sends receive up to a 3s flush window before being aborted; on reload, in-flight sends abort immediately. Bot tokens are redacted from all error messages and never logged.

## Local development

No build step is needed: Pi loads the TypeScript sources directly.

```bash
npm install
npm run typecheck # strict tsc --noEmit
npm run validate # typecheck + npm pack --dry-run
```

## Troubleshooting

- **No alerts and no warning shown**: In `print`/`json` modes, unconfigured alerts stay silent by design. Verify both `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` are exported (or configured under `telegramCompanion` in `settings.json`), and confirm `TELEGRAM_ENABLED` is not `false`.
- **`Telegram API error (401): Unauthorized`**: Check `TELEGRAM_BOT_TOKEN`.
- **`Telegram API error (400): Bad Request: chat not found`**: Send at least one message to your bot (or add it to the target group) and verify `TELEGRAM_CHAT_ID`.
- **Finding your chat ID**: Send a message to your bot, then check your chat ID via a helper bot such as `@userinfobot` or the Telegram Bot API update log.

## License

MIT. See [LICENSE](./LICENSE).
