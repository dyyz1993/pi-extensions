# LSP agent_end 模式 + 资源管理迁移计划

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 将 pi-hooks 的 agent_end 批量诊断模式和 LRU 资源管理迁移到我们的 LSP 扩展，保留现有 ESLint 支持，支持三种诊断模式切换。

**Architecture:** 新增 `hooks/diagnostics-mode.ts` 管理三种模式（agent_end / edit_write / disabled），改造 `writethrough.ts` 为 edit_write 模式实现，新增 `hooks/agent-end.ts` 实现 agent_end 模式。在 `runtime.ts` 增加 LRU 文件缓存和空闲清理。通过 `/lsp` 命令切换模式。

**Tech Stack:** TypeScript, vitest, @mariozechner/pi-coding-agent ExtensionAPI

---

## Phase 1: DiagnosticsMode 模块（纯状态，无副作用）

### Task 1: DiagnosticsMode — 写失败测试

**Files:**
- Create: `packages/lsp/test/diagnostics-mode.test.ts`
- Create: `packages/lsp/src/hooks/diagnostics-mode.ts`

**Step 1: 写测试**

```typescript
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
    mode.addTouchedFile("src/a.ts"); // duplicate ignored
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
```

**Step 2: 运行测试验证失败**

Run: `npx vitest run packages/lsp/test/diagnostics-mode.test.ts`
Expected: FAIL — module not found

**Step 3: 写最小实现**

```typescript
// packages/lsp/src/hooks/diagnostics-mode.ts

export type DiagnosticsModeName = "agent_end" | "edit_write" | "disabled";

const VALID_MODES: DiagnosticsModeName[] = ["agent_end", "edit_write", "disabled"];

export interface DiagnosticsMode {
  get(): DiagnosticsModeName;
  set(mode: DiagnosticsModeName): void;
  addTouchedFile(filePath: string): void;
  getTouchedFiles(): string[];
  clearTouchedFiles(): void;
}

export function createDiagnosticsMode(initial?: DiagnosticsModeName): DiagnosticsMode {
  let current: DiagnosticsModeName = VALID_MODES.includes(initial!) ? initial! : "agent_end";
  const touchedFiles: string[] = [];
  const touchedSet = new Set<string>();

  return {
    get(): DiagnosticsModeName {
      return current;
    },
    set(mode: DiagnosticsModeName): void {
      if (VALID_MODES.includes(mode)) {
        current = mode;
      }
    },
    addTouchedFile(filePath: string): void {
      if (!touchedSet.has(filePath)) {
        touchedSet.add(filePath);
        touchedFiles.push(filePath);
      }
    },
    getTouchedFiles(): string[] {
      return [...touchedFiles];
    },
    clearTouchedFiles(): void {
      touchedFiles.length = 0;
      touchedSet.clear();
    },
  };
}
```

**Step 4: 运行测试验证通过**

Run: `npx vitest run packages/lsp/test/diagnostics-mode.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add packages/lsp/src/hooks/diagnostics-mode.ts packages/lsp/test/diagnostics-mode.test.ts
git commit -m "feat(lsp): add DiagnosticsMode state module with tests"
```

---

## Phase 2: 改造 writethrough 为 edit_write 模式

### Task 2: 写 edit_write 模式的集成测试

**Files:**
- Create: `packages/lsp/test/edit-write-hook.test.ts`

**Step 1: 写测试**

测试 edit_write 模式在 tool_result 后立即跑诊断（行为与当前 writethrough 相同，但通过 DiagnosticsMode 控制）：

```typescript
import { describe, expect, it } from "vitest";

describe("edit_write hook", () => {
  it("should run diagnostics immediately after write when mode is edit_write", async () => {
    // 创建 mock runtime，模拟 diagnostics 返回
    // 创建 mock event (toolName=write, input.path=foo.ts, isError=false)
    // 设置 mode = "edit_write"
    // 调用 handler
    // 验证：runtime.notify("textDocument/didOpen") 被调用
    // 验证：runtime.requestAll("textDocument/diagnostic") 被调用
    // 验证：返回 content 包含 [LSP] 前缀
  });

  it("should skip diagnostics when mode is agent_end", async () => {
    // 设置 mode = "agent_end"
    // 调用 handler
    // 验证：只执行 didOpen + format，不执行 diagnostics
    // 验证：mode.addTouchedFile 被调用记录文件
  });

  it("should skip all LSP processing when mode is disabled", async () => {
    // 设置 mode = "disabled"
    // 调用 handler
    // 验证：无 runtime 调用，无返回值
  });

  it("should skip non-write/edit tool results", async () => {
    // event.toolName = "bash"
    // 验证：handler 返回 undefined
  });

  it("should skip error tool results", async () => {
    // event.isError = true
    // 验证：handler 返回 undefined
  });
});
```

