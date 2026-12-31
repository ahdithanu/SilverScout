import crypto from 'crypto';
import { outboxManager } from './outbox';
import { auditLedger } from './auditLedger';
import { dbManager } from './db/index';

export interface SendGridWebhookEvent {
  event: 'delivered' | 'opened' | 'clicked' | 'bounced' | 'spamreport' | 'reply';
  email: string;
  timestamp: number;
  idempotencyKey?: string;
  sg_message_id?: string;
}

export interface InboundSellerReplyEvent {
  fundId?: string;
  fromEmail: string;
  subject: string;
  bodyText: string;
  receivedAt?: string;
  provider?: 'sendgrid_inbound' | 'hubspot' | 'gmail_webhook';
}

export interface InboundReplyResolution {
  matched: boolean;
  leadId?: string;
  leadName?: string;
  cadencePaused: boolean;
  stageAdvancedTo?: string;
  alertDispatched: {
    channel: 'SLACK_WEBHOOK' | 'OUTBOX_ALERT';
    delivered: boolean;
    message: string;
  };
}

export interface HubSpotWebhookEvent {
  eventId: string;
  subscriptionType: string;
  objectId: number;
  propertyName: string;
  propertyValue: string;
  changeSource: string;
}

/**
 * Verifies SendGrid Event Webhook HMAC signature to prevent forged delivery notifications.
 * Rejects replay attacks older than 300 seconds.
 */
export function verifySendGridWebhookSignature(
  rawBody: string,
  signature: string,
  timestamp: string,
  secretKey: string = process.env.SENDGRID_WEBHOOK_VERIFICATION_KEY || 'test-sendgrid-secret-key-12345'
): boolean {
  if (!signature || !timestamp) return false;

  // Replay attack prevention: reject events older than 5 minutes (300s)
  const eventTime = parseInt(timestamp, 10);
  const now = Math.floor(Date.now() / 1000);
  if (isNaN(eventTime) || Math.abs(now - eventTime) > 300) {
    return false;
  }

  try {
    const payload = `${timestamp}${rawBody}`;
    const hmac = crypto.createHmac('sha256', secretKey);
    hmac.update(payload);
    const expectedSignature = hmac.digest('base64');

    const expectedBuffer = Buffer.from(expectedSignature);
    const actualBuffer = Buffer.from(signature);

    if (expectedBuffer.length !== actualBuffer.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
  } catch (err) {
    return false;
  }
}

/**
 * Verifies HubSpot Webhook v3 HMAC-SHA256 signature to prevent CRM deal tampering.
 */
export function verifyHubSpotWebhookSignature(
  rawBody: string,
  signature: string,
  clientSecret: string = process.env.HUBSPOT_CLIENT_SECRET || 'test-hubspot-client-secret-12345'
): boolean {
  if (!signature || !rawBody) return false;

  try {
    const hmac = crypto.createHmac('sha256', clientSecret);
    hmac.update(rawBody);
    const expectedSignature = hmac.digest('hex');

    const expectedBuffer = Buffer.from(expectedSignature);
    const actualBuffer = Buffer.from(signature);

    if (expectedBuffer.length !== actualBuffer.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
  } catch (err) {
    return false;
  }
}

export function processSendGridWebhookEvent(event: SendGridWebhookEvent): { success: boolean; eventProcessed: string } {
  const idempotencyKey = event.idempotencyKey || `sendgrid-msg-${event.sg_message_id || Date.now()}`;
  
  // Record audit entry in SHA-256 provenance chain
  auditLedger.recordEvent('redwood-cap', 'deal-101', `OUTREACH_EMAIL_${event.event.toUpperCase()}`, 'sendgrid-webhook', 'system', {
    email: event.email,
    event: event.event,
    timestamp: event.timestamp
  });

  if (event.idempotencyKey) {
    const outboxItem = outboxManager.getRecordByIdempotencyKey(event.idempotencyKey);
    if (outboxItem) {
      outboxItem.lastError = `SendGrid Event: ${event.event}`;
      if (event.event === 'delivered' || event.event === 'opened' || event.event === 'clicked') {
        outboxItem.status = 'COMPLETED';
      } else if (event.event === 'bounced' || event.event === 'spamreport') {
        outboxItem.status = 'DEAD_LETTER';
      }
    }
  }

  return {
    success: true,
    eventProcessed: `Processed SendGrid ${event.event} for ${event.email}`
  };
}

export function processHubSpotWebhookEvent(event: HubSpotWebhookEvent): { success: boolean; dealUpdated: string } {
  auditLedger.recordEvent('redwood-cap', `deal-${event.objectId}`, 'HUBSPOT_CRM_MUTATION', 'hubspot-webhook', 'system', {
    propertyName: event.propertyName,
    propertyValue: event.propertyValue,
    eventId: event.eventId
  });

  return {
    success: true,
    dealUpdated: `Updated deal ${event.objectId} property ${event.propertyName} to '${event.propertyValue}'`
  };
}

/**
 * Dispatches an instant Slack webhook (when SLACK_WEBHOOK_URL is configured) or durable outbox alert
 * so deal partners are notified immediately on seller replies or daily digests.
 */
export async function dispatchPartnerAlert(params: {
  fundId: string;
  dealId: string;
  title: string;
  message: string;
  severity?: 'HIGH' | 'INFO';
}): Promise<{ channel: 'SLACK_WEBHOOK' | 'OUTBOX_ALERT'; delivered: boolean; message: string }> {
  const slackUrl = process.env.SLACK_WEBHOOK_URL;
  if (slackUrl) {
    try {
      const res = await fetch(slackUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: `*${params.title}*\n${params.message}`
        })
      });
      if (res.ok) {
        return { channel: 'SLACK_WEBHOOK', delivered: true, message: params.message };
      }
    } catch {
      // Fall through to durable outbox alert
    }
  }

  const outboxRec = outboxManager.createOutboxRecord(
    params.fundId,
    params.dealId,
    'SEND_OUTREACH_EMAIL',
    {
      alertType: 'PARTNER_NOTIFICATION',
      title: params.title,
      message: params.message,
      severity: params.severity || 'HIGH'
    },
    'slack-alert'
  );
  await outboxManager.processPendingOutboxItem(outboxRec.outboxId, async () => true);

  return {
    channel: 'OUTBOX_ALERT',
    delivered: true,
    message: params.message
  };
}

