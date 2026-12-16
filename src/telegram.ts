import {
	DEFAULT_MAX_RETRIES,
	DEFAULT_TELEGRAM_API_BASE_URL,
	DEFAULT_TIMEOUT_MS,
	isRecord,
	normalizeApiBaseUrl,
	type TelegramParseMode,
} from "./config.ts";
import { formatPlainNotification, type Notification } from "./format.ts";

export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;
export const DEFAULT_BASE_RETRY_DELAY_MS = 500;
export const DEFAULT_MAX_RETRY_DELAY_MS = 30_000;

export type ClockFn = () => number;

export type SleepFn = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface TelegramSendOptions {
	signal?: AbortSignal;
}

export interface TelegramClientOptions {
	botToken: string;
	chatIds: readonly string[];
	parseMode?: TelegramParseMode;
	disableNotification?: boolean;
	messageThreadId?: number;
	apiBaseUrl?: string;
	timeoutMs?: number;
	maxRetries?: number;
	baseRetryDelayMs?: number;
	maxRetryDelayMs?: number;
	fetch?: typeof globalThis.fetch;
	sleep?: SleepFn;
	now?: ClockFn;
}

export interface TelegramClient {
	send(notification: Notification, options?: TelegramSendOptions): Promise<void>;
}

interface TelegramApiPayload {
	ok?: unknown;
	error_code?: unknown;
	description?: unknown;
	parameters?: {
		retry_after?: unknown;
	};
}

export class TelegramApiError extends Error {
	readonly retryable: boolean;
	readonly statusCode?: number;
	readonly retryAfterMs?: number;
	readonly aborted: boolean;

