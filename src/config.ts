export const SETTINGS_KEY = "telegramCompanion";
export const LOG_PREFIX = "pi-telegram-companion";
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_RETRIES = 2;
export const MAX_ALLOWED_RETRIES = 5;
export const DEFAULT_TELEGRAM_API_BASE_URL = "https://api.telegram.org";

export type EnvMap = Readonly<Record<string, string | undefined>>;

export type TelegramParseMode = "HTML" | "plain";

export interface TelegramSettings {
	botToken: string;
	chatIds: readonly string[];
	parseMode: TelegramParseMode;
	disableNotification: boolean;
	messageThreadId?: number;
	apiBaseUrl: string;
}

export interface CompanionConfig {
	enabled: boolean;
	notifyOnAbort: boolean;
	timeoutMs: number;
	maxRetries: number;
	telegram?: TelegramSettings;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readNonEmptyString(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

export function parseBooleanValue(value: unknown): boolean | undefined {
	if (typeof value === "boolean") return value;
	if (typeof value === "number") {
		if (value === 1) return true;
		if (value === 0) return false;
		return undefined;
	}
	if (typeof value !== "string") return undefined;
	const normalized = value.trim().toLowerCase();
	if (normalized === "") return undefined;
	if (normalized === "1" || normalized === "true" || normalized === "yes" || normalized === "on") {
		return true;
	}
	if (normalized === "0" || normalized === "false" || normalized === "no" || normalized === "off") {
		return false;
	}
	return undefined;
}

export function parseIntegerValue(
	value: unknown,
	bounds: { min?: number; max?: number } = {},
): number | undefined {
	let parsed: number | undefined;
	if (typeof value === "number") {
		parsed = value;
	} else if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed === "" || !/^-?\d+$/.test(trimmed)) return undefined;
		parsed = Number(trimmed);
	} else {
		return undefined;
	}

	if (!Number.isSafeInteger(parsed)) return undefined;
	if (bounds.min !== undefined && parsed < bounds.min) return undefined;
	if (bounds.max !== undefined && parsed > bounds.max) return undefined;
	return parsed;
}

export function parseStringList(value: unknown): string[] | undefined {
	let rawItems: string[];
	if (typeof value === "string") {
		rawItems = value.split(",");
	} else if (typeof value === "number" && Number.isFinite(value)) {
		rawItems = [String(value)];
	} else if (Array.isArray(value)) {
		rawItems = [];
		for (const item of value) {
			if (typeof item === "string") {
				rawItems.push(item);
			} else if (typeof item === "number" && Number.isFinite(item)) {
				rawItems.push(String(item));
			}
		}
	} else {
		return undefined;
	}

	const result: string[] = [];
	const seen = new Set<string>();
	for (const item of rawItems) {
		const trimmed = item.trim();
		if (!trimmed || seen.has(trimmed)) continue;
		seen.add(trimmed);
		result.push(trimmed);
	}
	return result.length > 0 ? result : undefined;
}

export function normalizeApiBaseUrl(raw: string): string {
	const parsed = new URL(raw);
	if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
		throw new Error("Telegram API base URL must use http:// or https://");
	}
	return parsed.toString().replace(/\/+$/, "");
}

function resolveBooleanOption(options: {
	envName: string;
	envValue: string | undefined;
	settingName: string;
	settingValue: unknown;
	defaultValue: boolean;
	onWarning?: (message: string) => void;
}): boolean {
	const rawEnv = readNonEmptyString(options.envValue);
	if (rawEnv !== undefined) {
		const parsed = parseBooleanValue(rawEnv);
		if (parsed !== undefined) return parsed;
		options.onWarning?.(`${LOG_PREFIX}: ignoring invalid boolean in ${options.envName}`);
	}

	if (options.settingValue !== undefined) {
		const parsed = parseBooleanValue(options.settingValue);
		if (parsed !== undefined) return parsed;
		options.onWarning?.(
			`${LOG_PREFIX}: ignoring invalid boolean in ${SETTINGS_KEY}.${options.settingName}`,
		);
	}

	return options.defaultValue;
}

function resolveIntegerOption(options: {
	envName: string;
	envValue: string | undefined;
	settingName: string;
	settingValue: unknown;
	defaultValue: number;
	bounds: { min?: number; max?: number };
	onWarning?: (message: string) => void;
}): number {
	const rawEnv = readNonEmptyString(options.envValue);
	if (rawEnv !== undefined) {
		const parsed = parseIntegerValue(rawEnv, options.bounds);
		if (parsed !== undefined) return parsed;
		options.onWarning?.(`${LOG_PREFIX}: ignoring invalid integer in ${options.envName}`);
	}

	if (options.settingValue !== undefined) {
		const parsed = parseIntegerValue(options.settingValue, options.bounds);
		if (parsed !== undefined) return parsed;
		options.onWarning?.(
			`${LOG_PREFIX}: ignoring invalid integer in ${SETTINGS_KEY}.${options.settingName}`,
		);
	}

	return options.defaultValue;
}

function resolveOptionalIntegerOption(options: {
	envName: string;
	envValue: string | undefined;
	settingName: string;
	settingValue: unknown;
	bounds: { min?: number; max?: number };
	onWarning?: (message: string) => void;
}): number | undefined {
	const rawEnv = readNonEmptyString(options.envValue);
	if (rawEnv !== undefined) {
		const parsed = parseIntegerValue(rawEnv, options.bounds);
		if (parsed !== undefined) return parsed;
		options.onWarning?.(`${LOG_PREFIX}: ignoring invalid integer in ${options.envName}`);
	}

	if (options.settingValue !== undefined) {
		const parsed = parseIntegerValue(options.settingValue, options.bounds);
		if (parsed !== undefined) return parsed;
		options.onWarning?.(
			`${LOG_PREFIX}: ignoring invalid integer in ${SETTINGS_KEY}.${options.settingName}`,
		);
	}

	return undefined;
}

