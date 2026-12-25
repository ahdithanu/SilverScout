import readline from 'readline';
import { McpToolDefinition, JsonRpcRequest, JsonRpcResponse } from './fastMcpServer';
import { silverScoutAutoOntology } from '../ontology/autoOntologyEngine';

export class AutoOntologyMcpServer {
  private serverInfo = {
    name: 'nvidia-auto-ontology-silverscout-mcp',
    version: '1.1.0',
    protocolVersion: '2025-06-18'
  };

  public getTools(): McpToolDefinition[] {
    return [
      {
        name: 'check_readiness',
        description:
          'Verifies whether the NVIDIA Auto-Ontology semantic layer, tenant database, and audit chain are compiled and ready.',
        inputSchema: {
          type: 'object',
          properties: {
            fundId: { type: 'string', description: 'Optional tenant Fund ID (defaults to authorized tenant)' }
          },
          required: []
        }
      },
      {
        name: 'search_terms',
        description:
          'Search the Silver-Scout PE business glossary (e.g., exit_propensity_score, permit_drop_velocity, ebitda, implied_ev_multiple, high_conviction_target).',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Keyword to search across certified terms and synonyms' },
            category: { type: 'string', description: 'Optional category filter' }
          },
          required: []
        }
      },
      {
        name: 'get_term',
        description: 'Fetch one certified glossary term: its description, business rules, synonyms, and columns.',
        inputSchema: {
          type: 'object',
          properties: {
            term_id: { type: 'string', description: 'Glossary term identifier or synonym' }
          },
          required: ['term_id']
        }
      },
      {
        name: 'get_term_columns',
        description: 'List the physical database table columns mapped to a certified glossary term.',
        inputSchema: {
          type: 'object',
          properties: {
            term_id: { type: 'string', description: 'Glossary term identifier' }
          },
          required: ['term_id']
        }
      },
      {
        name: 'get_term_sql_attributes',
        description:
          'List the certified SQL expressions, formulas, and predicates defined under a glossary term.',
        inputSchema: {
          type: 'object',
          properties: {
            term_id: { type: 'string', description: 'Glossary term identifier' }
          },
          required: ['term_id']
        }
      },
      {
        name: 'get_sql_attribute',
        description: 'Fetch one certified SQL attribute: its SQL expression, aggregation type, and parent term.',
        inputSchema: {
          type: 'object',
          properties: {
            attribute_id: { type: 'string', description: 'SQL attribute identifier (e.g., attr_implied_ev_multiple)' }
          },
          required: ['attribute_id']
        }
      },
      {
        name: 'describe_table',
        description:
          'Describe what one table means in the Silver-Scout ontology (`leads`, `deals`, `audit_ledger`, `rag_chunks`, `leads_clean`).',
        inputSchema: {
          type: 'object',
          properties: {
            table_name: { type: 'string', description: 'Table name to inspect' }
          },
          required: ['table_name']
        }
      },
      {
        name: 'check_answerable',
        description:
          'Pre-flight coverage check: grades how well the Silver-Scout ontology covers a natural language question before running ask_question.',
        inputSchema: {
          type: 'object',
          properties: {
            question: { type: 'string', description: 'Natural language question to check' }
          },
          required: ['question']
        }
      },
      {
        name: 'ask_question',
        description:
          'Grounded NVIDIA Auto-Ontology Text-to-SQL agent: compiles certified tenant-scoped SQL, validates read-only & financial multiple guardrails, and returns rows + provenance.',
        inputSchema: {
          type: 'object',
          properties: {
            question: { type: 'string', description: 'Natural language question about acquisition leads, EBITDA, multiples, or permit drops' },
            fundId: { type: 'string', description: 'Optional tenant Fund ID' }
          },
          required: ['question']
        }
      },
      {
        name: 'validate_sql',
        description:
          'Validates a SQL query against read-only guardrails, Zero-Trust multi-tenant `fund_id` scoping, and certified ontology terms.',
        inputSchema: {
          type: 'object',
          properties: {
            sql: { type: 'string', description: 'SQL SELECT query to validate' },
            fundId: { type: 'string', description: 'Optional tenant Fund ID to enforce in WHERE clause' }
          },
          required: ['sql']
        }
      },
      {
        name: 'record_feedback',
        description:
          'Folds certified partner/analyst corrections, business rules, or new synonyms back into the ontology and logs to the SHA-256 audit ledger.',
        inputSchema: {
          type: 'object',
          properties: {
            term_id: { type: 'string', description: 'Target glossary term ID' },
            correction_or_note: { type: 'string', description: 'Certified business rule or correction' },
            new_synonym: { type: 'string', description: 'Optional new synonym to add' },
            fundId: { type: 'string', description: 'Optional tenant Fund ID' }
          },
          required: ['term_id', 'correction_or_note']
        }
      }
    ];
  }

  public async handleRpc(
    request: JsonRpcRequest,
    authorizedFundId: string = 'redwood-cap',
    actorId: string = 'mcp_ontology_agent'
  ): Promise<JsonRpcResponse> {
    if (request.jsonrpc !== '2.0') {
      return {
        jsonrpc: '2.0',
        id: request.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC version; expected 2.0' }
      };
    }

    if (request.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id: request.id,
        result: {
          protocolVersion: this.serverInfo.protocolVersion,
          serverInfo: this.serverInfo,
          capabilities: { tools: { listChanged: false } }
        }
      };
    }

    if (request.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id: request.id,
        result: { tools: this.getTools() }
      };
    }

    if (request.method === 'tools/call') {
      const toolName = request.params?.name;
      const args = request.params?.arguments || {};

      // Enforce Zero-Trust Tenant Boundary
      if (args.fundId && args.fundId !== authorizedFundId) {
        return {
          jsonrpc: '2.0',
          id: request.id,
          error: {
            code: -32001,
            message: `Cross-tenant Auto-Ontology MCP call blocked: token scoped to ${authorizedFundId}, requested ${args.fundId}`
          }
        };
      }

      const targetFundId = authorizedFundId;

      try {
        let payload: any;
        switch (toolName) {
          case 'check_readiness':
            payload = await silverScoutAutoOntology.checkReadiness(targetFundId);
            break;
          case 'search_terms':
            payload = {
              terms: silverScoutAutoOntology.searchTerms(args.query || '', args.category)
            };
            break;
          case 'get_term':
            payload = silverScoutAutoOntology.getTerm(String(args.term_id || ''));
            break;
          case 'get_term_columns':
            payload = silverScoutAutoOntology.getTermColumns(String(args.term_id || ''));
            break;
          case 'get_term_sql_attributes':
            payload = silverScoutAutoOntology.getTermSqlAttributes(String(args.term_id || ''));
            break;
          case 'get_sql_attribute':
            payload = silverScoutAutoOntology.getSqlAttribute(String(args.attribute_id || ''));
            break;
          case 'describe_table':
            payload = silverScoutAutoOntology.describeTable(String(args.table_name || args.table_id || ''));
            break;
          case 'check_answerable':
            payload = silverScoutAutoOntology.checkAnswerable(String(args.question || ''));
            break;
          case 'ask_question':
            payload = await silverScoutAutoOntology.askQuestion(String(args.question || ''), targetFundId);
            break;
          case 'validate_sql':
            payload = silverScoutAutoOntology.validateSql(String(args.sql || ''), targetFundId);
            break;
          case 'record_feedback':
            payload = silverScoutAutoOntology.recordFeedback(
              targetFundId,
              actorId,
              String(args.term_id || ''),
              String(args.correction_or_note || ''),
              args.new_synonym ? String(args.new_synonym) : undefined
            );
            break;
          default:
            return {
              jsonrpc: '2.0',
              id: request.id,
              error: { code: -32601, message: `Unknown Auto-Ontology MCP tool: ${toolName}` }
            };
        }

        return {
          jsonrpc: '2.0',
          id: request.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(payload) }],
            isError: false
          }
        };
      } catch (err: any) {
        return {
          jsonrpc: '2.0',
          id: request.id,
          error: { code: -32603, message: err.message || 'Auto-Ontology MCP tool execution error' }
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id: request.id ?? null,
      error: { code: -32601, message: `Method not found: ${request.method}` }
    };
  }
}

