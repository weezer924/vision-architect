import type { Graph, Intent } from './types';

/** One line a person can read, for the pending-changes list and commit messages. */
export function describe(i: Intent): string {
  switch (i.op) {
    case 'set_attribute':
      return `Set ${i.address} ${i.attr}: ${JSON.stringify(i.from)} → ${JSON.stringify(i.to)}`;
    case 'remove_resource':
      return `Remove ${i.address}`;
    case 'add_resource':
      return `Add ${i.type}.${i.name}` + (i.connectTo.length ? ` connected to ${i.connectTo.join(', ')}` : '');
    case 'connect':
      return `Connect ${i.from} → ${i.to}`;
    case 'disconnect':
      return `Disconnect ${i.from} → ${i.to}`;
  }
}

/** The instruction handed to Claude Code to turn canvas edits into Terraform. */
export function toPrompt(intents: Intent[], graph: Graph): string {
  const resources = graph.nodes.map((n) => n.address).join(', ');
  return [
    'You are editing the Terraform configuration in the current directory.',
    'Apply the change intents below, which a person made on an architecture diagram.',
    '',
    'Rules:',
    '- Edit only .tf files in this directory. Do not run any commands.',
    '- Make the smallest change that fulfils each intent. Do not reformat or reorder anything else.',
    '- remove_resource: delete the resource block and every reference to it, so the configuration stays valid.',
    '- add_resource: add a minimal valid resource of that type, wired to the listed resources the way that type normally connects to them.',
    '- connect / disconnect (from depends on to): add or remove the reference that links the two (security group rule, subnet, IAM permission, environment variable, whichever fits the types).',
    '- If an intent cannot be done safely, leave the files unchanged for that intent and say why.',
    '',
    `Existing resources: ${resources}`,
    '',
    'Intents (JSON):',
    JSON.stringify(intents, null, 2),
    '',
    'When done, reply in English with one short sentence per intent saying what you changed.',
  ].join('\n');
}
