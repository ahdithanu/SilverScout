import { PersistentStorage } from '../persistentStorage';
import { auditLedger } from '../auditLedger';

export type DiligenceCategory =
  | 'FINANCIAL_QOFE'
  | 'TAX'
  | 'LEGAL_CORPORATE'
  | 'COMMERCIAL_CUSTOMERS'
  | 'OPERATIONS_FLEET'
  | 'INSURANCE_HR';

export type DiligenceStatus = 'REQUESTED' | 'RECEIVED' | 'VERIFIED' | 'RED_FLAG' | 'N_A';

export interface DiligenceItem {
  id: string;
  fundId: string;
  leadId: string;
  category: DiligenceCategory;
  title: string;
  priority: 'CRITICAL' | 'HIGH' | 'STANDARD';
  status: DiligenceStatus;
  assignee: string;
  documentUrl?: string;
  notes?: string;
  updatedAt: string;
}

export interface DiligenceSummary {
  leadId: string;
  fundId: string;
  totalItems: number;
  verifiedCount: number;
  receivedCount: number;
  requestedCount: number;
  redFlagCount: number;
  completionPct: number;
  redFlags: DiligenceItem[];
  items: DiligenceItem[];
}

const DEFAULT_SMB_DRL_TEMPLATE: Array<{
  code: string;
  category: DiligenceCategory;
  title: string;
  priority: 'CRITICAL' | 'HIGH' | 'STANDARD';
}> = [
  { code: 'fin-01', category: 'FINANCIAL_QOFE', title: '3 Years Monthly P&L Statements & Balance Sheets (QuickBooks Export)', priority: 'CRITICAL' },
  { code: 'fin-02', category: 'FINANCIAL_QOFE', title: 'Trailing 12-Month (TTM) Cash Flow & Bank Statements (Proof of Cash)', priority: 'CRITICAL' },
  { code: 'fin-03', category: 'FINANCIAL_QOFE', title: 'AR / AP Aging Schedules (>60 & >90 Day Delinquencies)', priority: 'HIGH' },
  { code: 'fin-04', category: 'FINANCIAL_QOFE', title: 'Owner Discretionary Add-Backs Schedule (SDE / Normalized EBITDA)', priority: 'CRITICAL' },
  { code: 'tax-01', category: 'TAX', title: '3 Years Federal Corporate Tax Returns (Form 1120-S / 1065 + K-1s)', priority: 'CRITICAL' },
  { code: 'tax-02', category: 'TAX', title: 'State Sales, Payroll (Form 941) & Franchise Tax Compliance Clearances', priority: 'HIGH' },
  { code: 'com-01', category: 'COMMERCIAL_CUSTOMERS', title: 'Top 20 Customer Revenue Concentration Breakdown (3-Year Trend)', priority: 'CRITICAL' },
  { code: 'com-02', category: 'COMMERCIAL_CUSTOMERS', title: 'Active Recurring Maintenance / Commercial Service Agreements (PMAs)', priority: 'HIGH' },
  { code: 'ops-01', category: 'OPERATIONS_FLEET', title: 'Active State Contractor & Trade Licenses (Qualifying Individual Check)', priority: 'CRITICAL' },
  { code: 'ops-02', category: 'OPERATIONS_FLEET', title: 'Fleet Vehicle Titles, Lease Schedules & Major Equipment CapEx Log', priority: 'HIGH' },
  { code: 'leg-01', category: 'LEGAL_CORPORATE', title: 'Articles of Incorporation, Operating Agreement & Cap Table', priority: 'HIGH' },
  { code: 'leg-02', category: 'LEGAL_CORPORATE', title: 'Facility Commercial Lease Agreement & Assignment Consent Clause', priority: 'HIGH' },
  { code: 'leg-03', category: 'LEGAL_CORPORATE', title: 'Pending Litigation, OSHA Citations & UCC Lien Search', priority: 'CRITICAL' },
  { code: 'hr-01', category: 'INSURANCE_HR', title: 'Employee Roster, Tenure, Wage Schedule & Key Technician Retention Risk', priority: 'HIGH' },
  { code: 'hr-02', category: 'INSURANCE_HR', title: 'Workers Comp (EMR), General Liability & Commercial Auto Loss Runs (3 Yr)', priority: 'STANDARD' }
];

const STORAGE_KEY = 'diligence_items';

export class DiligenceRequestListEngine {
  private loadAll(): DiligenceItem[] {
    return PersistentStorage.loadCollection<DiligenceItem>(STORAGE_KEY, []);
  }

