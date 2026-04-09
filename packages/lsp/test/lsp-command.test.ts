import type { ExtensionAPI, ExtensionCommandContext } from "@mariozechner/pi-coding-agent";
import { describe, expect, it } from "vitest";
import type { DiagnosticsMode, DiagnosticsModeName } from "../src/hooks/diagnostics-mode.js";
import { createDiagnosticsMode } from "../src/hooks/diagnostics-mode.js";

function createFakePi(): {
	pi: ExtensionAPI;
	getCommand(name: string): { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> } | undefined;
} {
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

function createFakeCommandContext(): {
	ctx: ExtensionCommandContext;
	notifications: Array<{ message: string; type: string }>;
} {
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

function registerLspCommand(pi: ExtensionAPI, mode: DiagnosticsMode) {
	pi.registerCommand("lsp", {
		description: "Switch LSP diagnostics mode",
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

describe("/lsp command", () => {
	it("should switch mode via /lsp agent_end", async () => {
		const mode = createDiagnosticsMode("edit_write");
		const { pi, getCommand } = createFakePi();
		registerLspCommand(pi, mode);

		const cmd = getCommand("lsp");
		expect(cmd).toBeDefined();

		const { ctx } = createFakeCommandContext();
		await cmd!.handler("agent_end", ctx);

		expect(mode.get()).toBe("agent_end");
	});

	it("should switch mode via /lsp edit_write", async () => {
		const mode = createDiagnosticsMode("agent_end");
		const { pi, getCommand } = createFakePi();
		registerLspCommand(pi, mode);

		const cmd = getCommand("lsp")!;
		const { ctx } = createFakeCommandContext();
		await cmd.handler("edit_write", ctx);

		expect(mode.get()).toBe("edit_write");
	});

	it("should switch mode via /lsp disabled", async () => {
		const mode = createDiagnosticsMode("agent_end");
		const { pi, getCommand } = createFakePi();
		registerLspCommand(pi, mode);

		const cmd = getCommand("lsp")!;
		const { ctx } = createFakeCommandContext();
		await cmd.handler("disabled", ctx);

		expect(mode.get()).toBe("disabled");
	});

	it("should show current mode when called without args", async () => {
		const mode = createDiagnosticsMode("agent_end");
		const { pi, getCommand } = createFakePi();
		registerLspCommand(pi, mode);

		const cmd = getCommand("lsp")!;
		const { ctx, notifications } = createFakeCommandContext();
		await cmd.handler("", ctx);

		expect(mode.get()).toBe("agent_end");
		expect(notifications[0].message).toContain("agent_end");
	});

	it("should reject invalid mode", async () => {
		const mode = createDiagnosticsMode("agent_end");
		const { pi, getCommand } = createFakePi();
		registerLspCommand(pi, mode);

		const cmd = getCommand("lsp")!;
		const { ctx, notifications } = createFakeCommandContext();
		await cmd.handler("invalid_mode", ctx);

		expect(mode.get()).toBe("agent_end");
		expect(notifications[0].message).toContain("Invalid mode");
	});
});
