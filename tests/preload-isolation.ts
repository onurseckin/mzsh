import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const realHome = process.env.HOME;
const sandboxHome = mkdtempSync(join(tmpdir(), 'mzsh-test-home-'));

for (const directory of ['Library/Keychains', 'Library/Preferences', '.config', '.cache']) {
  mkdirSync(join(sandboxHome, directory), { recursive: true, mode: 0o700 });
}

process.env.HOME = sandboxHome;
process.env.XDG_CONFIG_HOME = join(sandboxHome, '.config');
process.env.XDG_CACHE_HOME = join(sandboxHome, '.cache');
process.env.AGYP_NO_TUI = '1';
process.env.CLAUDEP_NO_TUI = '1';
process.env.RAILWAYP_NO_TUI = '1';
process.env.RAILWAY_NO_TELEMETRY = '1';
process.env.RAILWAY_NO_AUTO_UPDATE = '1';

for (const variable of [
  'AGY_SAFE',
  'AGYP_ACCOUNT',
  'AGYP_HOME',
  'AGYP_REAL_HOME',
  'AGYP_SHIM_BYPASS',
  'CLAUDEP_ACCOUNT',
  'CLAUDEP_HOME',
  'CLAUDEP_REAL_HOME',
  'CLAUDEP_SHIM_BYPASS',
  'RAILWAYP_ACCOUNT',
  'RAILWAYP_HOME',
  'RAILWAYP_REAL_HOME',
  'RAILWAYP_SHIM_BYPASS',
  'RAILWAYP_WORKSPACE',
  'RAILWAYP_WORKSPACE_ID',
  'RAILWAY_ENV',
  'RAILWAY_TOKEN',
  'RAILWAY_API_TOKEN',
  'RAILWAY_PROJECT_ID',
  'RAILWAY_ENVIRONMENT_ID',
  'RAILWAY_SERVICE_ID',
  'MZSH_ACCOUNT_BUNDLE',
  'MZSH_ACCOUNTS_NO_TUI',
  'MZSH_BIN',
  'MZSH_VERCEL_PROFILE',
  'MZSH_VERCEL_CONFIG_DIR',
  'MZSH_VERCEL_SHIM_BYPASS',
  'MZSH_GIT_PROFILE',
  'MZSH_GH_PROFILE',
  'MZSH_AWS_PROFILE',
  'MZSH_GCLOUD_PROFILE',
  'MZSH_KUBE_PROFILE',
  'MZSH_DOCKER_PROFILE',
  'MZSH_NPM_PROFILE',
  'MZSH_CODEX_PROFILE',
  'MZSH_STRIPE_PROFILE',
  'GIT_CONFIG_GLOBAL',
  'GH_CONFIG_DIR',
  'AWS_PROFILE',
  'AWS_CONFIG_FILE',
  'AWS_SHARED_CREDENTIALS_FILE',
  'CLOUDSDK_ACTIVE_CONFIG_NAME',
  'CLOUDSDK_CONFIG',
  'KUBECONFIG',
  'DOCKER_CONFIG',
  'NPM_CONFIG_USERCONFIG',
  'CODEX_HOME',
  'STRIPE_PROJECT_NAME',
]) {
  delete process.env[variable];
}

if (realHome !== undefined && process.env.HOME === realHome) {
  throw new Error('test isolation failed: HOME still points at the real home directory');
}

process.on('exit', () => {
  rmSync(sandboxHome, { recursive: true, force: true });
});
