// Test-only trust root and local fixture. Never included in the Docker image.
import { createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from '../launcher.mjs';

const data = process.env.PP_DATA;
process.on('message', (m) => {
  if (m === 'stop') process.emit('SIGTERM');
});
process.once('disconnect', () => process.emit('SIGTERM'));
await launch({
  key: createPublicKey(readFileSync(join(data, 'fixture.pub'))),
  download: async () => readFileSync(join(data, 'feed.json')),
  drainMs: Number(process.env.TEST_DRAIN_MS || 15000),
});
