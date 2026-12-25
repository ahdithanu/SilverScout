import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { PersistentStorage } from '../persistentStorage';
import { Lead, DealDocument } from '../../src/types';

export interface SqlQueryResult<T = any> {
  rows: T[];
  rowCount?: number;
}

export interface SqlExecutor {
  query<T = any>(sql: string, params?: any[]): Promise<SqlQueryResult<T>>;
  end?: () => Promise<void>;
}

export interface DatabaseStatus {
  connected: boolean;
  engine: 'postgresql' | 'spanner' | 'persistent_storage';
  databaseUrlConfigured: boolean;
  sqlExecutorActive: boolean;
  migrationsApplied: string[];
}

function computeLeadFingerprint(fundId: string, lead: Partial<Lead>): string {
  const key = `${fundId.toLowerCase()}|${(lead.name || '').trim().toLowerCase()}|${(lead.location || '').trim().toLowerCase()}`;
  return crypto.createHash('sha256').update(key).digest('hex');
}

function mapRowToLead(row: any): Lead {
  const payload = typeof row.lead_payload === 'string' ? JSON.parse(row.lead_payload) : row.lead_payload || {};
  return {
    ...payload,
    id: row.id ?? payload.id,
    fundId: row.fund_id ?? payload.fundId ?? 'redwood-cap',
    name: row.name ?? payload.name,
    industry: row.industry ?? payload.industry ?? 'Commercial Services',
    location: row.location ?? payload.location ?? '',
    address: row.address ?? payload.address,
    phone: row.phone ?? payload.phone,
    email: row.email ?? payload.email,
    website: row.website ?? payload.website,
    agentName: row.agent_name ?? payload.agentName ?? '',
    status: row.status ?? payload.status ?? 'new',
    exitPropensityScore: row.exit_propensity_score !== undefined && row.exit_propensity_score !== null
      ? Number(row.exit_propensity_score)
      : payload.exitPropensityScore,
    valuationEstimate: row.valuation_estimate !== undefined && row.valuation_estimate !== null
      ? Number(row.valuation_estimate)
      : payload.valuationEstimate,
    revenue: row.revenue !== undefined && row.revenue !== null ? Number(row.revenue) : payload.revenue,
    ebitda: row.ebitda !== undefined && row.ebitda !== null ? Number(row.ebitda) : payload.ebitda,
    profitMargin: row.profit_margin !== undefined && row.profit_margin !== null ? Number(row.profit_margin) : payload.profitMargin,
    permitVolume2023_2025: row.permit_volume_historical ?? payload.permitVolume2023_2025 ?? 0,
    permitVolume2026: row.permit_volume_current ?? payload.permitVolume2026 ?? 0,
    permitDrop: row.permit_drop ?? payload.permitDrop ?? 0,
    aiThesis: row.ai_thesis ?? payload.aiThesis ?? '',
    dealSourceChannel: row.deal_source_channel ?? payload.dealSourceChannel ?? 'OFF_MARKET_SCOUT',
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : payload.createdAt || new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : payload.updatedAt || new Date().toISOString()
  };
}

export class DatabaseManager {
  private static instance: DatabaseManager;
  private databaseUrl: string | null = null;
  private migrationsApplied: string[] = [];
  private isConnected: boolean = false;
  private engineType: 'postgresql' | 'spanner' | 'persistent_storage' = 'persistent_storage';
  private sqlExecutor: SqlExecutor | null = null;
  private pgInitAttempted: boolean = false;

  private constructor() {
    this.databaseUrl = process.env.DATABASE_URL || null;
    if (this.databaseUrl) {
      this.engineType = this.databaseUrl.includes('spanner') ? 'spanner' : 'postgresql';
      this.isConnected = true;
    } else {
      this.engineType = 'persistent_storage';
      this.isConnected = false;
    }
  }

  public static getInstance(): DatabaseManager {
    if (!DatabaseManager.instance) {
      DatabaseManager.instance = new DatabaseManager();
    }
    return DatabaseManager.instance;
  }

  /**
   * Injects a custom SQL executor (e.g. pg.Pool or deterministic test executor).
   */
  public setSqlExecutor(executor: SqlExecutor | null, engine: 'postgresql' | 'spanner' | 'persistent_storage' = 'postgresql'): void {
    this.sqlExecutor = executor;
    if (executor) {
      this.engineType = engine;
      this.isConnected = true;
    } else if (!this.databaseUrl) {
      this.engineType = 'persistent_storage';
      this.isConnected = false;
    }
  }

