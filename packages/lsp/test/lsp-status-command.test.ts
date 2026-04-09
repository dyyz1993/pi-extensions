import type { ExtensionAPI, ExtensionCommandContext } from "@mariozechner/pi-coding-agent";
import { describe, expect, it } from "vitest";
import type { FileTracker } from "../src/client/file-tracker.js";
import type { LspRuntimeRegistry } from "../src/client/registry.js";
import type { DiagnosticsMode } from "../src/hooks/diagnostics-mode.js";

function createFakePi() {
	const commands = new Map<string, { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }>();
	return {
		pi: {
			registerCommand: (name: string, options: any) => {
				commands.set(name, options);
			},
			on: () => {},
		} as any as ExtensionAPI,
		getCommand: (name: string) => commands.get(name),
	};
}

function createFakeCommandContext() {
	const notifications: Array<{ message: string; type: string }> = [];
	return {
		ctx: {
			ui: {
				notify: (message: string, type?: string) => {
					notifications.push({ message, type: type ?? "info" });
				},
			},
			hasUI: true,
			cwd: "/test",
		} as any as ExtensionCommandContext,
		notifications,
	};
}

function registerLspStatusCommand(
	pi: ExtensionAPI,
	runtime: Pick<LspRuntimeRegistry, "getStatus">,
	mode: Pick<DiagnosticsMode, "get">,
	fileTracker: Pick<FileTracker, "getOpenFiles">,
) {
	pi.registerCommand("lsp-status", {
		description: "Show LSP status",
		handler: async (_args: string, ctx: ExtensionCommandContext) => {
			const status = runtime.getStatus();
			const lines = [
				`LSP registry: ${status.state}`,
				`Reason: ${status.reason}`,
				`Configured servers: ${status.configuredServers}`,
				`Active servers: ${status.activeServers}`,
				`Diagnostics mode: ${mode.get()}`,
				`Open files: ${fileTracker.getOpenFiles().length}`,
			];

			if (status.servers.length > 0) {
				lines.push("Servers:");
				for (const server of status.servers) {
					const command =
						server.status.activeCommand?.join(" ") ?? server.status.configuredCommand?.join(" ") ?? "not configured";
					const fileTypes = server.fileTypes && server.fileTypes.length > 0 ? server.fileTypes.join(",") : "*";
					lines.push(
						`- ${server.name} [${fileTypes}] -> ${server.status.state}; transport=${server.status.transport ?? "n/a"}; command=${command}; reason=${server.status.reason}`,
					);
				}
			}

			ctx.ui.notify(lines.join("\n"), status.state === "error" ? "warning" : "info");
		},
	});
}

describe("/lsp-status command", () => {
	it("should display mode and open files count", async () => {
		const runtime = {
			getStatus: () => ({
				state: "ready",
				reason: "ok",
				configuredServers: 1,
				activeServers: 1,
				servers: [],
			}),
		} as Pick<LspRuntimeRegistry, "getStatus">;
		const mode = { get: () => "agent_end" as const } as Pick<DiagnosticsMode, "get">;
		const fileTracker = { getOpenFiles: () => ["a.ts", "b.ts"] } as Pick<FileTracker, "getOpenFiles">;

		const { pi, getCommand } = createFakePi();
		registerLspStatusCommand(pi, runtime, mode, fileTracker);

		const cmd = getCommand("lsp-status");
		expect(cmd).toBeDefined();

		const { ctx, notifications } = createFakeCommandContext();
		await cmd!.handler("", ctx);

		expect(notifications[0].message).toContain("Diagnostics mode: agent_end");
		expect(notifications[0].message).toContain("Open files: 2");
	});

	it("should show inactive when no server", async () => {
		const runtime = {
			getStatus: () => ({
				state: "inactive",
				reason: "No LSP servers configured.",
				configuredServers: 0,
				activeServers: 0,
				servers: [],
			}),
		} as Pick<LspRuntimeRegistry, "getStatus">;
		const mode = { get: () => "agent_end" as const } as Pick<DiagnosticsMode, "get">;
		const fileTracker = { getOpenFiles: () => [] } as Pick<FileTracker, "getOpenFiles">;

		const { pi, getCommand } = createFakePi();
		registerLspStatusCommand(pi, runtime, mode, fileTracker);

		const cmd = getCommand("lsp-status")!;
		const { ctx, notifications } = createFakeCommandContext();
		await cmd.handler("", ctx);

		expect(notifications[0].message).toContain("inactive");
	});
});
