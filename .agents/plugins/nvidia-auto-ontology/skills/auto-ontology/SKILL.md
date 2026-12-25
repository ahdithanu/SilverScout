---
name: auto-ontology
description: >-
  Grounds Silver-Scout Private Equity / Search Fund acquisition queries, business glossary definitions
  (Exit Propensity Score, Permit Drop Velocity, EBITDA, Implied EV Multiple, Deal FSM Stage),
  schema exploration, and Text-to-SQL generation using the embedded NVIDIA Auto-Ontology semantic layer
  and MCP server (https://github.com/NVIDIA/auto-ontology).
---

# NVIDIA Auto-Ontology Skill (`Silver-Scout`)

This skill guides you through using the embedded **NVIDIA Auto-Ontology** (`https://github.com/NVIDIA/auto-ontology`) semantic reasoning layer and MCP toolset in **Silver-Scout**.

## 1. Grounded Query Sequence (MCP Tools)

When answering analytical or sourcing questions about off-market acquisition leads, EBITDA multiples, permit drop velocity, or deal pipeline stages, execute the official 4-step NVIDIA Auto-Ontology tool sequence:

1. **Pre-Flight Readiness (`check_readiness`)**:
   Confirm that the Silver-Scout semantic layer, tenant storage (`fundId`), and SHA-256 audit ledger chain are ready.
2. **Glossary & Schema Grounding (`search_terms`, `get_term`, `get_term_sql_attributes`, `describe_table`)**:
   Look up certified PE definitions (`exit_propensity_score`, `permit_drop_velocity`, `ebitda`, `implied_ev_multiple`, `high_conviction_target`, `deal_fsm_stage`) and tables (`leads`, `deals`, `audit_ledger`, `rag_chunks`, `leads_clean`).
3. **Coverage Verification (`check_answerable`)**:
   Run `check_answerable` to verify ontology coverage and retrieve matched terms and SQL attributes before generating SQL.
4. **Grounded Execution & Guardrails (`ask_question` / `validate_sql`)**:
   Run `ask_question` (or validate custom SQL via `validate_sql`) which enforces Zero-Trust multi-tenant scoping (`leads.fund_id = :fundId`), read-only `SELECT` execution, and deterministic EV/EBITDA multiple verification via `verifyFinancialMultipleSanity`.

## 2. REST & MCP Endpoints (`server/index.ts`)

- **Tenant-Scoped Auto-Ontology Routes**:
  - `GET /api/funds/:fundId/ontology/readiness`
  - `GET /api/funds/:fundId/ontology/terms?q=<query>`
  - `GET /api/funds/:fundId/ontology/terms/:termId`
  - `GET /api/funds/:fundId/ontology/terms/:termId/column-attributes`
  - `GET /api/funds/:fundId/ontology/terms/:termId/sql-attributes`
  - `GET /api/funds/:fundId/ontology/sql-attributes/:attrId`
  - `GET /api/funds/:fundId/ontology/tables/:tableId/details`
  - `POST /api/funds/:fundId/ontology/question-entity-coverage`
  - `POST /api/funds/:fundId/ontology/validate-sql`
  - `POST /api/funds/:fundId/ontology/ask`
  - `POST /api/funds/:fundId/ontology/feedback`
  - `GET /api/funds/:fundId/ontology/mcp/tools`
  - `POST /api/funds/:fundId/ontology/mcp/rpc`
- **Upstream `NVIDIA/auto-ontology` OpenAPI Compatibility Routes**:
  - `GET /api/readiness`, `GET /api/terms`, `GET /api/terms/:termId`, `GET /api/terms/:termId/column-attributes`, `GET /api/terms/:termId/sql-attributes`, `GET /api/sql-attributes/:attrId`, `GET /api/exploration/tables/:tableId/details`, `POST /api/question-entity-coverage`, `POST /api/chat/completions`

## 3. Verification Commands

- **Run the MCP Server Self-Test**:
  ```bash
  npx tsx server/mcp/autoOntologyMcpServer.ts --self-test
  ```
- **Run the Auto-Ontology E2E Test Suite**:
  ```bash
  npx tsx --test src/__tests__/auto-ontology.test.ts
  ```
