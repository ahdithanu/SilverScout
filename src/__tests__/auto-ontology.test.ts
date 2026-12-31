import test from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../../server/index';
import { generateSignedJWT } from '../../server/auth';
import { silverScoutAutoOntology } from '../../server/ontology/autoOntologyEngine';
import { autoOntologyMcpServer } from '../../server/mcp/autoOntologyMcpServer';

async function dispatchRoute(
  method: string,
  urlPath: string,
  options: { headers?: Record<string, string>; body?: any; query?: Record<string, string> } = {}
) {
  const methodLower = method.toLowerCase();
  for (const layer of (app as any)._router.stack) {
    if (layer.route) {
      const routePath = layer.route.path;
      const regexPattern = routePath.replace(/:([a-zA-Z0-9_]+)/g, '(?<$1>[^/]+)');
      const match = urlPath.match(new RegExp(`^${regexPattern}$`));
      if (match && layer.route.methods[methodLower]) {
        const req: any = {
          method,
          url: urlPath,
          headers: { ...(options.headers || {}) },
          params: { ...(match.groups || {}) },
          query: { ...(options.query || {}) },
          body: options.body || {}
        };
        let statusCode = 200;
        let responseData: any = null;
        const res: any = {
          statusCode: 200,
          status(code: number) {
            statusCode = code;
            this.statusCode = code;
            return this;
          },
          json(data: any) {
            responseData = data;
            return this;
          },
          send(data: any) {
            responseData = data;
            return this;
          },
          setHeader() {},
          getHeader() {}
        };

        for (const handlerLayer of layer.route.stack) {
          let nextCalled = false;
          let nextErr: any = null;
          await handlerLayer.handle(req, res, (err?: any) => {
            nextCalled = true;
            nextErr = err;
          });
          if (responseData !== null || (!nextCalled && !nextErr)) {
            break;
          }
        }
        return { status: statusCode, data: responseData };
      }
    }
  }
  throw new Error(`Route not found: ${method} ${urlPath}`);
}

