// Reads the real agent logs for a folder and prints what Pebble would show.
// Usage: node test/agents-test.js <folder>
const { AgentWatch } = require('../lib/agents');

const root = process.argv[2] || process.cwd();
const got = [];
const w = new AgentWatch(root, (ev) => got.push(ev));
w.start().then(() => setTimeout(() => {
  w.stop();
  const agent = got.find((e) => e.kind === 'agent');
  const hist = got.find((e) => e.kind === 'history');
  const evs = hist ? hist.events : [];
  const count = (k) => evs.filter((e) => e.kind === k).length;
  console.log('agent:', agent && agent.name);
  console.log('last turn: prompts', count('prompt'), 'steps', count('step'), 'results', count('result'), 'says', count('say'), 'ends', count('turn-end'));
  const p = evs.find((e) => e.kind === 'prompt');
  if (p) console.log('prompt:', p.text.slice(0, 80).replace(/\n/g, ' '));
  for (const s of evs.filter((e) => e.kind === 'step').slice(-8)) console.log('  step:', s.verb, s.target, s.add != null ? '+' + s.add : '', s.del != null ? '-' + s.del : '');
  process.exit(agent ? 0 : 1);
}, 1500));
