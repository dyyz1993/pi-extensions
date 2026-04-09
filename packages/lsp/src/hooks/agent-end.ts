import { readFile as fsReadFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import type { FileTracker } from "../client/file-tracker.js";
import type { LspRuntimeRegistry } from "../client/registry.js";
import { extractPullDiagnostics, languageIdFromPath } from "../utils/lsp-helpers.js";
import type { DiagnosticsMode } from "./diagnostics-mode.js";

export interface AgentEndHook {
	register(pi: ExtensionAPI): void;
}

export function createAgentEndHook(
	runtime: LspRuntimeRegistry,
	mode: DiagnosticsMode,
	fileTracker?: FileTracker,
): AgentEndHook {
	return {
		register(pi: ExtensionAPI): void {
			pi.on("agent_end", async (event, ctx) => {
				await handleAgentEnd(ctx);
			});
		},
	};

	async function handleAgentEnd(ctx: ExtensionContext): Promise<void> {
		if (mode.get() !== "agent_end") {
			return;
		}

		const touchedFiles = mode.getTouchedFiles();
		if (touchedFiles.length === 0) {
			return;
		}

		for (const filePath of touchedFiles) {
			try {
				await runDiagnosticsForFile(filePath, ctx);
			} catch {
				// skip files that fail
			}
		}

		mode.clearTouchedFiles();
	}

	async function runDiagnosticsForFile(filePath: string, ctx: ExtensionContext): Promise<void> {
		const cwd = ctx.cwd ?? process.cwd();
		const uri = pathToFileURL(resolve(cwd, filePath)).href;

		if (fileTracker) {
			fileTracker.open(filePath, (evictedFile) => {
				const evictedUri = pathToFileURL(resolve(cwd, evictedFile)).href;
				runtime.notify("textDocument/didClose", { textDocument: { uri: evictedUri } }, { path: evictedFile });
			});
		}

		let fileContent = "";
		try {
			fileContent = await fsReadFile(resolve(cwd, filePath), "utf8");
		} catch {}

		runtime.notify(
			"textDocument/didOpen",
			{
				textDocument: {
					uri,
					languageId: languageIdFromPath(filePath),
					version: Date.now(),
					text: fileContent,
				},
			},
			{ path: filePath },
		);

		await new Promise((resolve) => setTimeout(resolve, 2000));

		let diagnostics = runtime.getPublishedDiagnostics(filePath);

		try {
			const results = await runtime.requestAll(
				"textDocument/diagnostic",
				{ textDocument: { uri } },
				{ path: filePath, timeoutMs: 8000 },
			);
			for (const result of results) {
				if (!result) continue;
				const pulled = extractPullDiagnostics(result);
				if (pulled.length > 0) {
					diagnostics = diagnostics.concat(pulled);
				}
			}
		} catch {}

		if (diagnostics.length > 0) {
			const summary = summarizeDiagnostics(diagnostics);
			ctx.ui.notify(`[LSP] ${filePath}: ${summary}`, "warning");
		}
	}
}

function summarizeDiagnostics(diagnostics: Array<{ severity?: number }>): string {
	if (diagnostics.length === 0) {
		return "no diagnostics";
	}

	let errors = 0;
	let warnings = 0;
	let infos = 0;
	for (const diagnostic of diagnostics) {
		switch (diagnostic.severity) {
			case 1:
				errors += 1;
				break;
			case 2:
				warnings += 1;
				break;
			default:
				infos += 1;
				break;
		}
	}

	const parts = [`${diagnostics.length} diagnostics`];
	if (errors > 0) parts.push(`${errors} errors`);
	if (warnings > 0) parts.push(`${warnings} warnings`);
	if (infos > 0) parts.push(`${infos} info`);
	return parts.join(", ");
}
