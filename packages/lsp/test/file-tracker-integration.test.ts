import { describe, expect, it } from "vitest";
import type { FileTracker } from "../src/client/file-tracker.js";

describe("FileTracker integration with hooks", () => {
	it("should evict old files when didOpen exceeds maxOpenFiles", async () => {
		const mod = await import("../src/client/file-tracker.js");
		const closed: string[] = [];
		const tracker = mod.createFileTracker({ maxOpenFiles: 2 });

		const didCloseNotifications: string[] = [];
		const onClose = (file: string) => {
			didCloseNotifications.push(file);
		};

		tracker.open("src/a.ts", onClose);
		tracker.open("src/b.ts", onClose);
		tracker.open("src/c.ts", onClose);

		expect(tracker.getOpenFiles()).toEqual(["src/b.ts", "src/c.ts"]);
		expect(didCloseNotifications).toEqual(["src/a.ts"]);
	});

	it("should close idle files on cleanup", async () => {
		const mod = await import("../src/client/file-tracker.js");
		let currentTime = 1000000;
		const tracker = mod.createFileTracker({
			maxOpenFiles: 30,
			now: () => currentTime,
		});

		tracker.open("src/a.ts", () => {});
		tracker.open("src/b.ts", () => {});

		currentTime += 90000;

		const closed: string[] = [];
		const idleFiles = tracker.getIdleFiles(60000);
		for (const file of idleFiles) {
			closed.push(file);
		}
		tracker.closeAll(() => {});

		expect(idleFiles).toEqual(["src/a.ts", "src/b.ts"]);
		expect(closed).toEqual(["src/a.ts", "src/b.ts"]);
	});
});
