# Development notes

## Configuration precedence

Environment variables override Pi's `settings.json` (`telegramCompanion.*`), which overrides built-in defaults, so users can keep the bot token out of a committed project settings file while still allowing per-shell or one-off overrides.

## Session id and name

Alerts always show the full session id so a session can be matched to its transcript or log whether or not it has a name. A named session adds a separate session-name field instead of replacing the id so the stable identifier and the human-readable label remain available together.

## Stale context handling

A reload or session replacement can leave an `ExtensionContext` whose methods throw, so context access and teardown unsubscribe errors are deliberately swallowed to keep a stale context from surfacing warnings or breaking shutdown.

## Warning and error delivery

Warnings should reach interactive users without polluting or spamming headless `print`/`json` runs, so without a UI the unconfigured warning is suppressed and identical delivery-failure messages are deduplicated; the unconfigured warning is emitted at most once per session.

## Telegram message formatting and redaction

Truncation to Telegram's 4096-character limit is computed against the HTML-escaped output so entities and tags are never split.

Error text is redacted before display so the bot token cannot leak into warnings or logs. Replacing the bare token is limited to tokens of at least four characters so ordinary short strings are not redacted.

## Retry delay parsing

Retry delays prefer Telegram's structured `parameters.retry_after` because it is Telegram's explicit server-supplied retry duration, with the HTTP `Retry-After` header as fallback. Delays are capped at `maxRetryDelayMs` so a large server-supplied value cannot stall shutdown or delay the next alert for long.

## Shutdown and controller lifecycle

On `session_shutdown` with `reason: "quit"`, in-flight alerts get a grace window (default 3 seconds) to finish before being aborted so the final alert is not lost on normal exit. Other reasons such as `reload`, or a non-positive grace window, abort immediately so shutdown does not stall.
