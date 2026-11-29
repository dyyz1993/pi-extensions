import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI, ExtensionCommandContext } from "@mariozechner/pi-coding-agent";
import { createFileTracker } from "./client/file-tracker.js";
import { createLspRuntimeRegistry } from "./client/registry.js";
import { createLspConfigResolver } from "./config/resolver.js";
import { createAgentEndHook } from "./hooks/agent-end.js";
import { createDiagnosticsMode, type DiagnosticsModeName } from "./hooks/diagnostics-mode.js";
import { createWriteThroughHooks } from "./hooks/writethrough.js";
import { createLspToolRouter } from "./tools/lsp-tool.js";

export default function lspExtension(pi: ExtensionAPI): void {
	// setName() only exists in the fork's extension API; upstream pi has none.
	(pi as unknown as { setName?: (name: string) => void }).setName?.("lsp");
	const runtime = createLspRuntimeRegistry();
	const configResolver = createLspConfigResolver();
	const toolRouter = createLspToolRouter(runtime, {
		getResolvedConfig: () => configResolver.resolve(),
	});
	const mode = createDiagnosticsMode();
	const fileTracker = createFileTracker({ maxOpenFiles: 30 });
	const writeThroughHooks = createWriteThroughHooks(runtime, {}, mode, fileTracker);
	const agentEndHook = createAgentEndHook(runtime, mode, fileTracker);

	let idleCleanupTimer: ReturnType<typeof setTimeout> | undefined;

	toolRouter.register(pi);
	writeThroughHooks.register(pi);
	agentEndHook.register(pi);

	pi.on("session_start", async (_event, ctx) => {
		const config = configResolver.resolve();
		await runtime.start(config);
		const status = runtime.getStatus();
		if (status.state === "error") {
			ctx.ui.notify(`LSP startup failed: ${status.reason}`, "warning");
		}
	});

	pi.on("session_shutdown", async () => {
		if (idleCleanupTimer !== undefined) {
			clearTimeout(idleCleanupTimer);
			idleCleanupTimer = undefined;
		}
		fileTracker.closeAll((evictedFile) => {
			const evictedUri = pathToFileURL(resolve(process.cwd(), evictedFile)).href;
			runtime.notify("textDocument/didClose", { textDocument: { uri: evictedUri } }, { path: evictedFile });
		});
		await runtime.stop();
	});

	pi.on("agent_end", async () => {
		if (idleCleanupTimer !== undefined) {
			clearTimeout(idleCleanupTimer);
		}
		idleCleanupTimer = setTimeout(() => {
			const idleFiles = fileTracker.getIdleFiles(60000);
			for (const file of idleFiles) {
				const uri = pathToFileURL(resolve(process.cwd(), file)).href;
				runtime.notify("textDocument/didClose", { textDocument: { uri } }, { path: file });
			}
			fileTracker.closeAll(() => {});
		}, 30000);
	});

	pi.registerCommand("lsp-status", {
		description: "Show health information for the LSP extension scaffold",
		handler: async (_args, ctx) => {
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

	pi.registerCommand("lsp", {
		description: "Switch LSP diagnostics mode (agent_end | edit_write | disabled)",
		handler: async (args: string, ctx: ExtensionCommandContext) => {
			const trimmed = args.trim();
			if (!trimmed) {
				ctx.ui.notify(`LSP diagnostics mode: ${mode.get()}`, "info");
				return;
			}

			const validModes: DiagnosticsModeName[] = ["agent_end", "edit_write", "disabled"];
			if (!validModes.includes(trimmed as DiagnosticsModeName)) {
				ctx.ui.notify(`Invalid mode "${trimmed}". Valid modes: ${validModes.join(", ")}`, "warning");
				return;
			}

			mode.set(trimmed as DiagnosticsModeName);
			ctx.ui.notify(`LSP diagnostics mode set to: ${mode.get()}`, "info");
		},
	});
}