  private saveAll(items: DiligenceItem[]): void {
    PersistentStorage.saveCollection(STORAGE_KEY, items);
  }

  public getOrInitializeChecklist(fundId: string, leadId: string): DiligenceSummary {
    const all = this.loadAll();
    let dealItems = all.filter(i => i.fundId === fundId && i.leadId === leadId);

    if (dealItems.length === 0) {
      const now = new Date().toISOString();
      dealItems = DEFAULT_SMB_DRL_TEMPLATE.map(tpl => ({
        id: `${leadId}-${tpl.code}`,
        fundId,
        leadId,
        category: tpl.category,
        title: tpl.title,
        priority: tpl.priority,
        status: 'REQUESTED',
        assignee: 'Deal Associate',
        updatedAt: now
      }));
      this.saveAll([...dealItems, ...all]);
    }

    return this.buildSummary(fundId, leadId, dealItems);
  }

  public updateItem(
    fundId: string,
    leadId: string,
    itemId: string,
    updates: Partial<Pick<DiligenceItem, 'status' | 'assignee' | 'documentUrl' | 'notes'>>,
    actorId: string = 'associate'
  ): DiligenceSummary {
    this.getOrInitializeChecklist(fundId, leadId);
    const all = this.loadAll();
    const idx = all.findIndex(i => i.id === itemId && i.fundId === fundId && i.leadId === leadId);
    if (idx === -1) {
      throw new Error(`Diligence item '${itemId}' not found for lead '${leadId}'`);
    }

    all[idx] = {
      ...all[idx],
      ...updates,
      updatedAt: new Date().toISOString()
    };
    this.saveAll(all);

    auditLedger.recordEvent(fundId, leadId, 'DILIGENCE_ITEM_UPDATED', actorId, 'associate', {
      itemId,
      title: all[idx].title,
      status: all[idx].status
    });

    const dealItems = all.filter(i => i.fundId === fundId && i.leadId === leadId);
    return this.buildSummary(fundId, leadId, dealItems);
  }

  public addCustomItem(
    fundId: string,
    leadId: string,
    input: {
      title: string;
      category?: DiligenceCategory;
      priority?: 'CRITICAL' | 'HIGH' | 'STANDARD';
      assignee?: string;
      notes?: string;
    },
    actorId: string = 'associate'
  ): DiligenceSummary {
    this.getOrInitializeChecklist(fundId, leadId);
    const all = this.loadAll();
    const newItem: DiligenceItem = {
      id: `${leadId}-custom-${Date.now().toString(36)}`,
      fundId,
      leadId,
      category: input.category || 'FINANCIAL_QOFE',
      title: input.title,
      priority: input.priority || 'HIGH',
      status: 'REQUESTED',
      assignee: input.assignee || 'Deal Associate',
      notes: input.notes,
      updatedAt: new Date().toISOString()
    };

    const nextAll = [newItem, ...all];
    this.saveAll(nextAll);

    auditLedger.recordEvent(fundId, leadId, 'DILIGENCE_ITEM_CREATED', actorId, 'associate', {
      itemId: newItem.id,
      title: newItem.title
    });

    return this.buildSummary(
      fundId,
      leadId,
      nextAll.filter(i => i.fundId === fundId && i.leadId === leadId)
    );
  }

  public getFundRedFlags(fundId: string): DiligenceItem[] {
    return this.loadAll().filter(i => i.fundId === fundId && i.status === 'RED_FLAG');
  }

  private buildSummary(fundId: string, leadId: string, items: DiligenceItem[]): DiligenceSummary {
    const applicable = items.filter(i => i.status !== 'N_A');
    const verifiedCount = applicable.filter(i => i.status === 'VERIFIED').length;
    const receivedCount = applicable.filter(i => i.status === 'RECEIVED').length;
    const requestedCount = applicable.filter(i => i.status === 'REQUESTED').length;
    const redFlags = applicable.filter(i => i.status === 'RED_FLAG');
    const completionPct =
      applicable.length > 0 ? Math.round(((verifiedCount + receivedCount * 0.5) / applicable.length) * 100) : 0;

    return {
      leadId,
      fundId,
      totalItems: items.length,
      verifiedCount,
      receivedCount,
      requestedCount,
      redFlagCount: redFlags.length,
      completionPct,
      redFlags,
      items
    };
  }
}

export const drlEngine = new DiligenceRequestListEngine();