**Step 2: 运行测试验证失败**

Run: `npx vitest run packages/lsp/test/edit-write-hook.test.ts`
Expected: FAIL — tests not yet implemented against real module

**Step 3: 改造 writethrough.ts**

修改 `packages/lsp/src/hooks/writethrough.ts`:
- 接受 `DiagnosticsMode` 参数
- `register()` 中检查 `mode.get()`：
  - `"disabled"` → 直接返回
  - `"agent_end"` → 只做 didOpen + format，调用 `mode.addTouchedFile()`，跳过 diagnostics
  - `"edit_write"` → 当前完整逻辑（didOpen + format + diagnostics）

**Step 4: 运行测试验证通过**

Run: `npx vitest run packages/lsp/test/edit-write-hook.test.ts`
Expected: PASS

**Step 5: Commit**

```bash
git add packages/lsp/src/hooks/writethrough.ts packages/lsp/test/edit-write-hook.test.ts
git commit -m "feat(lsp): integrate DiagnosticsMode into writethrough hook"
```

---

## Phase 3: agent_end 模式实现

### Task 3: 写 agent_end hook 的测试

**Files:**
- Create: `packages/lsp/test/agent-end-hook.test.ts`
- Create: `packages/lsp/src/hooks/agent-end.ts`

**Step 1: 写测试**

```typescript
import { describe, expect, it } from "vitest";

describe("agent_end hook", () => {
  it("should run diagnostics on all touched files at agent_end", async () => {
    // 创建 mock runtime，mock mode（touchedFiles = ["a.ts", "b.ts"]）
    // 触发 agent_end 事件
    // 验证：对每个文件调用了 notify("textDocument/didOpen")
    // 验证：对每个文件调用了 requestAll("textDocument/diagnostic")
    // 验证：结果通过 ctx.ui.notify 输出
    // 验证：touchedFiles 被清空
  });

  it("should skip when no touched files", async () => {
    // touchedFiles = []
    // 触发 agent_end
    // 验证：无 runtime 调用
  });

  it("should skip when mode is not agent_end", async () => {
    // mode = "edit_write"
    // 触发 agent_end
    // 验证：不执行
  });

  it("should skip when mode is disabled", async () => {
    // mode = "disabled"
    // 触发 agent_end
    // 验证：不执行
  });

  it("should handle errors gracefully per file", async () => {
    // touchedFiles = ["a.ts", "bad.ts", "c.ts"]
    // bad.ts 的 didOpen 抛异常
    // 验证：a.ts 和 c.ts 仍被处理
    // 验证：bad.ts 的错误被跳过
  });

  it("should merge push + pull diagnostics from all servers", async () => {
    // 模拟 TS push 2 条 + ESLint pull 2 条
    // 验证：合并后 4 条
  });
});
```

**Step 2: 运行测试验证失败**

**Step 3: 实现 agent-end.ts**

新建 `packages/lsp/src/hooks/agent-end.ts`:
- `register(pi, runtime, mode, options)` 
- 监听 `pi.on("agent_end")` 事件
- 检查 `mode.get() === "agent_end"`
- 遍历 `mode.getTouchedFiles()`
- 对每个文件：didOpen → 等 2s → getPublishedDiagnostics + requestAll → 合并 → notify
- 最后 `mode.clearTouchedFiles()`

**Step 4: 运行测试验证通过**

**Step 5: Commit**

```bash
git add packages/lsp/src/hooks/agent-end.ts packages/lsp/test/agent-end-hook.test.ts
git commit -m "feat(lsp): implement agent_end diagnostics mode with tests"
```

