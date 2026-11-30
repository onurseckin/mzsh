import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { portableEnvironment, repositoryRoot, zshPath } from '../portable-zsh-test-helpers';

export const AGY_TOOL = 'agyp'.slice(0, 3);
export const shimsSource = join(repositoryRoot, 'portable', 'zsh', 'shims');
export const zshrcLoader = join(repositoryRoot, 'portable', 'zsh', 'loaders', 'zshrc.zsh');
const fixtureParent = join(repositoryRoot, 'tests', 'integration', '.fixtures');
const fixtures: string[] = [];

export interface ComboFixture {
  readonly root: string;
  readonly realHome: string;
  readonly agyShadow: string;
  readonly claudeShadow: string;
  readonly railwayShadow: string;
  readonly copiedShims: string;
  readonly emptyShims: string;
  readonly fakeBin: string;
  readonly systemDir: string;
  readonly logFile: string;
}

export function makeComboFixture(): ComboFixture {
  mkdirSync(fixtureParent, { recursive: true });
  const root = mkdtempSync(join(fixtureParent, 'profile-combos-'));
  fixtures.push(root);
  const realHome = join(root, 'real-home');
  const agyShadow = join(realHome, '.agyp', 'accounts', 'alice@example.com', 'home');
  const claudeShadow = join(realHome, '.claudep', 'accounts', 'bob@example.com', 'home');
  const railwayShadow = join(realHome, '.railwayp', 'accounts', 'carol-example', 'home');
  const copiedShims = join(root, 'shims');
  const emptyShims = join(root, 'empty-shims');
  const fakeBin = join(root, 'fake-bin');
  const systemDir = join(root, 'system');
  const logFile = join(root, 'calls.log');

  for (const dir of [
    realHome,
    agyShadow,
    claudeShadow,
    railwayShadow,
    emptyShims,
    fakeBin,
    systemDir,
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  cpSync(shimsSource, copiedShims, { recursive: true });

  const writeFakeTool = (name: string, bypassVar: string): void => {
    const script = [
      '#!/bin/sh',
      `printf '%s|HOME=%s|BYPASS=%s|CCD=%s|TOKEN=%s|ARGS=%s\\n' "${name}" "$HOME" "\${${bypassVar}:-unset}" "\${CLAUDE_CONFIG_DIR:-unset}" "\${CLAUDE_CODE_OAUTH_TOKEN:-unset}" "$*" >> "$COMBO_LOG"`,
      'if [ "${1:-}" = "--spawn-child" ]; then',
      '  shift',
      `  exec /bin/sh -c '${name} "$@"' _ "$@"`,
      'fi',
      'exit 0',
      '',
    ].join('\n');
    const path = join(fakeBin, name);
    writeFileSync(path, script);
    chmodSync(path, 0o755);
  };

  writeFakeTool(AGY_TOOL, 'AGYP_SHIM_BYPASS');
  writeFakeTool('claude', 'CLAUDEP_SHIM_BYPASS');
  writeFakeTool('railway', 'RAILWAYP_SHIM_BYPASS');

  const fakeRm = join(fakeBin, 'rm');
  writeFileSync(fakeRm, '#!/bin/sh\nprintf \'rm|%s\\n\' "$*" >> "$COMBO_LOG"\nexit 0\n');
  chmodSync(fakeRm, 0o755);

  return {
    root,
    realHome,
    agyShadow,
    claudeShadow,
    railwayShadow,
    copiedShims,
    emptyShims,
    fakeBin,
    systemDir,
    logFile,
  };
}

export function cleanupComboFixtures(): void {
  for (const root of fixtures.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
}

export function stdoutOf(result: ReturnType<typeof Bun.spawnSync>): string {
  return result.stdout instanceof Uint8Array ? new TextDecoder().decode(result.stdout) : '';
}

export function stderrOf(result: ReturnType<typeof Bun.spawnSync>): string {
  return result.stderr instanceof Uint8Array ? new TextDecoder().decode(result.stderr) : '';
}

export function readLogLines(path: string): string[] {
  return readFileSync(path, 'utf8').trim().split('\n');
}

export function runInteractiveZsh(
  fixture: ComboFixture,
  script: string,
  extraEnv: Record<string, string | undefined> = {}
): ReturnType<typeof Bun.spawnSync> {
  return Bun.spawnSync([zshPath, '-dfic', script], {
    cwd: fixture.root,
    env: {
      ...portableEnvironment(),
      HOME: fixture.realHome,
      PATH: `${fixture.fakeBin}:${fixture.systemDir}:/usr/bin:/bin`,
      BUN_INSTALL: '',
      NVM_DIR: '',
      CARGO_HOME: join(fixture.root, 'missing-cargo'),
      ANDROID_HOME: '',
      ANDROID_SDK_ROOT: '',
      MZSH_OH_MY_ZSH_ROOT: '',
      MZSH_DOCKER_COMPLETION_DIR: '',
      MZSH_PRIVATE_ZSH: join(fixture.root, 'missing-private.zsh'),
      MZSH_COMMAND_SHIM_DIR: fixture.copiedShims,
      MZSH_ZSHRC: zshrcLoader,
      COMBO_LOG: fixture.logFile,
      ...extraEnv,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
}
