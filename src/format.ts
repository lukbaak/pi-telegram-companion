import path from "node:path";

export interface NotificationMetadata {
	projectName?: string;
	cwd?: string;
	sessionId?: string;
	sessionName?: string;
	dialogKind?: string;
	dialogTitle?: string;
	timestamp?: string;
}

export interface Notification {
	text: string;
	aborted: boolean;
	metadata?: NotificationMetadata;
}

export interface BuildNotificationInput {
	aborted: boolean;
	cwd?: string;
	sessionId?: string;
	sessionName?: string;
	nowMs?: number;
}

export interface BuildDialogNotificationInput {
	kind: string;
	title?: string;
	cwd?: string;
	sessionId?: string;
	sessionName?: string;
	nowMs?: number;
}

export function extractProjectName(cwd: string | undefined): string | undefined {
	if (!cwd) return undefined;
	const trimmed = cwd.trim();
	if (!trimmed) return undefined;
	const stripped = trimmed.replace(/[\\/]+$/, "");
	if (!stripped) return trimmed;
	const base = path.posix.basename(stripped.replace(/\\/g, "/"));
	return base || trimmed;
}

export function buildNotification(input: BuildNotificationInput): Notification {
	const projectName = extractProjectName(input.cwd);
	const cwd = input.cwd?.trim() || undefined;
	const sessionId = input.sessionId?.trim() || undefined;
	const sessionName = input.sessionName?.trim() || undefined;

	const metadata: NotificationMetadata = {
		...(projectName !== undefined ? { projectName } : {}),
		...(cwd !== undefined ? { cwd } : {}),
		...(sessionId !== undefined ? { sessionId } : {}),
		...(sessionName !== undefined ? { sessionName } : {}),
		...(input.nowMs !== undefined ? { timestamp: new Date(input.nowMs).toISOString() } : {}),
	};

	const lines: string[] = [];
	if (projectName) lines.push(`Project: ${projectName}`);
	if (sessionId) lines.push(`Session: ${sessionId}`);
	if (sessionName) lines.push(`Session name: ${sessionName}`);

	const text =
		lines.length > 0
			? lines.join("\n")
			: input.aborted
				? "The agent run was aborted."
				: "The agent finished responding.";

	return {
		text,
		aborted: input.aborted,
		metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
	};
}

export function buildDialogNotification(input: BuildDialogNotificationInput): Notification {
	const dialogTitle = input.title?.trim() || undefined;
	const dialogKind = input.kind.trim() || undefined;
	const projectName = extractProjectName(input.cwd);
	const cwd = input.cwd?.trim() || undefined;
	const sessionId = input.sessionId?.trim() || undefined;
	const sessionName = input.sessionName?.trim() || undefined;

	const metadata: NotificationMetadata = {
		...(dialogTitle !== undefined ? { dialogTitle } : {}),
		...(dialogKind !== undefined ? { dialogKind } : {}),
		...(projectName !== undefined ? { projectName } : {}),
		...(cwd !== undefined ? { cwd } : {}),
		...(sessionId !== undefined ? { sessionId } : {}),
		...(sessionName !== undefined ? { sessionName } : {}),
		...(input.nowMs !== undefined ? { timestamp: new Date(input.nowMs).toISOString() } : {}),
	};

	const lines: string[] = [];
	if (dialogTitle) lines.push(`Prompt: ${dialogTitle}`);
	if (dialogKind) lines.push(`Kind: ${dialogKind}`);
	if (projectName) lines.push(`Project: ${projectName}`);
	if (sessionId) lines.push(`Session: ${sessionId}`);
	if (sessionName) lines.push(`Session name: ${sessionName}`);

	return {
		text: lines.length > 0 ? lines.join("\n") : "Pi is waiting for your input in the terminal.",
		aborted: false,
		metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
	};
}

export function formatPlainNotification(notification: Notification): string {
	return notification.text;
}