---

## Phase 4: /lsp 命令注册

### Task 4: 写 /lsp 命令测试

**Files:**
- Create: `packages/lsp/test/lsp-command.test.ts`
- Modify: `packages/lsp/src/index.ts`

**Step 1: 写测试**

```typescript
describe("/lsp command", () => {
  it("should switch mode via /lsp agent_end", async () => { ... });
  it("should switch mode via /lsp edit_write", async () => { ... });
  it("should switch mode via /lsp disabled", async () => { ... });
  it("should show current mode when called without args", async () => { ... });
  it("should reject invalid mode", async () => { ... });
});
```

**Step 2: 运行测试验证失败**

**Step 3: 在 index.ts 注册 `/lsp` 命令**

修改 `packages/lsp/src/index.ts`:
- 创建共享 `DiagnosticsMode` 实例
- 传递给 `createWriteThroughHooks` 和 `createAgentEndHook`
- 注册 `pi.registerCommand("lsp", ...)` 支持切换模式

**Step 4: 运行测试验证通过**

**Step 5: Commit**

```bash
git commit -m "feat(lsp): add /lsp command for mode switching"
```

---

## Phase 5: LRU 文件缓存 + 空闲清理

### Task 5: 写 LRU 文件缓存测试

**Files:**
- Create: `packages/lsp/test/file-tracker.test.ts`
- Create: `packages/lsp/src/client/file-tracker.ts`

**Step 1: 写测试**

```typescript
describe("FileTracker (LRU cache)", () => {
  it("should track opened files", async () => { ... });
  it("should evict oldest file when exceeding maxOpenFiles", async () => { ... });
  it("should update access time on re-open", async () => { ... });
  it("should close evicted files via didClose notification", async () => { ... });
  it("should return idle files after timeout", async () => { ... });
  it("should be idempotent when clearing empty tracker", async () => { ... });
});
```

**Step 2: 运行测试验证失败**

**Step 3: 实现 file-tracker.ts**

```typescript
// 追踪每个 runtime 打开的文件
// maxOpenFiles = 30（与 pi-hooks 一致）
// LRU 淘汰：超出上限时关闭最久未访问的文件
// getIdleFiles(idleMs: number): 返回超过 idleMs 未访问的文件
```

**Step 4: 运行测试验证通过**

**Step 5: Commit**

```bash
git commit -m "feat(lsp): add LRU file tracker with idle eviction"
```

### Task 6: 集成 FileTracker 到 runtime 和 hooks

**Files:**
- Modify: `packages/lsp/src/hooks/writethrough.ts` — didOpen 前检查 LRU，淘汰旧文件
- Modify: `packages/lsp/src/hooks/agent-end.ts` — 同上
- Add idle cleanup: 在 `agent_end` 后启动 30s 定时器清理 60s 未访问的文件

**测试 → 实现 → 验证 → Commit**

---

## Phase 6: E2E 验证

### Task 7: tmux E2E 验证三种模式

**手动验证步骤：**

1. 启动 pi（tmux）
2. 验证默认 agent_end 模式：write 3 个文件 → 无即时诊断 → agent 结束后一次性显示
3. 切换 edit_write：`/lsp edit_write` → write 文件 → 立即显示诊断
4. 切换 disabled：`/lsp disabled` → write 文件 → 无诊断
5. 验证 ESLint 诊断在 agent_end 模式下仍然正常
6. 验证 TypeScript 诊断正常

---

## Summary

| Phase | 内容 | 测试文件 |
|-------|------|---------|
| 1 | DiagnosticsMode 纯状态 | `test/diagnostics-mode.test.ts` |
| 2 | 改造 writethrough 为 edit_write | `test/edit-write-hook.test.ts` |
| 3 | agent_end hook | `test/agent-end-hook.test.ts` |
| 4 | /lsp 命令 | `test/lsp-command.test.ts` |
| 5 | LRU FileTracker | `test/file-tracker.test.ts` |
| 6 | 集成 FileTracker | 扩展已有测试 |
| 7 | E2E 验证 | tmux 手动 |

每个 Phase 严格遵循：**写测试 → 验证失败 → 实现 → 验证通过 → Commit**