test('Silver-Scout NVIDIA Auto-Ontology Engine & MCP Integration', async t => {
  const associateToken = generateSignedJWT({ uid: 'assoc-1', role: 'associate', fundId: 'redwood-cap' });

  await t.test('verifies check_readiness and upstream /api/readiness compatibility', async () => {
    const res = await dispatchRoute('GET', '/api/funds/redwood-cap/ontology/readiness', {
      headers: { authorization: `Bearer ${associateToken}` }
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.ready, true);
    assert.equal(res.data.fundId, 'redwood-cap');
    assert.ok(res.data.certified_terms_count >= 6);
    assert.ok(res.data.tables_discovered.includes('leads'));

    const compatRes = await dispatchRoute('GET', '/api/readiness');
    assert.equal(compatRes.status, 200);
    assert.equal(compatRes.data.ready, true);
  });

  await t.test('searches certified PE glossary terms, columns, and SQL attributes', async () => {
    const termsRes = await dispatchRoute('GET', '/api/funds/redwood-cap/ontology/terms', {
      headers: { authorization: `Bearer ${associateToken}` },
      query: { q: 'exit propensity' }
    });
    assert.equal(termsRes.status, 200);
    assert.ok(termsRes.data.count >= 1);

    const termRes = await dispatchRoute(
      'GET',
      '/api/funds/redwood-cap/ontology/terms/implied_ev_multiple',
      {
        headers: { authorization: `Bearer ${associateToken}` }
      }
    );
    assert.equal(termRes.status, 200);
    assert.equal(termRes.data.found, true);
    assert.equal(termRes.data.term.certified, true);

    const colRes = await dispatchRoute(
      'GET',
      '/api/funds/redwood-cap/ontology/terms/permit_drop_velocity/column-attributes',
      {
        headers: { authorization: `Bearer ${associateToken}` }
      }
    );
    assert.equal(colRes.status, 200);
    assert.ok(colRes.data.columns.length >= 1);

    const sqlAttrRes = await dispatchRoute(
      'GET',
      '/api/funds/redwood-cap/ontology/sql-attributes/attr_implied_ev_multiple',
      {
        headers: { authorization: `Bearer ${associateToken}` }
      }
    );
    assert.equal(sqlAttrRes.status, 200);
    assert.equal(sqlAttrRes.data.found, true);

    const tableRes = await dispatchRoute(
      'GET',
      '/api/funds/redwood-cap/ontology/tables/leads/details',
      {
        headers: { authorization: `Bearer ${associateToken}` }
      }
    );
    assert.equal(tableRes.status, 200);
    assert.equal(tableRes.data.found, true);
    assert.ok(tableRes.data.participating_terms.length >= 4);
  });

  await t.test('enforces read-only SQL guardrails and Zero-Trust fund_id scoping in validateSql', () => {
    const validCheck = silverScoutAutoOntology.validateSql(
      "SELECT id, name, ebitda, exit_propensity_score FROM leads WHERE leads.fund_id = 'redwood-cap' LIMIT 10",
      'redwood-cap'
    );
    assert.equal(validCheck.valid, true);
    assert.equal(validCheck.provenance.tenant_isolation_verified, true);

    const missingTenantCheck = silverScoutAutoOntology.validateSql(
      'SELECT id, name, ebitda FROM leads LIMIT 10',
      'redwood-cap'
    );
    assert.equal(missingTenantCheck.valid, false);
    assert.ok(missingTenantCheck.errors[0].includes('Zero-Trust Multi-Tenancy Violation'));

    const destructiveCheck = silverScoutAutoOntology.validateSql(
      "DROP TABLE leads",
      'redwood-cap'
    );
    assert.equal(destructiveCheck.valid, false);
  });

  await t.test('compiles grounded Text-to-SQL via ask_question and verifies financial multiple sanity', async () => {
    const askRes = await dispatchRoute('POST', '/api/funds/redwood-cap/ontology/ask', {
      headers: { authorization: `Bearer ${associateToken}` },
      body: { question: 'Show top high conviction HVAC targets with highest exit propensity score' }
    });
    assert.equal(askRes.status, 200);
    assert.equal(askRes.data.answerable, true);
    assert.ok(askRes.data.sql.includes("leads.fund_id = 'redwood-cap'"));
    assert.ok(askRes.data.rows.length >= 1);
    assert.equal(askRes.data.rows[0].multiple_sanity_verified, true);

    const compatChatRes = await dispatchRoute('POST', '/api/chat/completions', {
      headers: { authorization: `Bearer ${associateToken}` },
      body: {
        messages: [{ role: 'user', content: 'What is the average EBITDA and valuation multiple across targets?' }]
      }
    });
    assert.equal(compatChatRes.status, 200);
    assert.equal(compatChatRes.data.answerable, true);
    assert.equal(compatChatRes.data.intent, 'portfolio_kpi_summary');
  });

  await t.test('executes MCP JSON-RPC 2.0 tools and blocks cross-tenant escalation', async () => {
    const listRes = await autoOntologyMcpServer.handleRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list'
    });
    assert.equal(listRes.result.tools.length, 11);

    const callRes = await dispatchRoute('POST', '/api/funds/redwood-cap/ontology/mcp/rpc', {
      headers: { authorization: `Bearer ${associateToken}` },
      body: {
        jsonrpc: '2.0',
        id: 'ont-rpc-1',
        method: 'tools/call',
        params: {
          name: 'check_answerable',
          arguments: { question: 'Which plumbing leads have the highest permit drop velocity?' }
        }
      }
    });
    assert.equal(callRes.status, 200);
    const parsed = JSON.parse(callRes.data.result.content[0].text);
    assert.equal(parsed.answerable, true);
    assert.ok(parsed.matched_terms.includes('permit_drop_velocity'));

    // Cross-tenant attempt must be blocked
    const crossTenantRes = await autoOntologyMcpServer.handleRpc(
      {
        jsonrpc: '2.0',
        id: 'ont-rpc-cross',
        method: 'tools/call',
        params: {
          name: 'ask_question',
          arguments: { fundId: 'rival-pe-fund', question: 'Show all leads' }
        }
      },
      'redwood-cap'
    );
    assert.ok(crossTenantRes.error);
    assert.equal(crossTenantRes.error?.code, -32001);
  });

  await t.test('synthesizes live LLM multi-table SQL with validateSql hard safety gate and fallback', async () => {
    try {
      // 1. Valid multi-table JOIN synthesized by LLM (wrapped in markdown fence)
      silverScoutAutoOntology.setSqlSynthesizer(async (_q, fundId, prompt) => {
        assert.ok(prompt.includes(`fund_id = '${fundId}'`));
        assert.ok(prompt.includes('attr_implied_ev_multiple'));
        return {
          provider: 'nvidia_nim',
          model: 'nvidia/nemotron-3.5-lightning-30b-a3b',
          sql:
            '```sql\n' +
            `SELECT l.name, d.current_stage, ROUND(l.valuation_estimate / NULLIF(l.ebitda, 0), 2) AS ev_mult ` +
            `FROM leads l LEFT JOIN deals d ON d.lead_id = l.id AND d.fund_id = '${fundId}' ` +
            `WHERE l.fund_id = '${fundId}' ORDER BY l.exit_propensity_score DESC LIMIT 25;\n` +
            '```'
        };
      });

      const llmOk = await silverScoutAutoOntology.askQuestion(
        'Join leads with active deal FSM stages and compute implied EV multiple',
        'redwood-cap'
      );
      assert.equal(llmOk.answerable, true);
      assert.equal(llmOk.provenance.synthesis_source, 'llm_nvidia_nim');
      assert.equal(llmOk.provenance.synthesis_model, 'nvidia/nemotron-3.5-lightning-30b-a3b');
      assert.ok(llmOk.sql.includes('LEFT JOIN deals'));
      assert.equal(llmOk.provenance.tenant_isolation_verified, true);

      // 2. Unsafe LLM SQL (missing fund_id tenant filter) must be rejected & fall back to deterministic compiler
      silverScoutAutoOntology.setSqlSynthesizer(async () => ({
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        sql: 'SELECT id, name, ebitda FROM leads LIMIT 25'
      }));

      const llmBlocked = await silverScoutAutoOntology.askQuestion(
        'Show top HVAC leads by exit propensity score',
        'redwood-cap'
      );
      assert.equal(llmBlocked.answerable, true);
      assert.equal(llmBlocked.provenance.synthesis_source, 'deterministic_compiler');
      assert.ok(llmBlocked.provenance.fallback_reason.includes('Zero-Trust Multi-Tenancy Violation'));
      assert.ok(llmBlocked.sql.includes("leads.fund_id = 'redwood-cap'"));
    } finally {
      silverScoutAutoOntology.setSqlSynthesizer(null);
    }
  });
});
