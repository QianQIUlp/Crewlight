const repository = "https://github.com/QianQIUlp/Crewlight";
const file = (path: string) => `${repository}/blob/main/${path}`;

export const links = {
  repository,
  author: "https://github.com/QianQIUlp",
  issues: `${repository}/issues`,
  ci: `${repository}/actions/workflows/ci.yml`,
  release: `${repository}/releases/tag/v0.5.0`,
  license: file("LICENSE"),
  architecture: file("docs/architecture.md"),
  integrations: file("docs/integration-boundaries.md"),
  concurrencyDecision: file("docs/decisions/0001-concurrent-session-state.md"),
  concurrencyTest: file("packages/core/test/concurrent-sessions.test.ts"),
  recoveryDecision: file("docs/decisions/0002-crash-recovery.md"),
  recoveryTest: file("packages/cli/test/daemon-crash.test.ts"),
  payloadFilter: file("packages/adapters/claude-code/src/map-claude-event.ts"),
  setupClaude: file("docs/setup-claude-code.md"),
  setupCodex: file("docs/setup-codex-hooks.md"),
  typeface: "https://b612-font.com/",
} as const;
