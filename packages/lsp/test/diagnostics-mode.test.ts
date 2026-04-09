import { describe, expect, it } from "vitest";

describe("DiagnosticsMode", () => {
	it("should default to agent_end mode", async () => {
		const mod = await import("../src/hooks/diagnostics-mode.js");
		const mode = mod.createDiagnosticsMode();
		expect(mode.get()).toBe("agent_end");
	});

	it("should switch between all three modes", async () => {
		const mod = await import("../src/hooks/diagnostics-mode.js");
		const mode = mod.createDiagnosticsMode();
		mode.set("edit_write");
		expect(mode.get()).toBe("edit_write");
		mode.set("disabled");
		expect(mode.get()).toBe("disabled");
		mode.set("agent_end");
		expect(mode.get()).toBe("agent_end");
	});

	it("should ignore invalid mode values", async () => {
		const mod = await import("../src/hooks/diagnostics-mode.js");
		const mode = mod.createDiagnosticsMode();
		mode.set("invalid" as any);
		expect(mode.get()).toBe("agent_end");
	});

	it("should track touched files and clear on demand", async () => {
		const mod = await import("../src/hooks/diagnostics-mode.js");
		const mode = mod.createDiagnosticsMode();
		mode.addTouchedFile("src/a.ts");
		mode.addTouchedFile("src/b.ts");
		mode.addTouchedFile("src/a.ts");
		expect(mode.getTouchedFiles()).toEqual(["src/a.ts", "src/b.ts"]);
		mode.clearTouchedFiles();
		expect(mode.getTouchedFiles()).toEqual([]);
	});

	it("should be idempotent when clearing empty touched files", async () => {
		const mod = await import("../src/hooks/diagnostics-mode.js");
		const mode = mod.createDiagnosticsMode();
		mode.clearTouchedFiles();
		mode.clearTouchedFiles();
		expect(mode.getTouchedFiles()).toEqual([]);
	});
});