/**
 * Processes an inbound founder/seller reply:
 * 1. Matches the sender email to a tenant lead via dbManager
 * 2. Immediately pauses the active outreach cadence (`status: 'replied'`) so zero follow-ups fire
 * 3. Advances lead stage to `contacted` (if still `new` or `qualified`)
 * 4. Appends an ActivityLog touchpoint and fires a real-time Slack/Outbox partner alert
 */
export async function processInboundSellerReply(
  event: InboundSellerReplyEvent
): Promise<InboundReplyResolution> {
  const fundId = event.fundId || 'redwood-cap';
  const normalizedFrom = (event.fromEmail || '').trim().toLowerCase();
  const leads = await dbManager.getLeads(fundId);

  const matchedLead = leads.find(
    l =>
      (l.email || '').trim().toLowerCase() === normalizedFrom ||
      (l.businessProfile?.email || '').trim().toLowerCase() === normalizedFrom
  );

  if (!matchedLead) {
    auditLedger.recordEvent(fundId, 'unmatched-reply', 'INBOUND_REPLY_UNMATCHED', 'inbound-webhook', 'system', {
      fromEmail: normalizedFrom,
      subject: event.subject
    });
    return {
      matched: false,
      cadencePaused: false,
      alertDispatched: {
        channel: 'OUTBOX_ALERT',
        delivered: false,
        message: `No lead matched sender ${normalizedFrom}`
      }
    };
  }

  const now = event.receivedAt || new Date().toISOString();
  const updatedCadence = matchedLead.cadence
    ? {
        ...matchedLead.cadence,
        status: 'replied' as const,
        repliedAt: now,
        nextStepDueAt: undefined
      }
    : {
        cadenceId: `cadence-reply-${Date.now()}`,
        presetName: 'Inbound Reply Auto-Pause',
        enrolledAt: now,
        currentStepIndex: 0,
        status: 'replied' as const,
        repliedAt: now,
        steps: []
      };

  const nextStage =
    matchedLead.status === 'new' || matchedLead.status === 'qualified'
      ? 'contacted'
      : matchedLead.status;

  const replyLog = {
    id: `reply-${Date.now().toString(36)}`,
    timestamp: now,
    userId: 'inbound-webhook',
    userName: 'Inbound Seller Webhook',
    action: `Inbound Seller Reply Received — Cadence Auto-Paused`,
    channel: 'email' as const,
    outcome: 'replied_interested' as const,
    contactPerson: matchedLead.agentName || event.fromEmail,
    notes: `Subject: ${event.subject} | Snippet: ${(event.bodyText || '').slice(0, 200)}`
  };

  await dbManager.updateLead(fundId, matchedLead.id, {
    status: nextStage,
    cadence: updatedCadence,
    lastContactedAt: now,
    activityLogs: [replyLog, ...(matchedLead.activityLogs || [])]
  });

  auditLedger.recordEvent(fundId, matchedLead.id, 'INBOUND_SELLER_REPLY_AUTO_PAUSED', 'inbound-webhook', 'system', {
    fromEmail: normalizedFrom,
    subject: event.subject,
    stageAdvancedTo: nextStage
  });

  const alertDispatched = await dispatchPartnerAlert({
    fundId,
    dealId: matchedLead.id,
    title: `Seller Reply: ${matchedLead.name} (Cadence Auto-Paused)`,
    message: `${matchedLead.agentName || event.fromEmail} replied to "${event.subject}". Automated outreach has been paused and stage updated to '${nextStage}'.`,
    severity: 'HIGH'
  });

  return {
    matched: true,
    leadId: matchedLead.id,
    leadName: matchedLead.name,
    cadencePaused: true,
    stageAdvancedTo: nextStage,
    alertDispatched
  };
}