  /**
   * Lazily initializes a real PostgreSQL connection pool via `pg` when DATABASE_URL is configured.
   * Gracefully falls back to PersistentStorage if `pg` is not installed or DB is unreachable.
   */
  private async getSqlExecutor(): Promise<SqlExecutor | null> {
    if (this.sqlExecutor) return this.sqlExecutor;
    if (!this.databaseUrl || this.pgInitAttempted) return null;

    this.pgInitAttempted = true;
    try {
      // Dynamic import keeps zero-dependency tests & builds working even if `pg` isn't installed locally
      const pgModuleName = 'pg';
      const pg: any = await import(/* @vite-ignore */ pgModuleName);
      const Pool = pg.Pool || pg.default?.Pool;
      if (Pool) {
        const pool = new Pool({
          connectionString: this.databaseUrl,
          ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false },
          max: Number(process.env.PG_POOL_MAX) || 10,
          idleTimeoutMillis: 30000
        });
        await pool.query('SELECT 1');
        this.sqlExecutor = pool;
        this.isConnected = true;
        return this.sqlExecutor;
      }
    } catch (err: any) {
      console.warn('[DatabaseManager] PostgreSQL pool unavailable, using PersistentStorage fallback:', err?.message || err);
    }
    return null;
  }

  /**
   * Runs SQL migrations from server/db/migrations against PostgreSQL (if connected) or records applied files.
   */
  public async runMigrations(): Promise<{ success: boolean; applied: string[]; executedOnSql: boolean }> {
    const migrationsDir = path.resolve(process.cwd(), 'server/db/migrations');
    const applied: string[] = [];
    let executedOnSql = false;
    const executor = await this.getSqlExecutor();

    if (fs.existsSync(migrationsDir)) {
      const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();
      for (const file of files) {
        if (executor) {
          const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
          await executor.query(sql);
          executedOnSql = true;
        }
        applied.push(file);
      }
    } else {
      applied.push('001_initial_schema.sql');
    }

    this.migrationsApplied = applied;
    return { success: true, applied, executedOnSql };
  }

  public getStatus(): DatabaseStatus & { initialized: boolean; mode: string } {
    return {
      initialized: true,
      mode: this.engineType,
      connected: this.isConnected,
      engine: this.engineType,
      databaseUrlConfigured: !!this.databaseUrl,
      sqlExecutorActive: !!this.sqlExecutor,
      migrationsApplied: this.migrationsApplied.length > 0 ? this.migrationsApplied : ['001_initial_schema.sql']
    };
  }

  /**
   * Ensures initial seed leads exist if collection is empty
   */
  public ensureSeeded(initialLeads: Lead[]): void {
    const allLeads = PersistentStorage.loadCollection<Lead>('leads', []);
    if (allLeads.length === 0 && initialLeads.length > 0) {
      PersistentStorage.saveCollection('leads', initialLeads);
    }
  }

  /**
   * Multi-Tenant Scoped Lead Query (Parameterized SQL when Postgres active, PersistentStorage fallback otherwise)
   */
  public async getLeads(fundId: string): Promise<Lead[]> {
    const executor = await this.getSqlExecutor();
    if (executor) {
      const result = await executor.query(
        `SELECT id, fund_id, name, industry, location, address, phone, email, website,
                agent_name, status, exit_propensity_score, valuation_estimate, revenue,
                ebitda, profit_margin, permit_volume_historical, permit_volume_current,
                permit_drop, ai_thesis, deal_source_channel, lead_payload, created_at, updated_at
         FROM leads
         WHERE fund_id = $1
         ORDER BY updated_at DESC`,
        [fundId]
      );
      return result.rows.map(mapRowToLead);
    }

    const allLeads = PersistentStorage.loadCollection<Lead>('leads', []);
    return allLeads.filter(l => (l.fundId || 'redwood-cap') === fundId);
  }

  public async getLeadsByFund(fundId: string): Promise<Lead[]> {
    return this.getLeads(fundId);
  }

  /**
   * Multi-Tenant Scoped Lead Lookup by ID
   */
  public async getLeadById(fundId: string, leadId: string, isGlobalAdmin: boolean = false): Promise<Lead | null> {
    const executor = await this.getSqlExecutor();
    if (executor) {
      const result = await executor.query(
        `SELECT * FROM leads WHERE id = $1 LIMIT 1`,
        [leadId]
      );
      if (result.rows.length === 0) return null;
      const lead = mapRowToLead(result.rows[0]);
      if (!isGlobalAdmin && (lead.fundId || 'redwood-cap') !== fundId) {
        throw new Error(`TENANT_ACCESS_DENIED: Lead '${leadId}' belongs to another fund`);
      }
      return lead;
    }

    const allLeads = PersistentStorage.loadCollection<Lead>('leads', []);
    const found = allLeads.find(l => l.id === leadId);
    if (!found) return null;
    const ownerFund = found.fundId || 'redwood-cap';
    if (!isGlobalAdmin && ownerFund !== fundId) {
      throw new Error(`TENANT_ACCESS_DENIED: Lead '${leadId}' belongs to another fund`);
    }
    return found;
  }

  /**
   * Multi-Tenant Scoped Lead Upsert with Deduplication Fingerprint
   */
  public async upsertLead(fundId: string, lead: Lead): Promise<Lead> {
    const now = new Date().toISOString();
    const leadWithFund: Lead = {
      ...lead,
      id: lead.id || `lead-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      fundId,
      createdAt: lead.createdAt || now,
      updatedAt: now
    };

    const executor = await this.getSqlExecutor();
    if (executor) {
      const fingerprint = computeLeadFingerprint(fundId, leadWithFund);
      await executor.query(
        `INSERT INTO leads (
           id, fund_id, name, industry, location, address, phone, email, website,
           agent_name, status, exit_propensity_score, valuation_estimate, revenue,
           ebitda, profit_margin, permit_volume_historical, permit_volume_current,
           permit_drop, ai_thesis, deal_source_channel, data_fingerprint, lead_payload,
           created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9,
           $10, $11, $12, $13, $14,
           $15, $16, $17, $18,
           $19, $20, $21, $22, $23::jsonb,
           $24, $25
         )
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           industry = EXCLUDED.industry,
           location = EXCLUDED.location,
           address = EXCLUDED.address,
           phone = EXCLUDED.phone,
           email = EXCLUDED.email,
           website = EXCLUDED.website,
           agent_name = EXCLUDED.agent_name,
           status = EXCLUDED.status,
           exit_propensity_score = EXCLUDED.exit_propensity_score,
           valuation_estimate = EXCLUDED.valuation_estimate,
           revenue = EXCLUDED.revenue,
           ebitda = EXCLUDED.ebitda,
           profit_margin = EXCLUDED.profit_margin,
           permit_drop = EXCLUDED.permit_drop,
           ai_thesis = EXCLUDED.ai_thesis,
           lead_payload = EXCLUDED.lead_payload,
           updated_at = EXCLUDED.updated_at
         WHERE leads.fund_id = $2`,
        [
          leadWithFund.id,
          fundId,
          leadWithFund.name,
          leadWithFund.industry || 'Commercial Services',
          leadWithFund.location || '',
          leadWithFund.address || null,
          leadWithFund.phone || null,
          leadWithFund.email || null,
          leadWithFund.website || null,
          leadWithFund.agentName || null,
          leadWithFund.status || 'new',
          leadWithFund.exitPropensityScore ?? null,
          leadWithFund.valuationEstimate ?? null,
          leadWithFund.revenue ?? null,
          leadWithFund.ebitda ?? null,
          leadWithFund.profitMargin ?? null,
          leadWithFund.permitVolume2023_2025 ?? 0,
          leadWithFund.permitVolume2026 ?? 0,
          leadWithFund.permitDrop ?? 0,
          leadWithFund.aiThesis || null,
          leadWithFund.dealSourceChannel || 'OFF_MARKET_SCOUT',
          fingerprint,
          JSON.stringify(leadWithFund),
          leadWithFund.createdAt,
          leadWithFund.updatedAt
        ]
      );
      return leadWithFund;
    }

    const allLeads = PersistentStorage.loadCollection<Lead>('leads', []);
    const existingIndex = allLeads.findIndex(
      l =>
        (l.id === leadWithFund.id && (l.fundId || 'redwood-cap') === fundId) ||
        (l.name.toLowerCase() === leadWithFund.name.toLowerCase() && (l.fundId || 'redwood-cap') === fundId)
    );

    if (existingIndex >= 0) {
      allLeads[existingIndex] = { ...allLeads[existingIndex], ...leadWithFund, fundId };
    } else {
      allLeads.unshift(leadWithFund);
    }

    PersistentStorage.saveCollection('leads', allLeads);
    return leadWithFund;
  }

  /**
   * Multi-Tenant Scoped Lead Update (Blocks Cross-Tenant Modification)
   */
  public async updateLead(
    fundId: string,
    leadId: string,
    updates: Partial<Lead>,
    isGlobalAdmin: boolean = false
  ): Promise<Lead | null> {
    const executor = await this.getSqlExecutor();
    if (executor) {
      const existing = await this.getLeadById(fundId, leadId, isGlobalAdmin);
      if (!existing) return null;
      const merged: Lead = {
        ...existing,
        ...updates,
        id: leadId,
        fundId: existing.fundId || fundId,
        updatedAt: new Date().toISOString()
      };
      await executor.query(
        `UPDATE leads
         SET status = $3,
             revenue = $4,
             ebitda = $5,
             valuation_estimate = $6,
             email = $7,
             phone = $8,
             lead_payload = $9::jsonb,
             updated_at = $10
         WHERE id = $1 AND fund_id = $2`,
        [
          leadId,
          merged.fundId,
          merged.status,
          merged.revenue ?? null,
          merged.ebitda ?? null,
          merged.valuationEstimate ?? null,
          merged.email || null,
          merged.phone || null,
          JSON.stringify(merged),
          merged.updatedAt
        ]
      );
      return merged;
    }

    const allLeads = PersistentStorage.loadCollection<Lead>('leads', []);
    const idx = allLeads.findIndex(l => l.id === leadId);
    if (idx === -1) return null;

    const ownerFund = allLeads[idx].fundId || 'redwood-cap';
    if (!isGlobalAdmin && ownerFund !== fundId) {
      throw new Error(`TENANT_ACCESS_DENIED: Cannot modify lead '${leadId}' belonging to fund '${ownerFund}'`);
    }

    const updated: Lead = {
      ...allLeads[idx],
      ...updates,
      id: leadId,
      fundId: ownerFund,
      updatedAt: new Date().toISOString()
    };
    allLeads[idx] = updated;
    PersistentStorage.saveCollection('leads', allLeads);
    return updated;
  }

  /**
   * Multi-Tenant Scoped Bulk Lead Upsert
   */
  public async bulkUpsertLeads(fundId: string, incomingList: Lead[]): Promise<{ totalForFund: number; upsertedCount: number }> {
    const executor = await this.getSqlExecutor();
    if (executor) {
      let upsertedCount = 0;
      for (const item of incomingList) {
        await this.upsertLead(fundId, item);
        upsertedCount += 1;
      }
      const fundLeads = await this.getLeads(fundId);
      return { totalForFund: fundLeads.length, upsertedCount };
    }

    const allLeads = PersistentStorage.loadCollection<Lead>('leads', []);
    const byId = new Map(allLeads.map(l => [l.id, l]));

    let upsertedCount = 0;
    for (const item of incomingList) {
      const id = item.id || `lead-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const existing = byId.get(id);
      if (existing && (existing.fundId || 'redwood-cap') !== fundId) {
        continue;
      }
      byId.set(id, {
        ...existing,
        ...item,
        id,
        fundId,
        createdAt: existing?.createdAt || item.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
      upsertedCount += 1;
    }

    const updatedAll = Array.from(byId.values());
    PersistentStorage.saveCollection('leads', updatedAll);
    const totalForFund = updatedAll.filter(l => (l.fundId || 'redwood-cap') === fundId).length;
    return { totalForFund, upsertedCount };
  }

  public async saveLead(fundId: string, lead: Lead): Promise<Lead> {
    return this.upsertLead(fundId, lead);
  }

  /**
   * Multi-Tenant Scoped Deal Query
   */
  public async getDeals(fundId: string): Promise<DealDocument[]> {
    const allDeals = PersistentStorage.loadCollection<DealDocument>('deals', []);
    return allDeals.filter(d => (d.fundId || 'redwood-cap') === fundId);
  }

  /**
   * Multi-Tenant Scoped Deal Save
   */
  public async saveDeal(fundId: string, deal: DealDocument): Promise<DealDocument> {
    const dealWithFund: DealDocument = {
      ...deal,
      fundId,
      updatedAt: new Date().toISOString()
    };

    const allDeals = PersistentStorage.loadCollection<DealDocument>('deals', []);
    const existingIndex = allDeals.findIndex(d => d.id === deal.id && d.fundId === fundId);

    if (existingIndex >= 0) {
      allDeals[existingIndex] = dealWithFund;
    } else {
      allDeals.unshift(dealWithFund);
    }

    PersistentStorage.saveCollection('deals', allDeals);
    return dealWithFund;
  }
}

export const dbManager = DatabaseManager.getInstance();
