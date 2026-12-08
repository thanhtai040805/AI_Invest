# AIInvest Master Engineering Rules & Global Workflow (Gemini Specification)

This file enforces the exact same rules defined in [AGENTS.md](file:///d:/AIInvest/AGENTS.md).

## Core Principles Recap:
1. **Graphify-First Discovery + Ponytail Simplicity (Always Active)**: See [02-graphify-and-ponytail-workflow.md](file:///d:/AIInvest/.agents/rules/02-graphify-and-ponytail-workflow.md) and [graphify.md](file:///d:/AIInvest/.agents/rules/graphify.md). Query `graphify-out/` (`graphify query`, `graphify explain`, `graphify path`) before broad file sweeps, then follow the 4-step Ponytail preference: YAGNI -> Reuse existing codebase -> Standard library / native platform -> Minimal clear change (never force contrived one-liners; optional intensity tuning via `/ponytail`).
2. **Anti-Hallucination & Anti-Heuristic**: Always verify symbols, method signatures, database columns, and imports in actual files before writing code.
3. **Architecture & Folder Boundaries**: Follow [01-clean-architecture-folder-structure.md](file:///d:/AIInvest/.agents/rules/01-clean-architecture-folder-structure.md) as the canonical boundary guide (`domain/`, `application/`, `infrastructure/`, `presentation/`, and Next.js App Router conventions).
4. **Codebase Harness & Relationship Tracing**: Always trace upstream callers and downstream callees before refactoring. Fix root causes, not symptoms.
5. **Zero Waste**: No `.bak`, `.tmp`, or temporary scripts in code folders. No commented-out legacy code.
6. **Project Memory**: Refer to [PROJECT_MEMORY.md](file:///d:/AIInvest/docs/architecture/PROJECT_MEMORY.md) for architectural topology and data flows.
7. **Impacted Documentation & Diagram Synchronization**: Follow [04-doc-and-diagram-synchronization.md](file:///d:/AIInvest/.agents/rules/04-doc-and-diagram-synchronization.md) — update architecture docs in `docs/architecture/` and diagrams in `docs/diagrams/` when the change actually impacts architecture, data flows, or boundaries (do not edit docs/diagrams for unrelated implementation changes).
