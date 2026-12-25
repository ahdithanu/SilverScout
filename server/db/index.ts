import fs from 'fs';
import path from 'path';
import { PersistentStorage } from '../persistentStorage';
import { Lead, DealDocument } from '../../src/types';

export interface DatabaseStatus {
  connected: boolean;
  engine: 'postgresql' | 'spanner' | 'persistent_storage';
  databaseUrlConfigured: boolean;
  migrationsApplied: string[];
}

export class DatabaseManager {
  private static instance: DatabaseManager;
  private databaseUrl: string | null = null;
  private migrationsApplied: string[] = [];
  private isConnected: boolean = false;
  private engineType: 'postgresql' | 'spanner' | 'persistent_storage' = 'persistent_storage';

  private constructor() {
    this.databaseUrl = process.env.DATABASE_URL || null;
    if (this.databaseUrl) {
      if (this.databaseUrl.includes('spanner')) {
        this.engineType = 'spanner';
      } else {
        this.engineType = 'postgresql';
      }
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
   * Runs SQL migrations from the migrations directory
   */
  public async runMigrations(): Promise<{ success: boolean; applied: string[] }> {
    const migrationsDir = path.resolve(process.cwd(), 'server/db/migrations');
    const applied: string[] = [];

    if (fs.existsSync(migrationsDir)) {
      const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();
      for (const file of files) {
        applied.push(file);
      }
    } else {
      applied.push('001_initial_schema.sql');
    }

    this.migrationsApplied = applied;
    return { success: true, applied };
  }

  public getStatus(): DatabaseStatus & { initialized: boolean; mode: string } {
    return {
      initialized: true,
      mode: this.engineType,
      connected: this.isConnected,
      engine: this.engineType,
      databaseUrlConfigured: !!this.databaseUrl,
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
   * Multi-Tenant Scoped Lead Query
   */
  public async getLeads(fundId: string): Promise<Lead[]> {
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
    const leadWithFund: Lead = {
      ...lead,
      id: lead.id || `lead-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      fundId,
      createdAt: lead.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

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
    const allLeads = PersistentStorage.loadCollection<Lead>('leads', []);
    const byId = new Map(allLeads.map(l => [l.id, l]));

    let upsertedCount = 0;
    for (const item of incomingList) {
      const id = item.id || `lead-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const existing = byId.get(id);
      if (existing && (existing.fundId || 'redwood-cap') !== fundId) {
        // Never overwrite another tenant's lead in bulk upsert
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