export const autoOntologyMcpServer = new AutoOntologyMcpServer();

// CLI / Stdio Execution Mode when invoked directly
const isDirectExecution =
  process.argv[1] &&
  (process.argv[1].endsWith('autoOntologyMcpServer.ts') ||
    process.argv[1].endsWith('autoOntologyMcpServer.js'));

if (isDirectExecution) {
  const defaultFund = process.env.SILVER_SCOUT_FUND_ID || 'redwood-cap';
  if (process.argv.includes('--list-tools')) {
    console.log(JSON.stringify(autoOntologyMcpServer.getTools(), null, 2));
  } else if (process.argv.includes('--self-test')) {
    (async () => {
      const initRes = await autoOntologyMcpServer.handleRpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize'
      });
      const toolsRes = await autoOntologyMcpServer.handleRpc({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list'
      });
      const readyRes = await autoOntologyMcpServer.handleRpc(
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'check_readiness', arguments: {} }
        },
        defaultFund
      );
      const askRes = await autoOntologyMcpServer.handleRpc(
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'ask_question',
            arguments: { question: 'Show top high conviction HVAC targets with highest exit propensity score' }
          }
        },
        defaultFund
      );
      console.log(
        JSON.stringify(
          {
            serverInfo: initRes.result.serverInfo,
            toolsRegistered: toolsRes.result.tools.length,
            readiness: JSON.parse(readyRes.result.content[0].text),
            sampleAskQuestion: JSON.parse(askRes.result.content[0].text)
          },
          null,
          2
        )
      );
    })();
  } else {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: false
    });
    rl.on('line', async line => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const req = JSON.parse(trimmed);
        if (req.id === undefined || req.id === null) return;
        const resp = await autoOntologyMcpServer.handleRpc(req, defaultFund);
        process.stdout.write(JSON.stringify(resp) + '\n');
      } catch {
        // Ignore malformed non-JSON lines
      }
    });
  }
}
