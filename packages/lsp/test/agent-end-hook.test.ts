import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import { createFileTracker } from "../src/client/file-tracker.js";
import type { LspRuntimeRegistry } from "../src/client/registry.js";
import type { DiagnosticsMode } from "../src/hooks/diagnostics-mode.js";

function createFakeMode(overrides: Partial<DiagnosticsMode> & { current?: string } = {}): DiagnosticsMode {
	const { current: initialMode, ...modeOverrides } = overrides;
	let current: string = initialMode ?? "agent_end";
	const touchedFiles: string[] = [];
	return {
		get: () => current as any,
		set: (mode: any) => {
			if (["agent_end", "edit_write", "disabled"].includes(mode)) current = mode;
		},
		addTouchedFile: (fp: string) => {
			if (!touchedFiles.includes(fp)) touchedFiles.push(fp);
		},
		getTouchedFiles: () => [...touchedFiles],
		clearTouchedFiles: () => {
			touchedFiles.length = 0;
		},
		...modeOverrides,
	};
}

interface TrackedRuntime extends LspRuntimeRegistry {
	notifications: Array<{ method: string; params: unknown }>;
	requests: Array<{ method: string; params: unknown }>;
}

function createFakeRuntime(
	options: {
		publishedDiagnostics?: Array<{
			filePath: string;
			diagnostics: Array<{ message: string; severity?: number; range: any }>;
		}>;
	} = {},
): TrackedRuntime {
	const notifications: Array<{ method: string; params: unknown }> = [];
	const requests: Array<{ method: string; params: unknown }> = [];
	const diagMap = new Map((options.publishedDiagnostics ?? []).map((d) => [d.filePath, d.diagnostics]));
	return {
		notifications,
		requests,
		start: async () => {},
		stop: async () => {},
		reload: async () => {},
		request: async (method: string, params: unknown) => {
			requests.push({ method, params });
			return null;
		},
		requestAll: async (method: string, params: unknown) => {
			requests.push({ method, params });
			return [null];
		},
		notify: (method: string, params: unknown) => {
			notifications.push({ method, params });
		},
		getPublishedDiagnostics: (filePath?: string) => {
			if (filePath) return diagMap.get(filePath) ?? [];
			return [];
		},
		getStatus: () => ({
			state: "ready",
			reason: "ok",
			configuredServers: 1,
			activeServers: 1,
			servers: [],
		}),
		getStatusForPath: () => ({
			state: "ready",
			reason: "ok",
			configuredCommand: ["tsserver"],
			activeCommand: ["tsserver"],
			transport: "direct" as const,
			lspmuxAvailable: false,
			fallbackReason: undefined,
			pid: 1,
			diagnosticsCount: 0,
		}),
	} as TrackedRuntime;
}

function createFakePi(): {
	pi: ExtensionAPI;
	getAgentEndHandler(): Function | undefined;
} {
	let handler: Function | undefined;
	const pi = {
		on: (event: string, h: Function) => {
			if (event === "agent_end") handler = h;
		},
	} as any as ExtensionAPI;
	return { pi, getAgentEndHandler: () => handler };
}

function createFakeContext(): {
	ctx: ExtensionContext;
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
		} as any as ExtensionContext,
		notifications,
	};
}

