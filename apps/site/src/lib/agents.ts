import type { Crew, Member } from "./crew";

export interface Job {
  tool: string;
  detail: string;
  result: string;
}

export interface Agent extends Member {
  jobs: readonly Job[];
  /** A command that needs the user's permission. */
  question: { command: string; result: string };
}

/** Sample work for the terminals on the page. */
export const AGENTS: readonly Agent[] = [
  {
    id: "web-client",
    agent: "Codex",
    jobs: [
      { tool: "Bash", detail: "rg useSession src", result: "14 matches" },
      {
        tool: "apply_patch",
        detail: "src/hooks/session.ts",
        result: "+9 -3",
      },
      { tool: "Bash", detail: "pnpm lint", result: "no problems" },
      { tool: "Bash", detail: "pnpm test hooks", result: "31 passed" },
      { tool: "Bash", detail: "rg logout src", result: "6 matches" },
      { tool: "apply_patch", detail: "src/auth/logout.ts", result: "+17 -2" },
      { tool: "Bash", detail: "pnpm typecheck", result: "no problems" },
      { tool: "Bash", detail: "git diff --stat", result: "3 files changed" },
    ],
    question: { command: "git push origin main", result: "main -> main" },
  },
  {
    id: "billing-worker",
    agent: "Claude Code",
    jobs: [
      { tool: "Read", detail: "internal/invoice.go", result: "318 lines" },
      { tool: "Grep", detail: "RoundCents", result: "7 matches in 4 files" },
      { tool: "Edit", detail: "internal/invoice.go", result: "+12 -5" },
      { tool: "Bash", detail: "go test ./...", result: "ok, 6 packages" },
      { tool: "Read", detail: "internal/tax.go", result: "141 lines" },
      { tool: "Edit", detail: "internal/tax.go", result: "+8 -8" },
      { tool: "Bash", detail: "go vet ./...", result: "no problems" },
      { tool: "Grep", detail: "TODO internal", result: "2 matches" },
    ],
    question: { command: "terraform apply", result: "3 changed" },
  },
  {
    id: "docs-site",
    agent: "Claude Code",
    jobs: [
      { tool: "Write", detail: "docs/install.md", result: "84 lines" },
      { tool: "Grep", detail: "v1/tokens", result: "3 matches in 2 files" },
      { tool: "Edit", detail: "docs/api.md", result: "+6 -6" },
      { tool: "Bash", detail: "pnpm build", result: "34 pages" },
      { tool: "Read", detail: "docs/limits.md", result: "57 lines" },
      { tool: "Edit", detail: "docs/limits.md", result: "+19 -4" },
      { tool: "Bash", detail: "pnpm check:links", result: "212 links ok" },
      { tool: "Write", detail: "docs/errors.md", result: "66 lines" },
    ],
    question: { command: "pnpm run deploy", result: "deployed" },
  },
  {
    id: "checkout-api",
    agent: "Claude Code",
    jobs: [
      { tool: "Read", detail: "src/cart/totals.ts", result: "212 lines" },
      { tool: "Edit", detail: "src/cart/totals.ts", result: "+4 -2" },
      { tool: "Bash", detail: "pnpm test cart", result: "48 passed" },
      { tool: "Read", detail: "db/schema.sql", result: "96 lines" },
      { tool: "Grep", detail: "discount src/cart", result: "9 matches" },
      { tool: "Edit", detail: "src/cart/discount.ts", result: "+15 -6" },
      { tool: "Bash", detail: "pnpm lint", result: "no problems" },
      { tool: "Write", detail: "db/014_discount.sql", result: "22 lines" },
    ],
    question: { command: "pnpm db:migrate", result: "2 migrations applied" },
  },
  {
    id: "search-index",
    agent: "Codex",
    jobs: [
      { tool: "Bash", detail: "cargo check", result: "finished in 4.1 s" },
      { tool: "apply_patch", detail: "src/tokenizer.rs", result: "+21 -8" },
      { tool: "Bash", detail: "cargo test", result: "117 passed" },
      { tool: "Bash", detail: "rg unwrap src", result: "2 matches" },
      { tool: "apply_patch", detail: "src/index.rs", result: "+34 -12" },
      { tool: "Bash", detail: "cargo clippy", result: "no warnings" },
      { tool: "Bash", detail: "cargo bench", result: "1.8x faster" },
      { tool: "Bash", detail: "cargo fmt", result: "done" },
    ],
    question: {
      command: "docker compose down -v",
      result: "3 volumes removed",
    },
  },
];

/** Who has to be found first among the terminals, and waits for how long. */
export const FIRST_SEARCH = "billing-worker";
export const FIRST_WAIT_MS = 252_000;

/** Reports what one agent does, the way its hooks would. */
export class AgentHooks {
  readonly agent: Member;
  readonly #crew: Crew;
  #open: { tool_name: string; tool_use_id: string } | undefined;
  #count = 0;

  constructor(crew: Crew, id: string) {
    this.#crew = crew;
    this.agent = crew.members.find((member) => member.id === id)!;
  }

  startTurn(at?: number): void {
    this.#report({ hook_event_name: "UserPromptSubmit" }, at);
  }

  startTool(tool: string, at?: number): void {
    this.#count += 1;
    this.#open = {
      tool_name: tool,
      tool_use_id: `${this.agent.id}-${this.#count}`,
    };
    this.#report({ hook_event_name: "PreToolUse", ...this.#open }, at);
  }

  finishTool(at?: number): void {
    if (this.#open) {
      this.#report({ hook_event_name: "PostToolUse", ...this.#open }, at);
      this.#open = undefined;
    }
  }

  /** A Bash call that stops at a permission prompt. */
  ask(at?: number): void {
    this.startTool("Bash", at);
    this.#report(
      { hook_event_name: "PermissionRequest", tool_name: "Bash" },
      at,
    );
  }

  /** A denied call is never reported. Only Claude Code reports the batch. */
  deny(): void {
    this.#open = undefined;
    if (this.agent.agent === "Claude Code") {
      this.#report({ hook_event_name: "PostToolBatch" });
    }
  }

  finishTurn(at?: number): void {
    this.finishTool(at);
    this.#report({ hook_event_name: "Stop" }, at);
  }

  /** Only Claude Code has a hook for this. */
  fail(at?: number): void {
    this.#open = undefined;
    this.#report({ hook_event_name: "StopFailure", error: "server_error" }, at);
  }

  #report(hook: Parameters<Crew["report"]>[1], at?: number): void {
    this.#crew.report(this.agent.id, hook, at);
  }
}
