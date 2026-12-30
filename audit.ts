// Structured beforeTool audit logging for Oh My Roam.
import type { ConversationId } from "@earendil-works/pi-roam/v1/worker";

export type BeforeToolAuditTotals = {
	allowed: number;
	blocked: number;
};

export function shouldLogAllowedToolCalls(): boolean {
	return process.env.OH_MY_ROAM_AUDIT_LOG === "all";
}

export function recordBeforeToolAudit(
	totals: BeforeToolAuditTotals,
	decision: "allow" | "block",
	toolName: string,
	convId: ConversationId,
	reason?: string,
): void {
	const key = decision === "block" ? "blocked" : "allowed";
	totals[key] += 1;
	if (decision === "block" || shouldLogAllowedToolCalls()) {
		console.info(
			JSON.stringify({
				plugin: "binho.oh-my-roam",
				event: "beforeTool",
				decision,
				tool: toolName,
				conversationId: convId,
				totals: { allowed: totals.allowed, blocked: totals.blocked },
				...(reason !== undefined ? { reason } : {}),
			}),
		);
	}
}