	constructor(
		message: string,
		options: {
			retryable: boolean;
			statusCode?: number;
			retryAfterMs?: number;
			aborted?: boolean;
		},
	) {
		super(message);
		this.name = "TelegramApiError";
		this.retryable = options.retryable;
		this.statusCode = options.statusCode;
		this.retryAfterMs = options.retryAfterMs;
		this.aborted = options.aborted ?? false;
	}
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) {
		return Promise.reject(new Error("Aborted"));
	}
	if (ms <= 0) {
		return Promise.resolve();
	}
	return new Promise((resolve, reject) => {
		const onAbort = () => {
			clearTimeout(timer);
			reject(new Error("Aborted"));
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		timer.unref?.();
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

export function escapeTelegramHtml(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function redactToken(text: string, token: string): string {
	let result = text.replace(/\/bot[^/\s?#]+\//g, "/bot[REDACTED]/");
	if (token.length > 0) {
		result = result.replace(new RegExp(`bot${escapeRegExp(token)}`, "g"), "bot[REDACTED]");
		if (token.length >= 4) {
			result = result.split(token).join("[REDACTED]");
			const encoded = encodeURIComponent(token);
			if (encoded !== token) {
				result = result.split(encoded).join("[REDACTED]");
			}
		}
	}
	return result;
}

function truncateCodePoints(text: string, maxChars: number): string {
	if (maxChars <= 0) return "";
	const chars = Array.from(text);
	if (chars.length <= maxChars) return text;
	if (maxChars === 1) return "…";
	return `${chars.slice(0, maxChars - 1).join("")}…`;
}

function fitHtmlEscapedText(raw: string, maxHtmlLength: number): string {
	const full = escapeTelegramHtml(raw);
	if (full.length <= maxHtmlLength) return full;
	if (maxHtmlLength <= 0) return "";

	const chars = Array.from(raw);
	let low = 0;
	let high = chars.length;
	let best = "";
	while (low <= high) {
		const mid = Math.floor((low + high) / 2);
		const candidate = escapeTelegramHtml(
			mid === chars.length ? raw : `${chars.slice(0, mid).join("")}…`,
		);
		if (candidate.length <= maxHtmlLength) {
			best = candidate;
			low = mid + 1;
		} else {
			high = mid - 1;
		}
	}
	return best;
}

export function formatTelegramMessage(
	notification: Notification,
	parseMode: TelegramParseMode = "HTML",
): string {
	if (parseMode === "plain") {
		return truncateCodePoints(formatPlainNotification(notification), TELEGRAM_MAX_MESSAGE_LENGTH);
	}

	const meta = notification.metadata;
	const detailLines: string[] = [];

	if (meta?.dialogTitle) {
		detailLines.push(`Prompt: <code>${escapeTelegramHtml(truncateCodePoints(meta.dialogTitle, 200))}</code>`);
	}
	if (meta?.dialogKind) {
		detailLines.push(`Kind: <code>${escapeTelegramHtml(truncateCodePoints(meta.dialogKind, 60))}</code>`);
	}
	if (meta?.projectName) {
		detailLines.push(`Project: <code>${escapeTelegramHtml(truncateCodePoints(meta.projectName, 160))}</code>`);
	}
	if (meta?.sessionId) {
		detailLines.push(`Session: <code>${escapeTelegramHtml(meta.sessionId)}</code>`);
	}
	if (meta?.sessionName) {
		detailLines.push(`Session name: <code>${escapeTelegramHtml(truncateCodePoints(meta.sessionName, 160))}</code>`);
	}

	if (detailLines.length > 0) {
		const message = detailLines.join("\n");
		if (message.length <= TELEGRAM_MAX_MESSAGE_LENGTH) {
			return message;
		}
	}

	const bodyText = notification.text.trim();
	if (!bodyText) {
		return "";
	}

	return fitHtmlEscapedText(bodyText, TELEGRAM_MAX_MESSAGE_LENGTH);
}

export function parseRetryAfterMs(
	paramsRetryAfter: unknown,
	headerValue: string | null,
	nowMs: number,
	maxRetryDelayMs: number = DEFAULT_MAX_RETRY_DELAY_MS,
): number | undefined {
	const parsedParam = parseNonNegativeSeconds(paramsRetryAfter);
	if (parsedParam !== undefined) {
		return Math.min(Math.ceil(parsedParam * 1000), maxRetryDelayMs);
	}

	if (headerValue) {
		const trimmed = headerValue.trim();
		const numericSeconds = parseNonNegativeSeconds(trimmed);
		if (numericSeconds !== undefined) {
			return Math.min(Math.ceil(numericSeconds * 1000), maxRetryDelayMs);
		}
		const dateMs = Date.parse(trimmed);
		if (Number.isFinite(dateMs)) {
			return Math.min(Math.max(0, dateMs - nowMs), maxRetryDelayMs);
		}
	}

	return undefined;
}

function parseNonNegativeSeconds(value: unknown): number | undefined {
	if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
		return value;
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed !== "" && /^\d+(?:\.\d+)?$/.test(trimmed)) {
			const parsed = Number(trimmed);
			if (Number.isFinite(parsed) && parsed >= 0) {
				return parsed;
			}
		}
	}
	return undefined;
}

function isRetryableStatusCode(code: number): boolean {
	return code === 429 || code === 408 || (code >= 500 && code < 600);
}

function describeUnknownError(err: unknown): string {
	if (!(err instanceof Error)) {
		return String(err);
	}
	const parts: string[] = [];
	if (err.message) {
		parts.push(err.message);
	}
	const cause = (err as { cause?: unknown }).cause;
	if (cause instanceof Error && cause.message && cause.message !== err.message) {
		parts.push(cause.message);
	} else if (typeof cause === "string" && cause.trim() && cause !== err.message) {
		parts.push(cause.trim());
	}
	return parts.join(": ") || err.name || "Unknown error";
}

function parseTelegramJson(rawBody: string): TelegramApiPayload | undefined {
	if (!rawBody.trim()) return undefined;
	try {
		const parsed: unknown = JSON.parse(rawBody);
		return isRecord(parsed) ? (parsed as TelegramApiPayload) : undefined;
	} catch {
		return undefined;
	}
}

function buildResponseError(
	response: Response,
	parsed: TelegramApiPayload | undefined,
	botToken: string,
	nowMs: number,
	maxRetryDelayMs: number,
): TelegramApiError {
	if (response.ok && parsed === undefined) {
		return new TelegramApiError(
			`Telegram API returned a non-JSON response (HTTP ${response.status})`,
			{ retryable: false, statusCode: response.status },
		);
	}

	const errorCode =
		typeof parsed?.error_code === "number" && Number.isFinite(parsed.error_code)
			? parsed.error_code
			: response.status;
	const rawDescription =
		typeof parsed?.description === "string" && parsed.description.trim()
			? parsed.description.trim()
			: parsed?.ok === false
				? "Telegram API returned ok: false"
				: response.ok
					? "Unexpected Telegram API response (missing ok: true)"
					: response.statusText || "HTTP error";
	const safeDescription = redactToken(rawDescription, botToken);
	const message = `Telegram API error (${errorCode}): ${safeDescription}`;

	const retryable = isRetryableStatusCode(errorCode);
	const retryAfterMs =
		errorCode === 429
			? parseRetryAfterMs(
					parsed?.parameters?.retry_after,
					response.headers.get("retry-after"),
					nowMs,
					maxRetryDelayMs,
				)
			: undefined;

	return new TelegramApiError(message, {
		retryable,
		statusCode: errorCode,
		retryAfterMs,
	});
}

function buildTransportError(
	err: unknown,
	options: {
		callerSignal?: AbortSignal;
		timeoutSignal: AbortSignal;
		timeoutMs: number;
		botToken: string;
	},
): TelegramApiError {
	if (err instanceof TelegramApiError) {
		return err;
	}
	if (options.callerSignal?.aborted) {
		return new TelegramApiError("Telegram notification aborted", { retryable: false, aborted: true });
	}
	const errName =
		typeof err === "object" && err !== null && "name" in err
			? String((err as { name: unknown }).name)
			: undefined;
	const isTimeout = options.timeoutSignal.aborted || errName === "TimeoutError";
	const message = isTimeout
		? `Telegram request timed out after ${options.timeoutMs}ms`
		: `Telegram request failed: ${redactToken(describeUnknownError(err), options.botToken)}`;
	return new TelegramApiError(message, { retryable: true });
}

export function createTelegramClient(options: TelegramClientOptions): TelegramClient {
	const botToken = options.botToken.trim();
	if (!botToken) {
		throw new Error("Telegram bot token must not be empty");
	}
	const chatIds = options.chatIds.map((id) => id.trim()).filter((id) => id.length > 0);
	if (chatIds.length === 0) {
		throw new Error("At least one Telegram chat ID is required");
	}

	const apiBaseUrl = normalizeApiBaseUrl(options.apiBaseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL);
	const parseMode: TelegramParseMode = options.parseMode ?? "HTML";
	const disableNotification = options.disableNotification ?? false;
	const messageThreadId = options.messageThreadId;
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
	const baseRetryDelayMs = options.baseRetryDelayMs ?? DEFAULT_BASE_RETRY_DELAY_MS;
	const maxRetryDelayMs = options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
	const fetchFn = options.fetch ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));
	const sleepFn = options.sleep ?? defaultSleep;
	const nowFn = options.now ?? (() => Date.now());

	const sendEndpoint = `${apiBaseUrl}/bot${botToken}/sendMessage`;

	async function sendToChat(
		chatId: string,
		text: string,
		sendOptions?: TelegramSendOptions,
	): Promise<void> {
		const callerSignal = sendOptions?.signal;
		const body: Record<string, unknown> = {
			chat_id: chatId,
			text,
		};
		if (parseMode === "HTML") {
			body.parse_mode = "HTML";
		}
		if (disableNotification) {
			body.disable_notification = true;
		}
		if (messageThreadId !== undefined) {
			body.message_thread_id = messageThreadId;
		}
		const encodedBody = JSON.stringify(body);

		for (let attempt = 0; attempt <= maxRetries; attempt++) {
			if (callerSignal?.aborted) {
				throw new TelegramApiError("Telegram notification aborted", { retryable: false, aborted: true });
			}

			const timeoutSignal = AbortSignal.timeout(timeoutMs);
			const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;

			let attemptError: TelegramApiError;

			try {
				const response = await fetchFn(sendEndpoint, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: encodedBody,
					signal,
				});

				const rawBody = await response.text();
				const parsed = parseTelegramJson(rawBody);

				if (response.ok && parsed?.ok === true) {
					return;
				}

				attemptError = buildResponseError(response, parsed, botToken, nowFn(), maxRetryDelayMs);
			} catch (err) {
				attemptError = buildTransportError(err, {
					callerSignal,
					timeoutSignal,
					timeoutMs,
					botToken,
				});
			}

			if (!attemptError.retryable || attempt >= maxRetries) {
				throw attemptError;
			}

			const retryDelayMs =
				attemptError.retryAfterMs ?? Math.min(baseRetryDelayMs * 2 ** attempt, maxRetryDelayMs);

			try {
				await sleepFn(retryDelayMs, callerSignal);
			} catch {
				throw new TelegramApiError("Telegram notification aborted", { retryable: false, aborted: true });
			}
		}
	}

	return {
		async send(notification: Notification, sendOptions?: TelegramSendOptions): Promise<void> {
			const text = formatTelegramMessage(notification, parseMode);
			if (chatIds.length === 1) {
				await sendToChat(chatIds[0]!, text, sendOptions);
				return;
			}

			const settled = await Promise.allSettled(
				chatIds.map((chatId) => sendToChat(chatId, text, sendOptions)),
			);
			const errors: string[] = [];
			settled.forEach((outcome, index) => {
				if (outcome.status === "rejected") {
					const reason =
						outcome.reason instanceof Error
							? redactToken(outcome.reason.message, botToken)
							: redactToken(String(outcome.reason), botToken);
					errors.push(`chat ${chatIds[index]}: ${reason}`);
				}
			});
			if (errors.length > 0) {
				throw new Error(errors.join("; "));
			}
		},
	};
}
