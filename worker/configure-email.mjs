// Render only on the ephemeral deployment runner. Keep reviewer addresses
// out of source control, frontend assets and workflow output.
import { readFileSync, writeFileSync } from 'node:fs';

const keys = ['FEEDBACK_FROM', 'FEEDBACK_OWNER', 'FEEDBACK_REVIEWER'];
const addresses = keys.map(key => process.env[key]?.trim().toLowerCase());
const [from, owner, reviewer] = addresses;
if (!addresses.some(Boolean)) {
  console.log('No email binding configured. Reports will stay queued.');
} else {
  if (addresses.some(value => !value || !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(value))
      || owner === reviewer || !owner.endsWith('@gmail.com') || !reviewer.endsWith('@gmail.com')) {
    throw new Error('Supply one approved sender and two distinct verified reviewer addresses.');
  }
  const base = readFileSync('wrangler.toml', 'utf8');
  const vars = keys.map((key, i) => key + ' = ' + JSON.stringify(addresses[i])).join('\n');
  const binding = [
    '[[send_email]]',
    'name = "FEEDBACK_EMAIL"',
    'allowed_sender_addresses = ' + JSON.stringify([from]),
    'allowed_destination_addresses = ' + JSON.stringify([owner, reviewer]),
  ].join('\n');
  if (!base.includes('[vars]') || base.includes('[[send_email]]')) throw new Error('Unexpected binding layout');
  writeFileSync('wrangler.toml', base.replace('[vars]', '[vars]\n' + vars) + '\n' + binding + '\n');
}
