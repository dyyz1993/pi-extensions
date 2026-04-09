import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext, ToolResultEvent } from "@mariozechner/pi-coding-agent";
import { afterEach, describe, expect, it } from "vitest";
import { createFileTracker } from "../src/client/file-tracker.js";
import type { LspRuntimeRegistry } from "../src/client/registry.js";
import type { DiagnosticsMode } from "../src/hooks/diagnostics-mode.js";

function createFakeMode(overrides: Partial<DiagnosticsMode> & { current?: string } = {}): DiagnosticsMode {
	const { current: initialMode, ...modeOverrides } = overrides;
	let current: string = initialMode ?? "edit_write";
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

function createFakeRuntime(): TrackedRuntime {
	const notifications: Array<{ method: string; params: unknown }> = [];
	const requests: Array<{ method: string; params: unknown }> = [];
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
		getPublishedDiagnostics: () => [],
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
	getHandler(): Function | undefined;
} {
	let handler: Function | undefined;
	const pi = {
		on: (event: string, h: Function) => {
			if (event === "tool_result") handler = h;
		},
	} as any as ExtensionAPI;
	return { pi, getHandler: () => handler };
}

function createFakeContext(): ExtensionContext {
	return {
		ui: { notify: () => {} } as any,
		hasUI: true,
		cwd: "/test",
	} as any as ExtensionContext;
}

function makeToolResultEvent(toolName: string, path: string, isError = false): ToolResultEvent {
	return {
		type: "tool_result",
		toolCallId: "call-1",
		toolName: toolName as any,
		input: { path },
		content: [{ type: "text", text: "ok" }],
		isError,
	} as any as ToolResultEvent;
}

describe("edit_write hook", () => {
	let tempDir: string | undefined;

	afterEach(() => {
		if (tempDir) {
			rmSync(tempDir, { recursive: true, force: true });
			tempDir = undefined;
		}
	});

	it("should run didOpen and diagnostics when mode is edit_write", async () => {
		tempDir = mkdtempSync(join(tmpdir(), "lsp-test-"));
		const filePath = join(tempDir, "foo.ts");
		writeFileSync(filePath, "const x = 1;\n");

		const mode = createFakeMode({ current: "edit_write" });
		const runtime = createFakeRuntime();
		const { pi, getHandler } = createFakePi();

		const mod = await import("../src/hooks/writethrough.js");
		const hooks = mod.createWriteThroughHooks(
			runtime,
			{ cwd: tempDir, formatOnWrite: false, diagnosticsOnWrite: true },
			mode,
		);
		hooks.register(pi);

		const handler = getHandler();
		const event = makeToolResultEvent("write", "foo.ts");
		const ctx = createFakeContext();
		await handler!(event, ctx);

		expect(runtime.notifications.some((n) => n.method === "textDocument/didOpen")).toBe(true);
	});

	it("should skip diagnostics but do didOpen when mode is agent_end", async () => {
		tempDir = mkdtempSync(join(tmpdir(), "lsp-test-"));
		const filePath = join(tempDir, "bar.ts");
		writeFileSync(filePath, "const y = 2;\n");

		const mode = createFakeMode({ current: "agent_end" });
		const runtime = createFakeRuntime();
		const { pi, getHandler } = createFakePi();

		const mod = await import("../src/hooks/writethrough.js");
		const hooks = mod.createWriteThroughHooks(
			runtime,
			{ cwd: tempDir, formatOnWrite: false, diagnosticsOnWrite: true },
			mode,
		);
		hooks.register(pi);

		const handler = getHandler();
		const event = makeToolResultEvent("write", "bar.ts");
		const ctx = createFakeContext();
		await handler!(event, ctx);

		expect(runtime.notifications.some((n) => n.method === "textDocument/didOpen")).toBe(true);
		expect(runtime.requests.some((r) => r.method === "textDocument/diagnostic")).toBe(false);
	});

	it("should skip all LSP processing when mode is disabled", async () => {
		const mode = createFakeMode({ current: "disabled" });
		const runtime = createFakeRuntime();
		const { pi, getHandler } = createFakePi();

		const mod = await import("../src/hooks/writethrough.js");
		const hooks = mod.createWriteThroughHooks(
			runtime,
			{ cwd: "/test", formatOnWrite: false, diagnosticsOnWrite: true },
			mode,
		);
		hooks.register(pi);

		const handler = getHandler();
		const event = makeToolResultEvent("write", "baz.ts");
		const ctx = createFakeContext();
		await handler!(event, ctx);

		expect(runtime.notifications).toHaveLength(0);
		expect(runtime.requests).toHaveLength(0);
	});

	it("should skip non-write/edit tool results", async () => {
		const mode = createFakeMode({ current: "edit_write" });
		const runtime = createFakeRuntime();
		const { pi, getHandler } = createFakePi();

		const mod = await import("../src/hooks/writethrough.js");
		const hooks = mod.createWriteThroughHooks(
			runtime,
			{ cwd: "/test", formatOnWrite: false, diagnosticsOnWrite: true },
			mode,
		);
		hooks.register(pi);

		const handler = getHandler();
		const event = makeToolResultEvent("bash", "script.sh");
		const ctx = createFakeContext();
		const result = await handler!(event, ctx);

		expect(result).toBeUndefined();
		expect(runtime.notifications).toHaveLength(0);
	});

	it("should skip error tool results", async () => {
		const mode = createFakeMode({ current: "edit_write" });
		const runtime = createFakeRuntime();
		const { pi, getHandler } = createFakePi();

		const mod = await import("../src/hooks/writethrough.js");
		const hooks = mod.createWriteThroughHooks(
			runtime,
			{ cwd: "/test", formatOnWrite: false, diagnosticsOnWrite: true },
			mode,
		);
		hooks.register(pi);

		const handler = getHandler();
		const event = makeToolResultEvent("write", "err.ts", true);
		const ctx = createFakeContext();
		const result = await handler!(event, ctx);

		expect(result).toBeUndefined();
		expect(runtime.notifications).toHaveLength(0);
	});

	it("should record touched file when mode is agent_end", async () => {
		tempDir = mkdtempSync(join(tmpdir(), "lsp-test-"));
		writeFileSync(join(tempDir, "touched.ts"), "const z = 3;\n");

		const touchedFiles: string[] = [];
		const mode = createFakeMode({
			current: "agent_end",
			addTouchedFile: (fp: string) => {
				if (!touchedFiles.includes(fp)) touchedFiles.push(fp);
			},
		});
		const runtime = createFakeRuntime();
		const { pi, getHandler } = createFakePi();

		const mod = await import("../src/hooks/writethrough.js");
		const hooks = mod.createWriteThroughHooks(
			runtime,
			{ cwd: tempDir, formatOnWrite: false, diagnosticsOnWrite: true },
			mode,
		);
		hooks.register(pi);

		const handler = getHandler();
		const event = makeToolResultEvent("write", "touched.ts");
		const ctx = createFakeContext();
		await handler!(event, ctx);

		expect(touchedFiles).toEqual(["touched.ts"]);
	});
});

describe("edit_write hook — FileTracker + formatOnWrite", () => {
	let tempDir: string | undefined;

	afterEach(() => {
		if (tempDir) {
			rmSync(tempDir, { recursive: true, force: true });
			tempDir = undefined;
		}
	});

	it("should evict files via FileTracker when maxOpenFiles exceeded", async () => {
		tempDir = mkdtempSync(join(tmpdir(), "lsp-ft-"));
		const files = ["a.ts", "b.ts", "c.ts"];
		for (const f of files) {
			writeFileSync(join(tempDir, f), `const ${f[0]} = 1;\n`);
		}

		const fileTracker = createFileTracker({ maxOpenFiles: 2 });
		const mode = createFakeMode({ current: "edit_write" });
		const runtime = createFakeRuntime();
		const { pi, getHandler } = createFakePi();

		const mod = await import("../src/hooks/writethrough.js");
		const hooks = mod.createWriteThroughHooks(
			runtime,
			{ cwd: tempDir, formatOnWrite: false, diagnosticsOnWrite: false },
			mode,
			fileTracker,
		);
		hooks.register(pi);

		const handler = getHandler()!;
		const ctx = createFakeContext();
		for (const f of files) {
			await handler(makeToolResultEvent("write", f), ctx);
		}

		expect(runtime.notifications.some((n) => n.method === "textDocument/didClose")).toBe(true);
		expect(fileTracker.getOpenFiles().length).toBe(2);
	});

	it("should call textDocument/formatting when formatOnWrite=true", async () => {
		tempDir = mkdtempSync(join(tmpdir(), "lsp-fmt-"));
		writeFileSync(join(tempDir, "fmt.ts"), "const  x  =  1;\n");

		const mode = createFakeMode({ current: "edit_write" });
		const runtime = createFakeRuntime();
		runtime.request = async (method: string, params: unknown) => {
			runtime.requests.push({ method, params });
			if (method === "textDocument/formatting") {
				return [
					{
						range: { start: { line: 0, character: 0 }, end: { line: 0, character: 17 } },
						newText: "const x = 1;\n",
					},
				];
			}
			return null;
		};
		const { pi, getHandler } = createFakePi();

		const mod = await import("../src/hooks/writethrough.js");
		const hooks = mod.createWriteThroughHooks(
			runtime,
			{ cwd: tempDir, formatOnWrite: true, diagnosticsOnWrite: false },
			mode,
		);
		hooks.register(pi);

		const handler = getHandler()!;
		const ctx = createFakeContext();
		await handler(makeToolResultEvent("write", "fmt.ts"), ctx);

		expect(runtime.requests.some((r) => r.method === "textDocument/formatting")).toBe(true);
	});

	it("should return content with [LSP] prefix when diagnostics found", async () => {
		tempDir = mkdtempSync(join(tmpdir(), "lsp-diag-"));
		writeFileSync(join(tempDir, "diag.ts"), "const x = 1;\n");

		const mode = createFakeMode({ current: "edit_write" });
		const runtime = createFakeRuntime();
		runtime.getPublishedDiagnostics = (_filePath?: string) => [
			{
				message: "test error",
				severity: 1,
				range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } },
			},
		];
		const { pi, getHandler } = createFakePi();

		const mod = await import("../src/hooks/writethrough.js");
		const hooks = mod.createWriteThroughHooks(
			runtime,
			{ cwd: tempDir, formatOnWrite: false, diagnosticsOnWrite: true },
			mode,
		);
		hooks.register(pi);

		const handler = getHandler()!;
		const ctx = createFakeContext();
		const result = await handler(makeToolResultEvent("write", "diag.ts"), ctx);

		expect(result).toBeDefined();
		expect(result.content.some((c: any) => c.text?.includes("[LSP]"))).toBe(true);
	}, 10000);
});
