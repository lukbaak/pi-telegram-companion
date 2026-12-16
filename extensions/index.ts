import type {
	ExtensionAPI,
	ExtensionContext,
	ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import {
	type CompanionConfig,
	type EnvMap,
	LOG_PREFIX,
	resolveConfig,
} from "../src/config.ts";
import {
	buildDialogNotification,
	buildNotification,
	type Notification,
} from "../src/format.ts";
import {
	type ClockFn,
	createTelegramClient,
	defaultSleep,
	type SleepFn,
} from "../src/telegram.ts";

export {
	type CompanionConfig,
	DEFAULT_MAX_RETRIES,
	DEFAULT_TELEGRAM_API_BASE_URL,
	DEFAULT_TIMEOUT_MS,
	type EnvMap,
	LOG_PREFIX,
	normalizeApiBaseUrl,
	type ResolveConfigOptions,
	resolveConfig,
	SETTINGS_KEY,
	type TelegramParseMode,
	type TelegramSettings,
} from "../src/config.ts";
export {
	type BuildDialogNotificationInput,
	type BuildNotificationInput,
	buildDialogNotification,
	buildNotification,
	extractProjectName,
	formatPlainNotification,
	type Notification,
	type NotificationMetadata,
} from "../src/format.ts";
export {
	type ClockFn,
	createTelegramClient,
	DEFAULT_BASE_RETRY_DELAY_MS,
	DEFAULT_MAX_RETRY_DELAY_MS,
	defaultSleep,
	escapeTelegramHtml,
	formatTelegramMessage,
	parseRetryAfterMs,
	redactToken,
	type SleepFn,
	TELEGRAM_MAX_MESSAGE_LENGTH,
	TelegramApiError,
	type TelegramClient,
	type TelegramClientOptions,
	type TelegramSendOptions,
} from "../src/telegram.ts";

const DEFAULT_SHUTDOWN_FLUSH_MS = 3_000;
const UNCONFIGURED_WARNING =
	`${LOG_PREFIX}: not configured (set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID)`;

export interface CompanionExtensionOptions {
	getEnv?: () => EnvMap;
	fetch?: typeof globalThis.fetch;
	sleep?: SleepFn;
	now?: ClockFn;
	warn?: (message: string) => void;
	shutdownFlushMs?: number;
}

export interface CompanionController {
	waitForPending(): Promise<void>;
	dispose(): void;
}

interface PendingDispatch {
	readonly abortController: AbortController;
	promise: Promise<void>;
}

function safeGetSettings(pi: ExtensionAPI): unknown {
	try {
		return pi.getSettings?.();
	} catch {
		return undefined;
	}
}

function readSessionId(ctx: ExtensionContext): string | undefined {
	try {
		const id = ctx.sessionManager?.getSessionId?.();
		if (typeof id === "string" && id.trim()) return id.trim();
		return undefined;
	} catch {
		return undefined;
	}
}

function readSessionName(ctx: ExtensionContext): string | undefined {
	try {
		const name = ctx.sessionManager?.getSessionName?.();
		if (typeof name === "string" && name.trim()) return name.trim();
		return undefined;
	} catch {
		return undefined;
	}
}

export function createCompanionController(
	pi: ExtensionAPI,
	options: CompanionExtensionOptions = {},
): CompanionController {
	const getEnv = options.getEnv ?? (() => process.env);
	const fetchFn = options.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
	const sleepFn = options.sleep ?? defaultSleep;
	const nowFn = options.now ?? (() => Date.now());
	const warnFn = options.warn ?? ((message: string) => console.warn(message));
	const shutdownFlushMs = options.shutdownFlushMs ?? DEFAULT_SHUTDOWN_FLUSH_MS;

	let sessionActive = true;
	let warnedUnconfigured = false;
	const emittedWarnings = new Set<string>();
	const emittedConsoleErrors = new Set<string>();
	const inFlight = new Set<PendingDispatch>();
	const unsubscribers: Array<() => void> = [];

	function safeUiNotify(ctx: ExtensionContext, message: string, level: "warning" | "error"): void {
		if (!sessionActive) return;
		try {
			ctx.ui?.notify?.(message, level);
		} catch {}
	}

	function emitWarningOnce(
		ctx: ExtensionContext,
		message: string,
		warningOptions: { silentWithoutUI: boolean },
	): void {
		if (emittedWarnings.has(message)) return;
		emittedWarnings.add(message);

		if (ctx.hasUI) {
			safeUiNotify(ctx, message, "warning");
		} else if (!warningOptions.silentWithoutUI) {
			warnFn(message);
		}
	}

	function reportDeliveryFailure(
		ctx: ExtensionContext | undefined,
		hasUI: boolean,
		error: Error,
	): void {
		const message = `${LOG_PREFIX}: ${error.message}`;
		if (hasUI && ctx) {
			safeUiNotify(ctx, message, "warning");
			return;
		}
		if (emittedConsoleErrors.has(message)) return;
		emittedConsoleErrors.add(message);
		warnFn(message);
	}

	function unsubscribeAll(): void {
		while (unsubscribers.length > 0) {
			const unsub = unsubscribers.pop();
			try {
				unsub?.();
			} catch {}
		}
	}

	function readCurrentConfig(): { config: CompanionConfig; warnings: string[] } {
		const warnings: string[] = [];
		const config = resolveConfig({
			env: getEnv(),
			piSettings: safeGetSettings(pi),
			onWarning: (message) => warnings.push(message),
		});
		return { config, warnings };
	}

	function buildClient(config: CompanionConfig) {
		const telegramSettings = config.telegram!;
		return createTelegramClient({
			botToken: telegramSettings.botToken,
			chatIds: telegramSettings.chatIds,
			parseMode: telegramSettings.parseMode,
			disableNotification: telegramSettings.disableNotification,
			messageThreadId: telegramSettings.messageThreadId,
			apiBaseUrl: telegramSettings.apiBaseUrl,
			timeoutMs: config.timeoutMs,
			maxRetries: config.maxRetries,
			fetch: fetchFn,
			sleep: sleepFn,
			now: nowFn,
		});
	}

	function dispatchOutbound(ctx: ExtensionContext, config: CompanionConfig, notification: Notification): void {
		const client = buildClient(config);
		const hasUI = Boolean(ctx.hasUI);
		const abortController = new AbortController();
		const pendingDispatch: PendingDispatch = {
			abortController,
			promise: Promise.resolve(),
		};

		pendingDispatch.promise = client
			.send(notification, { signal: abortController.signal })
			.catch((err) => {
				if (abortController.signal.aborted) return;
				const error = err instanceof Error ? err : new Error(String(err));
				reportDeliveryFailure(ctx, hasUI, error);
			})
			.finally(() => {
				inFlight.delete(pendingDispatch);
			});

		inFlight.add(pendingDispatch);
	}

	function warnUnconfiguredOnce(ctx: ExtensionContext, warnings: readonly string[]): void {
		if (warnings.length === 0 && !warnedUnconfigured) {
			warnedUnconfigured = true;
			emitWarningOnce(ctx, UNCONFIGURED_WARNING, { silentWithoutUI: true });
		}
	}

	unsubscribers.push(
		pi.on("session_start", () => {
			sessionActive = true;
			warnedUnconfigured = false;
			emittedWarnings.clear();
			emittedConsoleErrors.clear();
		}),
	);

	unsubscribers.push(
		pi.on("ui_prompt_start", (event, ctx) => {
			if (typeof ctx.isIdle !== "function" || ctx.isIdle() !== false) {
				return;
			}

			try {
				const { config, warnings } = readCurrentConfig();
				if (!config.enabled) return;

				for (const warning of warnings) {
					emitWarningOnce(ctx, warning, { silentWithoutUI: false });
				}

				if (!config.telegram) {
					warnUnconfiguredOnce(ctx, warnings);
					return;
				}

				const notification = buildDialogNotification({
					kind: event.kind,
					title: event.title,
					cwd: ctx.cwd,
					sessionId: readSessionId(ctx),
					sessionName: readSessionName(ctx),
					nowMs: nowFn(),
				});

				dispatchOutbound(ctx, config, notification);
			} catch (err) {
				const error = err instanceof Error ? err : new Error(String(err));
				reportDeliveryFailure(ctx, Boolean(ctx.hasUI), error);
			}
		}),
	);

	unsubscribers.push(
		pi.on("agent_settled", (event, ctx) => {
			try {
				const { config, warnings } = readCurrentConfig();
				if (!config.enabled) return;

				for (const warning of warnings) {
					emitWarningOnce(ctx, warning, { silentWithoutUI: false });
				}

				if (event.aborted && !config.notifyOnAbort) return;

				if (!config.telegram) {
					warnUnconfiguredOnce(ctx, warnings);
					return;
				}

				const notification = buildNotification({
					aborted: Boolean(event.aborted),
					cwd: ctx.cwd,
					sessionId: readSessionId(ctx),
					sessionName: readSessionName(ctx),
					nowMs: nowFn(),
				});

				dispatchOutbound(ctx, config, notification);
			} catch (err) {
				const error = err instanceof Error ? err : new Error(String(err));
				reportDeliveryFailure(ctx, Boolean(ctx.hasUI), error);
			}
		}),
	);

	unsubscribers.push(
		pi.on("session_shutdown", async (event) => {
			sessionActive = false;
			unsubscribeAll();

			const pending = [...inFlight];
			if (pending.length === 0) {
				return;
			}
			if (event.reason !== "quit" || shutdownFlushMs <= 0) {
				for (const pendingDispatch of pending) {
					pendingDispatch.abortController.abort();
				}
				return;
			}

			let flushTimer: ReturnType<typeof setTimeout> | undefined;
			const timeoutPromise = new Promise<void>((resolve) => {
				flushTimer = setTimeout(() => {
					for (const pendingDispatch of pending) {
						pendingDispatch.abortController.abort();
					}
					resolve();
				}, shutdownFlushMs);
				flushTimer.unref?.();
			});

			await Promise.race([
				Promise.allSettled(pending.map((pendingDispatch) => pendingDispatch.promise)),
				timeoutPromise,
			]);
			if (flushTimer !== undefined) {
				clearTimeout(flushTimer);
			}
		}),
	);

	return {
		async waitForPending(): Promise<void> {
			while (inFlight.size > 0) {
				await Promise.allSettled([...inFlight].map((pendingDispatch) => pendingDispatch.promise));
			}
		},
		dispose(): void {
			sessionActive = false;
			unsubscribeAll();
			for (const pendingDispatch of inFlight) {
				pendingDispatch.abortController.abort();
			}
		},
	};
}

export function createCompanionExtension(options?: CompanionExtensionOptions): ExtensionFactory {
	return (pi: ExtensionAPI) => {
		createCompanionController(pi, options);
	};
}

export default function telegramCompanionExtension(pi: ExtensionAPI): void {
	createCompanionController(pi);
}
