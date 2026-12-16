# Development notes

## Configuration precedence

Environment variables override Pi's `settings.json` (`telegramCompanion.*`), which overrides built-in defaults. This lets users keep the bot token out of a committed project settings file while still allowing per-shell or one-off overrides.

## Session id and name

Alerts always show the full session id so a session can be matched to its transcript or log whether or not it has a name. A named session adds a separate session-name field instead of replacing the id, so the stable identifier and the human-readable label remain available together.

## Stale context handling

A reload or session replacement can leave an `ExtensionContext` whose methods throw. Context access and teardown unsubscribe errors are deliberately swallowed so a stale context never surfaces warnings or breaks shutdown.

## Warning and error delivery

Warnings use `ctx.ui.notify` when the UI exists and the injectable `warn` fallback (default `console.warn`) otherwise. Without a UI, the unconfigured warning is suppressed and identical delivery-failure messages are deduplicated so headless `print`/`json` runs are not polluted or spammed; the unconfigured warning is also emitted at most once per session.

## Telegram message formatting and redaction

HTML is the default message format; `&`, `<`, and `>` outside tags must be entity-escaped per Telegram Bot API docs. Truncation to Telegram's 4096-character limit is computed against the escaped output so entities and tags are never split.

Error text passes through `redactToken` before display so the bot token cannot leak into warnings or logs. Replacing the bare token is limited to tokens of at least four characters so ordinary short strings are not redacted.

## Retry delay parsing

Retry delays prefer Telegram's structured `parameters.retry_after`, falling back to the HTTP `Retry-After` header (seconds or HTTP date). Delays are capped at `maxRetryDelayMs` so a large server-supplied value cannot stall shutdown or delay the next alert for long.

## Shutdown and controller lifecycle

On `session_shutdown` with `reason: "quit"`, in-flight alerts get a grace window (default 3 seconds) to finish before being aborted so the final alert is not lost on normal exit. Other reasons such as `reload`, or a non-positive grace window, abort immediately so shutdown does not stall. `createCompanionController` exposes `waitForPending()` and `dispose()` so embedders can await in-flight alerts or tear down listeners and abort pending sends.
