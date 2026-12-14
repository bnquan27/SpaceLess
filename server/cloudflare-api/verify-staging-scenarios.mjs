// Runs every staging scenario in sequence and writes docs/qa/staging-scenarios/summary.json.
//   node server/cloudflare-api/verify-staging-scenarios.mjs [--only rate-limit,resync,...]
// Each scenario keeps its own JSON report next to the summary; see docs/staging-test-scenarios.md.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const scenarios = {
  'rate-limit': ['verify-staging-rate-limit.mjs', 'message-rate-limit'],
  resync: ['verify-staging-resync.mjs', 'reconnect-resync'],
  google: ['verify-staging-google.mjs', 'google-sign-in'],
  'password-recovery': ['verify-staging-password-recovery.mjs', 'password-recovery'],
  'native-vp8': ['verify-staging-native-vp8.mjs', 'native-vp8-screen-share'],
};
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : Object.keys(scenarios);
const summary = { started_at: new Date().toISOString(), scenarios: [] };

for (const key of only) {
  const [script, report] = scenarios[key] ?? [];
  if (!script) throw new Error('Unknown scenario ' + key);
  const child = spawn(process.execPath, [resolve('server/cloudflare-api', script)], { stdio: ['ignore', 'inherit', 'inherit'] });
  const [code] = await once(child, 'exit');
  const result = JSON.parse(await readFile(resolve('docs/qa/staging-scenarios', report + '.json'), 'utf8').catch(() => 'null'));
  summary.scenarios.push({
    scenario: key, exit_code: code, outcome: code === 0 && result?.outcome === 'passed' ? 'passed' : 'failed',
    passed: result?.checks.filter(check => check.outcome !== 'failed').length ?? 0,
    failed: (result?.checks.filter(check => check.outcome === 'failed').map(check => check.check) ?? []).concat(result?.failure ? ['step:' + result.failure.step] : []),
    report: `docs/qa/staging-scenarios/${report}.json`,
  });
}
summary.finished_at = new Date().toISOString();
await writeFile(resolve('docs/qa/staging-scenarios/summary.json'), JSON.stringify(summary, null, 2) + '\n');
console.table(summary.scenarios.map(({ scenario, outcome, passed, failed }) => ({ scenario, outcome, passed, failed: failed.join(', ') })));
if (summary.scenarios.some(item => item.outcome !== 'passed')) process.exitCode = 1;