describe("agent_end hook", () => {
	it("should run diagnostics on all touched files at agent_end", async () => {
		const mode = createFakeMode({ current: "agent_end" });
		mode.addTouchedFile("src/a.ts");
		mode.addTouchedFile("src/b.ts");

		const runtime = createFakeRuntime();
		const { pi, getAgentEndHandler } = createFakePi();

		const mod = await import("../src/hooks/agent-end.js");
		const hook = mod.createAgentEndHook(runtime, mode);
		hook.register(pi);

		const handler = getAgentEndHandler();
		expect(handler).toBeDefined();

		const { ctx, notifications } = createFakeContext();
		await handler!({ type: "agent_end", messages: [] }, ctx);

		const didOpenCount = runtime.notifications.filter((n) => n.method === "textDocument/didOpen").length;
		expect(didOpenCount).toBe(2);
		expect(mode.getTouchedFiles()).toEqual([]);
	});

	it("should skip when no touched files", async () => {
		const mode = createFakeMode({ current: "agent_end" });
		const runtime = createFakeRuntime();
		const { pi, getAgentEndHandler } = createFakePi();

		const mod = await import("../src/hooks/agent-end.js");
		const hook = mod.createAgentEndHook(runtime, mode);
		hook.register(pi);

		const handler = getAgentEndHandler();
		const { ctx, notifications } = createFakeContext();
		await handler!({ type: "agent_end", messages: [] }, ctx);

		expect(runtime.notifications).toHaveLength(0);
		expect(runtime.requests).toHaveLength(0);
	});

	it("should skip when mode is not agent_end", async () => {
		const mode = createFakeMode({ current: "edit_write" });
		mode.addTouchedFile("src/a.ts");

		const runtime = createFakeRuntime();
		const { pi, getAgentEndHandler } = createFakePi();

		const mod = await import("../src/hooks/agent-end.js");
		const hook = mod.createAgentEndHook(runtime, mode);
		hook.register(pi);

		const handler = getAgentEndHandler();
		const { ctx, notifications } = createFakeContext();
		await handler!({ type: "agent_end", messages: [] }, ctx);

		expect(runtime.notifications).toHaveLength(0);
		expect(runtime.requests).toHaveLength(0);
	});

	it("should skip when mode is disabled", async () => {
		const mode = createFakeMode({ current: "disabled" });
		mode.addTouchedFile("src/a.ts");

		const runtime = createFakeRuntime();
		const { pi, getAgentEndHandler } = createFakePi();

		const mod = await import("../src/hooks/agent-end.js");
		const hook = mod.createAgentEndHook(runtime, mode);
		hook.register(pi);

		const handler = getAgentEndHandler();
		const { ctx, notifications } = createFakeContext();
		await handler!({ type: "agent_end", messages: [] }, ctx);

		expect(runtime.notifications).toHaveLength(0);
	});

	it("should handle errors gracefully per file", async () => {
		const mode = createFakeMode({ current: "agent_end" });
		mode.addTouchedFile("src/good.ts");
		mode.addTouchedFile("src/bad.ts");
		mode.addTouchedFile("src/also-good.ts");

		let callCount = 0;
		const runtime = createFakeRuntime();
		const origNotify = runtime.notify.bind(runtime);
		runtime.notify = (method: string, params: unknown) => {
			callCount++;
			if (method === "textDocument/didOpen" && callCount === 2) {
				throw new Error("simulated failure for bad.ts");
			}
			origNotify(method, params);
		};

		const { pi, getAgentEndHandler } = createFakePi();
		const mod = await import("../src/hooks/agent-end.js");
		const hook = mod.createAgentEndHook(runtime, mode);
		hook.register(pi);

		const handler = getAgentEndHandler();
		const { ctx, notifications } = createFakeContext();
		await handler!({ type: "agent_end", messages: [] }, ctx);

		expect(runtime.notifications.filter((n) => n.method === "textDocument/didOpen").length).toBeGreaterThanOrEqual(1);
		expect(mode.getTouchedFiles()).toEqual([]);
	});

	it("should merge push + pull diagnostics from all servers", async () => {
		const mode = createFakeMode({ current: "agent_end" });
		mode.addTouchedFile("src/mixed.ts");

		const runtime = createFakeRuntime({
			publishedDiagnostics: [
				{
					filePath: "src/mixed.ts",
					diagnostics: [
						{
							message: "push error 1",
							severity: 1,
							range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
						},
						{
							message: "push warning 1",
							severity: 2,
							range: { start: { line: 1, character: 0 }, end: { line: 1, character: 1 } },
						},
					],
				},
			],
		});

		const { pi, getAgentEndHandler } = createFakePi();
		const mod = await import("../src/hooks/agent-end.js");
		const hook = mod.createAgentEndHook(runtime, mode);
		hook.register(pi);

		const handler = getAgentEndHandler();
		const { ctx, notifications } = createFakeContext();
		await handler!({ type: "agent_end", messages: [] }, ctx);

		expect(notifications.length).toBeGreaterThan(0);
		const diagNotification = notifications.find((n) => n.message.includes("[LSP]"));
		expect(diagNotification).toBeDefined();
		expect(mode.getTouchedFiles()).toEqual([]);
	});
});

describe("agent_end hook — FileTracker", () => {
	let tempDir: string | undefined;

	afterEach(() => {
		if (tempDir) {
			rmSync(tempDir, { recursive: true, force: true });
			tempDir = undefined;
		}
	});

	it("should evict files via FileTracker in agent_end", async () => {
		const fileTracker = createFileTracker({ maxOpenFiles: 2 });
		const mode = createFakeMode({ current: "agent_end" });
		mode.addTouchedFile("a.ts");
		mode.addTouchedFile("b.ts");
		mode.addTouchedFile("c.ts");

		const runtime = createFakeRuntime();
		const { pi, getAgentEndHandler } = createFakePi();

		const mod = await import("../src/hooks/agent-end.js");
		const hook = mod.createAgentEndHook(runtime, mode, fileTracker);
		hook.register(pi);

		const handler = getAgentEndHandler()!;
		const { ctx } = createFakeContext();
		await handler({ type: "agent_end", messages: [] }, ctx);

		expect(runtime.notifications.some((n) => n.method === "textDocument/didClose")).toBe(true);
		expect(fileTracker.getOpenFiles().length).toBeLessThanOrEqual(2);
	}, 15000);

	it("should use real file content in didOpen notification", async () => {
		tempDir = mkdtempSync(join(tmpdir(), "lsp-ae-"));
		writeFileSync(join(tempDir, "real.ts"), "const x = 1;\n");

		const mode = createFakeMode({ current: "agent_end" });
		mode.addTouchedFile("real.ts");

		const runtime = createFakeRuntime();
		const { pi, getAgentEndHandler } = createFakePi();

		const mod = await import("../src/hooks/agent-end.js");
		const hook = mod.createAgentEndHook(runtime, mode);
		hook.register(pi);

		const handler = getAgentEndHandler()!;
		const { ctx } = createFakeContext();
		(ctx as any).cwd = tempDir;
		await handler({ type: "agent_end", messages: [] }, ctx);

		const didOpen = runtime.notifications.find((n) => n.method === "textDocument/didOpen");
		expect(didOpen).toBeDefined();
		const params = didOpen!.params as any;
		expect(params.textDocument.text).toContain("const x = 1");
	}, 10000);
});