function parseTelegramParseMode(
	raw: unknown,
	sourceLabel: string,
	onWarning?: (message: string) => void,
): TelegramParseMode | undefined {
	const value = readNonEmptyString(raw);
	if (value === undefined) return undefined;
	const lower = value.toLowerCase();
	if (lower === "html") return "HTML";
	if (lower === "plain" || lower === "text") return "plain";
	onWarning?.(
		`${LOG_PREFIX}: ignoring invalid parseMode in ${sourceLabel} (expected "HTML" or "plain")`,
	);
	return undefined;
}

export interface ResolveConfigOptions {
	env: EnvMap;
	piSettings?: unknown;
	onWarning?: (message: string) => void;
}

export function resolveConfig(options: ResolveConfigOptions): CompanionConfig {
	const { env, onWarning } = options;
	const root = isRecord(options.piSettings) ? options.piSettings : undefined;
	const section = root && isRecord(root[SETTINGS_KEY]) ? root[SETTINGS_KEY] : undefined;

	const enabled = resolveBooleanOption({
		envName: "TELEGRAM_ENABLED",
		envValue: env.TELEGRAM_ENABLED,
		settingName: "enabled",
		settingValue: section?.enabled,
		defaultValue: true,
		onWarning,
	});

	const notifyOnAbort = resolveBooleanOption({
		envName: "TELEGRAM_NOTIFY_ON_ABORT",
		envValue: env.TELEGRAM_NOTIFY_ON_ABORT,
		settingName: "notifyOnAbort",
		settingValue: section?.notifyOnAbort,
		defaultValue: false,
		onWarning,
	});

	const timeoutMs = resolveIntegerOption({
		envName: "TELEGRAM_TIMEOUT_MS",
		envValue: env.TELEGRAM_TIMEOUT_MS,
		settingName: "timeoutMs",
		settingValue: section?.timeoutMs,
		defaultValue: DEFAULT_TIMEOUT_MS,
		bounds: { min: 100 },
		onWarning,
	});

	const maxRetries = resolveIntegerOption({
		envName: "TELEGRAM_MAX_RETRIES",
		envValue: env.TELEGRAM_MAX_RETRIES,
		settingName: "maxRetries",
		settingValue: section?.maxRetries,
		defaultValue: DEFAULT_MAX_RETRIES,
		bounds: { min: 0, max: MAX_ALLOWED_RETRIES },
		onWarning,
	});

	const base: CompanionConfig = {
		enabled,
		notifyOnAbort,
		timeoutMs,
		maxRetries,
	};

	if (!enabled) {
		return base;
	}

	const botToken = readNonEmptyString(env.TELEGRAM_BOT_TOKEN) ?? readNonEmptyString(section?.botToken);
	const envChatIds = readNonEmptyString(env.TELEGRAM_CHAT_ID);
	const chatIds =
		envChatIds !== undefined
			? (parseStringList(envChatIds) ?? [])
			: (parseStringList(section?.chatIds) ?? parseStringList(section?.chatId) ?? []);

	if (!botToken && chatIds.length === 0) {
		return base;
	}
	if (botToken && chatIds.length === 0) {
		onWarning?.(`${LOG_PREFIX}: missing TELEGRAM_CHAT_ID`);
		return base;
	}
	if (!botToken && chatIds.length > 0) {
		onWarning?.(`${LOG_PREFIX}: missing TELEGRAM_BOT_TOKEN`);
		return base;
	}

	const messageThreadId = resolveOptionalIntegerOption({
		envName: "TELEGRAM_MESSAGE_THREAD_ID",
		envValue: env.TELEGRAM_MESSAGE_THREAD_ID,
		settingName: "messageThreadId",
		settingValue: section?.messageThreadId,
		bounds: { min: 1 },
		onWarning,
	});

	const disableNotification = resolveBooleanOption({
		envName: "TELEGRAM_DISABLE_NOTIFICATION",
		envValue: env.TELEGRAM_DISABLE_NOTIFICATION,
		settingName: "disableNotification",
		settingValue: section?.disableNotification,
		defaultValue: false,
		onWarning,
	});

	const parseMode =
		parseTelegramParseMode(env.TELEGRAM_PARSE_MODE, "TELEGRAM_PARSE_MODE", onWarning) ??
		parseTelegramParseMode(section?.parseMode, `${SETTINGS_KEY}.parseMode`, onWarning) ??
		"HTML";

	const rawApiBaseUrl =
		readNonEmptyString(env.TELEGRAM_API_BASE_URL) ??
		readNonEmptyString(section?.apiBaseUrl) ??
		DEFAULT_TELEGRAM_API_BASE_URL;
	let apiBaseUrl: string;
	try {
		apiBaseUrl = normalizeApiBaseUrl(rawApiBaseUrl);
	} catch {
		onWarning?.(`${LOG_PREFIX}: ignoring Telegram configuration due to invalid apiBaseUrl`);
		return base;
	}

	return {
		...base,
		telegram: {
			botToken: botToken!,
			chatIds,
			parseMode,
			disableNotification,
			...(messageThreadId !== undefined ? { messageThreadId } : {}),
			apiBaseUrl,
		},
	};
}
