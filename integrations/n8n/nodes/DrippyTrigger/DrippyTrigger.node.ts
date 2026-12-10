import type { IDataObject, INodeType, INodeTypeDescription, IWebhookFunctions, IWebhookResponseData } from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import { verifyDrippySignature } from './signature';

/**
 * Starts a workflow when something happens in Drippy. Copy this node's webhook URL into
 * Drippy (Integrations → Webhooks → Add), then paste the secret Drippy shows into this node,
 * so only signed deliveries from your Drippy start the workflow.
 */
export class DrippyTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Drippy Trigger',
    name: 'drippyTrigger',
    icon: 'file:drippy.svg',
    group: ['trigger'],
    version: 1,
    subtitle: '={{($parameter["events"] || []).join(", ") || "All events"}}',
    description: 'Starts the workflow when tasks, comments or Lists change in Drippy',
    defaults: { name: 'Drippy Trigger' },
    inputs: [],
    outputs: [NodeConnectionTypes.Main],
    webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'drippy' }],
    properties: [
      {
        displayName:
          'In Drippy, open Integrations → Webhooks, add a webhook with this node\'s Production URL (or Test URL while testing), and paste the secret it shows below.',
        name: 'notice',
        type: 'notice',
        default: '',
      },
      {
        displayName: 'Webhook Secret',
        name: 'secret',
        type: 'string',
        typeOptions: { password: true },
        default: '',
        description: 'Shown once when you add the webhook in Drippy. Deliveries without a valid signature are refused.',
        required: true,
      },
      {
        displayName: 'Events',
        name: 'events',
        type: 'multiOptions',
        default: [],
        description: 'Only start for these events. Leave empty for every event the Drippy webhook sends.',
        options: [
          'task.created',
          'task.updated',
          'task.moved',
          'task.deleted',
          'task.commented',
          'task.attached',
          'task.time_logged',
          'list.created',
          'list.updated',
          'list.imported',
          'member.removed',
        ].map((e) => ({ name: e, value: e })),
      },
    ],
  };

  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const req = this.getRequestObject();
    const res = this.getResponseObject();
    const secret = this.getNodeParameter('secret') as string;
    const raw = (req as unknown as { rawBody?: Buffer }).rawBody?.toString('utf8') ?? JSON.stringify(req.body);
    const header = req.headers['drippy-signature'];
    if (!verifyDrippySignature(secret, raw, Array.isArray(header) ? header[0] : header)) {
      res.status(401).json({ error: 'Bad or missing Drippy-Signature' });
      return { noWebhookResponse: true };
    }
    const body = this.getBodyData() as IDataObject;
    const events = this.getNodeParameter('events', []) as string[];
    // Pings (from "Send test") and events not chosen are answered but don't start the workflow.
    if (body.event === 'ping' || (events.length && !events.includes(String(body.event)))) return { webhookResponse: { ok: true } };
    return { workflowData: [this.helpers.returnJsonArray(body)] };
  }
}
