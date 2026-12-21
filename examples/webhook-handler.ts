/**
 * Verify a Finatic webhook delivery with plain `node:http`. Pass the RAW body, never a parsed object.
 */
import { createServer } from 'node:http';

import { verifyWebhook, WebhookVerificationError } from '@finatic/server-node';

createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (chunk: Buffer) => chunks.push(chunk));
  req.on('end', () => {
    try {
      const event = verifyWebhook(
        Buffer.concat(chunks),
        req.headers,
        process.env['FINATIC_WEBHOOK_SECRET'] ?? ''
      );
      // Deliveries are at-least-once: dedupe on event.eventId.
      console.log(event.eventType, event.eventId);
      res.writeHead(204).end();
    } catch (error) {
      if (error instanceof WebhookVerificationError) {
        res.writeHead(400).end(error.reason);
        return;
      }
      throw error;
    }
  });
}).listen(3000);
