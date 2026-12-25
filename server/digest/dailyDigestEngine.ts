import { dbManager } from '../db/index';
import { PersistentStorage } from '../persistentStorage';
import { drlEngine } from '../diligence/drlEngine';
import { dispatchPartnerAlert } from '../webhooks';
import { auditLedger } from '../auditLedger';

export interface DailyPartnerDigest {
  fundId: string;
  generatedAt: string;
  headline: string;
  highPropensityTargets: Array<{
    id: string;
    name: string;
    industry: string;
    location: string;
    exitPropensityScore: number;
    valuationEstimate: number;
  }>;
  recentPriceDrops: Array<{
    leadName: string;
    changeType: string;
    priceDropPct?: number;
    newAskingPrice?: number;
  }>;
  cadenceTasksDueToday: Array<{
    leadId: string;
    leadName: string;
    nextStepDueAt: string;
  }>;
  stalledDealsOver14Days: Array<{
    id: string;
    name: string;
    status: string;
    daysSinceUpdate: number;
  }>;
  openDiligenceRedFlags: Array<{
    leadId: string;
    itemId: string;
    title: string;
    priority: string;
  }>;
  markdownBrief: string;
}

export class DailyDigestEngine {
  public async generateDigest(fundId: string): Promise<DailyPartnerDigest> {
    const now = Date.now();
    const leads = await dbManager.getLeads(fundId);
    const deltas = PersistentStorage.loadCollection<any>('deltas', []);
    const redFlags = drlEngine.getFundRedFlags(fundId);

    const highPropensityTargets = leads
      .filter(l => (l.exitPropensityScore || 0) >= 8 && l.status !== 'archived')
      .sort((a, b) => (b.exitPropensityScore || 0) - (a.exitPropensityScore || 0))
      .slice(0, 5)
      .map(l => ({
        id: l.id,
        name: l.name,
        industry: l.industry,
        location: l.location,
        exitPropensityScore: l.exitPropensityScore || 0,
        valuationEstimate: l.valuationEstimate || 0
      }));

    const recentPriceDrops = deltas
      .filter(d => d.changeType === 'PRICE_DROP')
      .slice(0, 5)
      .map(d => ({
        leadName: d.leadName || d.name || 'Listed Target',
        changeType: d.changeType,
        priceDropPct: d.priceDropPct,
        newAskingPrice: d.newAskingPrice
      }));

    const cadenceTasksDueToday = leads
      .filter(l => {
        if (!l.cadence || l.cadence.status !== 'active' || !l.cadence.nextStepDueAt) return false;
        return new Date(l.cadence.nextStepDueAt).getTime() <= now + 24 * 60 * 60 * 1000;
      })
      .map(l => ({
        leadId: l.id,
        leadName: l.name,
        nextStepDueAt: l.cadence!.nextStepDueAt!
      }));

    const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;
    const stalledDealsOver14Days = leads
      .filter(l => {
        if (l.status === 'archived' || l.status === 'closed') return false;
        const lastTouched = new Date(l.updatedAt || l.createdAt || now).getTime();
        return now - lastTouched > FOURTEEN_DAYS_MS;
      })
      .map(l => {
        const lastTouched = new Date(l.updatedAt || l.createdAt || now).getTime();
        return {
          id: l.id,
          name: l.name,
          status: l.status,
          daysSinceUpdate: Math.floor((now - lastTouched) / (24 * 60 * 60 * 1000))
        };
      })
      .slice(0, 5);

    const openDiligenceRedFlags = redFlags.slice(0, 5).map(rf => ({
      leadId: rf.leadId,
      itemId: rf.id,
      title: rf.title,
      priority: rf.priority
    }));

    const headline = `SilverScout Daily Partner Brief (${fundId}): ${highPropensityTargets.length} High-Conviction Targets • ${cadenceTasksDueToday.length} Outreach Due • ${stalledDealsOver14Days.length} Stalled Deals • ${openDiligenceRedFlags.length} DD Red Flags`;

    const markdownBrief = [
      `# ${headline}`,
      ``,
      `## Top High-Conviction Targets (Score >= 8.0)`,
      ...(highPropensityTargets.length > 0
        ? highPropensityTargets.map(
            t => `- **${t.name}** (${t.industry}, ${t.location}) — Score: ${t.exitPropensityScore}/10 | Est. Val: $${t.valuationEstimate.toLocaleString()}`
          )
        : ['- No high-conviction targets scored >= 8.0 yet.']),
      ``,
      `## Outreach Cadence Tasks Due Today (${cadenceTasksDueToday.length})`,
      ...(cadenceTasksDueToday.length > 0
        ? cadenceTasksDueToday.map(c => `- **${c.leadName}** — Due: ${c.nextStepDueAt}`)
        : ['- All outreach cadences are up to date.']),
      ``,
      `## Deals Stalled > 14 Days (${stalledDealsOver14Days.length})`,
      ...(stalledDealsOver14Days.length > 0
        ? stalledDealsOver14Days.map(s => `- **${s.name}** (${s.status}) — ${s.daysSinceUpdate} days since last update`)
        : ['- Zero deals stalled > 14 days.']),
      ``,
      `## Open Due Diligence Red Flags (${openDiligenceRedFlags.length})`,
      ...(openDiligenceRedFlags.length > 0
        ? openDiligenceRedFlags.map(r => `- [${r.priority}] ${r.title} (Deal: ${r.leadId})`)
        : ['- No open due diligence red flags.'])
    ].join('\n');

    return {
      fundId,
      generatedAt: new Date(now).toISOString(),
      headline,
      highPropensityTargets,
      recentPriceDrops,
      cadenceTasksDueToday,
      stalledDealsOver14Days,
      openDiligenceRedFlags,
      markdownBrief
    };
  }

  public async sendDailyDigest(fundId: string, actorId: string = 'digest-scheduler') {
    const digest = await this.generateDigest(fundId);
    const delivery = await dispatchPartnerAlert({
      fundId,
      dealId: 'daily-digest',
      title: digest.headline,
      message: digest.markdownBrief,
      severity: 'INFO'
    });

    auditLedger.recordEvent(fundId, 'daily-digest', 'DAILY_PARTNER_DIGEST_SENT', actorId, 'partner', {
      channel: delivery.channel,
      highPropensityCount: digest.highPropensityTargets.length,
      cadenceDueCount: digest.cadenceTasksDueToday.length,
      redFlagCount: digest.openDiligenceRedFlags.length
    });

    return { digest, delivery };
  }
}

export const dailyDigestEngine = new DailyDigestEngine();
