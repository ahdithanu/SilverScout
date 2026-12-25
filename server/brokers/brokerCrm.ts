import { PersistentStorage } from '../persistentStorage';
import { auditLedger } from '../auditLedger';

export interface BrokerProfile {
  id: string;
  fundId: string;
  name: string;
  firm: string;
  region: string;
  email: string;
  phone: string;
  focusIndustries: string[];
  dealsSentCount: number;
  loisSubmittedCount: number;
  avgAskingMultiple: number;
  avgAuditedMultiple: number;
  relationshipTier: 'A_TIER' | 'B_TIER' | 'NEW';
  lastCheckInAt: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

const STORAGE_KEY = 'brokers';

const SEEDED_BROKERS: BrokerProfile[] = [
  {
    id: 'brk-001',
    fundId: 'redwood-cap',
    name: 'Marcus Vance',
    firm: 'Pacific Coast Business Advisors',
    region: 'Northern California',
    email: 'mvance@pcbadvisors.example.com',
    phone: '(916) 555-0192',
    focusIndustries: ['HVAC', 'Plumbing', 'Electrical'],
    dealsSentCount: 14,
    loisSubmittedCount: 3,
    avgAskingMultiple: 4.9,
    avgAuditedMultiple: 4.4,
    relationshipTier: 'A_TIER',
    lastCheckInAt: new Date(Date.now() - 5 * 86400000).toISOString(),
    notes: 'Strong proprietary off-market mechanical contractor pipeline across Sacramento & Stockton.',
    createdAt: new Date(Date.now() - 90 * 86400000).toISOString(),
    updatedAt: new Date(Date.now() - 5 * 86400000).toISOString()
  },
  {
    id: 'brk-002',
    fundId: 'redwood-cap',
    name: 'Elena Rostova',
    firm: 'Sunbelt M&A Partners',
    region: 'Texas & Florida',
    email: 'erostova@sunbeltma.example.com',
    phone: '(512) 555-0134',
    focusIndustries: ['Commercial Roofing', 'Fire Safety', 'Facility Services'],
    dealsSentCount: 9,
    loisSubmittedCount: 2,
    avgAskingMultiple: 5.4,
    avgAuditedMultiple: 4.8,
    relationshipTier: 'A_TIER',
    lastCheckInAt: new Date(Date.now() - 18 * 86400000).toISOString(),
    notes: 'Sends clean QofE-ready packages for $1M-$3M EBITDA commercial trades.',
    createdAt: new Date(Date.now() - 60 * 86400000).toISOString(),
    updatedAt: new Date(Date.now() - 18 * 86400000).toISOString()
  }
];

export class BrokerCrmEngine {
  private loadAll(): BrokerProfile[] {
    const existing = PersistentStorage.loadCollection<BrokerProfile>(STORAGE_KEY, []);
    if (existing.length === 0) {
      PersistentStorage.saveCollection(STORAGE_KEY, SEEDED_BROKERS);
      return [...SEEDED_BROKERS];
    }
    return existing;
  }

  private saveAll(items: BrokerProfile[]): void {
    PersistentStorage.saveCollection(STORAGE_KEY, items);
  }

  public listBrokers(fundId: string) {
    const brokers = this.loadAll().filter(b => b.fundId === fundId);
    const totalDealsSent = brokers.reduce((sum, b) => sum + b.dealsSentCount, 0);
    const totalLois = brokers.reduce((sum, b) => sum + b.loisSubmittedCount, 0);
    const conversionRatePct = totalDealsSent > 0 ? Number(((totalLois / totalDealsSent) * 100).toFixed(1)) : 0;

    return {
      fundId,
      totalBrokers: brokers.length,
      totalDealsSent,
      totalLois,
      conversionRatePct,
      brokers
    };
  }

  public createBroker(
    fundId: string,
    input: Partial<BrokerProfile> & { name: string; firm: string },
    actorId: string = 'associate'
  ): BrokerProfile {
    const now = new Date().toISOString();
    const all = this.loadAll();
    const broker: BrokerProfile = {
      id: input.id || `brk-${Date.now().toString(36)}`,
      fundId,
      name: input.name,
      firm: input.firm,
      region: input.region || 'National',
      email: input.email || '',
      phone: input.phone || '',
      focusIndustries: input.focusIndustries || ['Commercial Services'],
      dealsSentCount: input.dealsSentCount ?? 0,
      loisSubmittedCount: input.loisSubmittedCount ?? 0,
      avgAskingMultiple: input.avgAskingMultiple ?? 4.8,
      avgAuditedMultiple: input.avgAuditedMultiple ?? 4.5,
      relationshipTier: input.relationshipTier || 'NEW',
      lastCheckInAt: input.lastCheckInAt || now,
      notes: input.notes,
      createdAt: now,
      updatedAt: now
    };

    this.saveAll([broker, ...all]);
    auditLedger.recordEvent(fundId, broker.id, 'BROKER_CREATED', actorId, 'associate', {
      brokerName: broker.name,
      firm: broker.firm
    });
    return broker;
  }

  public updateBroker(
    fundId: string,
    brokerId: string,
    updates: Partial<BrokerProfile>,
    actorId: string = 'associate'
  ): BrokerProfile | null {
    const all = this.loadAll();
    const idx = all.findIndex(b => b.id === brokerId);
    if (idx === -1) return null;
    if (all[idx].fundId !== fundId) {
      throw new Error(`TENANT_ACCESS_DENIED: Broker '${brokerId}' belongs to another fund`);
    }

    all[idx] = {
      ...all[idx],
      ...updates,
      id: brokerId,
      fundId,
      updatedAt: new Date().toISOString()
    };
    this.saveAll(all);

    auditLedger.recordEvent(fundId, brokerId, 'BROKER_UPDATED', actorId, 'associate', {
      updatedFields: Object.keys(updates)
    });
    return all[idx];
  }
}

export const brokerCrm = new BrokerCrmEngine();
