---
name: auto-ontology
description: >-
  Grounds Silver-Scout Private Equity / Search Fund acquisition queries, business glossary definitions
  (Exit Propensity Score, Permit Drop Velocity, EBITDA, Implied EV Multiple, Deal FSM Stage),
  schema exploration, and Text-to-SQL generation using the embedded NVIDIA Auto-Ontology semantic layer
  and MCP server (https://github.com/NVIDIA/auto-ontology).
---

# NVIDIA Auto-Ontology Skill (`Silver-Scout`)

See [`.agents/plugins/nvidia-auto-ontology/skills/auto-ontology/SKILL.md`](../../plugins/nvidia-auto-ontology/skills/auto-ontology/SKILL.md) for the complete runbook:
1. `check_readiness` -> `search_terms` / `get_term` / `describe_table` -> `check_answerable` -> `ask_question` / `validate_sql`.
2. Enforce Zero-Trust Multi-Tenant `fund_id` scoping on all SQL and MCP calls.
3. Verify with `npx tsx server/mcp/autoOntologyMcpServer.ts --self-test` and `npx tsx --test src/__tests__/auto-ontology.test.ts`.
