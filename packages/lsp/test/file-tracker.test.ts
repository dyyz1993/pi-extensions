import { describe, expect, it, vi } from "vitest";

describe("FileTracker (LRU cache)", () => {
	it("should track opened files", async () => {
		const mod = await import("../src/client/file-tracker.js");
		const tracker = mod.createFileTracker({ maxOpenFiles: 30 });
		const closed: string[] = [];

		tracker.open("src/a.ts", (file) => closed.push(file));
		tracker.open("src/b.ts", (file) => closed.push(file));

		expect(tracker.getOpenFiles()).toEqual(["src/a.ts", "src/b.ts"]);
		expect(closed).toEqual([]);
	});

	it("should evict oldest file when exceeding maxOpenFiles", async () => {
		const mod = await import("../src/client/file-tracker.js");
		const tracker = mod.createFileTracker({ maxOpenFiles: 3 });
		const closed: string[] = [];

		tracker.open("src/a.ts", (file) => closed.push(file));
		tracker.open("src/b.ts", (file) => closed.push(file));
		tracker.open("src/c.ts", (file) => closed.push(file));
		tracker.open("src/d.ts", (file) => closed.push(file));

		expect(tracker.getOpenFiles()).toEqual(["src/b.ts", "src/c.ts", "src/d.ts"]);
		expect(closed).toEqual(["src/a.ts"]);
	});

	it("should update access time on re-open", async () => {
		const mod = await import("../src/client/file-tracker.js");
		const tracker = mod.createFileTracker({ maxOpenFiles: 3 });
		const closed: string[] = [];

		tracker.open("src/a.ts", (file) => closed.push(file));
		tracker.open("src/b.ts", (file) => closed.push(file));
		tracker.open("src/a.ts", (file) => closed.push(file));
		tracker.open("src/c.ts", (file) => closed.push(file));
		tracker.open("src/d.ts", (file) => closed.push(file));

		expect(closed).toEqual(["src/b.ts"]);
		expect(tracker.getOpenFiles()).toEqual(["src/a.ts", "src/c.ts", "src/d.ts"]);
	});

	it("should close evicted files via didClose callback", async () => {
		const mod = await import("../src/client/file-tracker.js");
		const tracker = mod.createFileTracker({ maxOpenFiles: 2 });
		const closed: string[] = [];

		tracker.open("src/a.ts", (file) => closed.push(file));
		tracker.open("src/b.ts", (file) => closed.push(file));
		tracker.open("src/c.ts", (file) => closed.push(file));
		tracker.open("src/d.ts", (file) => closed.push(file));

		expect(closed).toEqual(["src/a.ts", "src/b.ts"]);
	});

	it("should return idle files after timeout", async () => {
		const mod = await import("../src/client/file-tracker.js");
		let currentTime = 1000000;

		const tracker = mod.createFileTracker({
			maxOpenFiles: 30,
			now: () => currentTime,
		});

		tracker.open("src/old.ts", () => {});
		currentTime += 30000;
		tracker.open("src/new.ts", () => {});

		currentTime += 35000;
		const idle = tracker.getIdleFiles(60000);
		expect(idle).toEqual(["src/old.ts"]);
	});

	it("should be idempotent when clearing empty tracker", async () => {
		const mod = await import("../src/client/file-tracker.js");
		const tracker = mod.createFileTracker({ maxOpenFiles: 30 });

		tracker.closeAll(() => {});
		tracker.closeAll(() => {});

		expect(tracker.getOpenFiles()).toEqual([]);
	});

	it("should close all files via closeAll", async () => {
		const mod = await import("../src/client/file-tracker.js");
		const tracker = mod.createFileTracker({ maxOpenFiles: 30 });
		const closed: string[] = [];

		tracker.open("src/a.ts", () => {});
		tracker.open("src/b.ts", () => {});
		tracker.closeAll((file) => closed.push(file));

		expect(tracker.getOpenFiles()).toEqual([]);
		expect(closed).toEqual(["src/a.ts", "src/b.ts"]);
	});
});
