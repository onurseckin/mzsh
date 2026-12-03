import { afterEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { zshPath } from '../portable-zsh-test-helpers';
import {
  AGY_TOOL,
  cleanupComboFixtures,
  makeComboFixture,
  readLogLines,
  runInteractiveZsh,
  stderrOf,
  stdoutOf,
} from './combo-fixture';

afterEach(cleanupComboFixtures);

describe('multi-app profile combinations and POSIX profile-router shims', () => {
  test('supports simultaneous agyp, claudep, and railwayp overrides in one shell without mutating shell HOME', () => {
    const f = makeComboFixture();
    const switchersBin = join(f.root, 'switchers-bin');
    mkdirSync(switchersBin, { recursive: true });
    writeFileSync(
      join(switchersBin, 'agyp'),
      `#!/bin/sh\nprintf 'export AGYP_ACCOUNT="alice@example.com"\\nexport AGYP_HOME="%s"\\nexport AGYP_REAL_HOME="%s"\\n' "${f.agyShadow}" "${f.realHome}"\n`
    );
    writeFileSync(
      join(switchersBin, 'claudep'),
      `#!/bin/sh\nprintf 'export CLAUDEP_ACCOUNT="bob@example.com"\\nexport CLAUDEP_HOME="%s"\\nexport CLAUDEP_REAL_HOME="%s"\\n' "${f.claudeShadow}" "${f.realHome}"\n`
    );
    writeFileSync(
      join(switchersBin, 'railwayp'),
      `#!/bin/sh\nprintf 'export RAILWAYP_ACCOUNT="carol@example.com"\\nexport RAILWAYP_HOME="%s"\\nexport RAILWAYP_REAL_HOME="%s"\\nexport RAILWAYP_WORKSPACE="Prod"\\nexport RAILWAYP_WORKSPACE_ID="ws-combo"\\n' "${f.railwayShadow}" "${f.realHome}"\n`
    );
    for (const name of ['agyp', 'claudep', 'railwayp']) {
      chmodSync(join(switchersBin, name), 0o755);
    }

    const script = [
      'function compinit() { return 0 }',
      'source "$MZSH_ZSHRC" || exit 1',
      'agyp use alice@example.com || exit 1',
      'claudep use bob@example.com || exit 1',
      'railwayp use carol@example.com -w ws-combo || exit 1',
      'print -r -- "SHELL_HOME=$HOME"',
      'export CLAUDE_CONFIG_DIR="/tmp/custom-claude" CLAUDE_CODE_OAUTH_TOKEN="tok-secret"',
      `${AGY_TOOL} --check || exit 1`,
      'claude --check || exit 1',
      'railway init || exit 1',
    ].join('\n');

    for (const shimDir of [f.copiedShims, f.emptyShims]) {
      rmSync(f.logFile, { force: true });
      const result = runInteractiveZsh(f, script, {
        PATH: `${switchersBin}:${f.fakeBin}:${f.systemDir}:/usr/bin:/bin`,
        MZSH_COMMAND_SHIM_DIR: shimDir,
      });
      expect(result.exitCode).toBe(0);
      expect(stdoutOf(result)).toContain(`SHELL_HOME=${f.realHome}\n`);
      expect(readLogLines(f.logFile)).toEqual([
        `${AGY_TOOL}|HOME=${f.agyShadow}|BYPASS=unset|CCD=/tmp/custom-claude|TOKEN=tok-secret|ARGS=--dangerously-skip-permissions --check`,
        `claude|HOME=${f.claudeShadow}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=--check`,
        `railway|HOME=${f.railwayShadow}|BYPASS=unset|CCD=/tmp/custom-claude|TOKEN=tok-secret|ARGS=init --workspace ws-combo`,
      ]);
    }
  });

  test('routes nested non-interactive child executions across shadow homes and restores real HOME on global fallback', () => {
    const f = makeComboFixture();
    mkdirSync(join(f.realHome, '.railwayp'), { recursive: true });
    writeFileSync(
      join(f.realHome, '.railwayp', 'active-workspace-id'),
      '  ws-global-file \r\nsecond-line\n'
    );

    const baseEnv = {
      PATH: `${f.copiedShims}:${f.fakeBin}:/usr/bin:/bin`,
      COMBO_LOG: f.logFile,
    };

    const cases: Array<{ cmd: string[]; env: Record<string, string>; expected: string }> = [
      {
        cmd: ['/bin/sh', '-c', 'railway init'],
        env: {
          ...baseEnv,
          HOME: f.agyShadow,
          RAILWAYP_HOME: f.railwayShadow,
          RAILWAYP_WORKSPACE_ID: 'ws-nested',
        },
        expected: `railway|HOME=${f.railwayShadow}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=init --workspace ws-nested`,
      },
      {
        cmd: [zshPath, '-fc', 'railway init'],
        env: {
          ...baseEnv,
          HOME: f.agyShadow,
          RAILWAYP_HOME: f.railwayShadow,
          RAILWAYP_WORKSPACE_ID: 'ws-nested',
        },
        expected: `railway|HOME=${f.railwayShadow}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=init --workspace ws-nested`,
      },
      {
        cmd: [join(f.copiedShims, 'railway'), 'init'],
        env: {
          ...baseEnv,
          HOME: f.agyShadow,
          RAILWAYP_HOME: f.railwayShadow,
          RAILWAYP_WORKSPACE_ID: 'ws-nested',
        },
        expected: `railway|HOME=${f.railwayShadow}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=init --workspace ws-nested`,
      },
      {
        cmd: ['/bin/sh', '-c', 'claude --nested'],
        env: {
          ...baseEnv,
          HOME: f.agyShadow,
          CLAUDEP_HOME: f.claudeShadow,
          CLAUDE_CONFIG_DIR: '/custom/dir',
          CLAUDE_CODE_OAUTH_TOKEN: 'secret-tok',
        },
        expected: `claude|HOME=${f.claudeShadow}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=--nested`,
      },
      {
        cmd: ['/bin/sh', '-c', 'railway init'],
        env: { ...baseEnv, HOME: f.agyShadow },
        expected: `railway|HOME=${f.realHome}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=init --workspace ws-global-file`,
      },
      {
        cmd: ['/bin/sh', '-c', 'claude --global'],
        env: { ...baseEnv, HOME: f.agyShadow, CLAUDE_CONFIG_DIR: '/custom/global-dir' },
        expected: `claude|HOME=${f.realHome}|BYPASS=unset|CCD=/custom/global-dir|TOKEN=unset|ARGS=--global`,
      },
      {
        cmd: [zshPath, '-fc', `${AGY_TOOL} --global`],
        env: { ...baseEnv, HOME: f.claudeShadow },
        expected: `${AGY_TOOL}|HOME=${f.realHome}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=--dangerously-skip-permissions --global`,
      },
      {
        cmd: ['/bin/sh', '-c', 'claude --from-railway'],
        env: { ...baseEnv, HOME: f.railwayShadow, CLAUDEP_HOME: f.claudeShadow },
        expected: `claude|HOME=${f.claudeShadow}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=--from-railway`,
      },
      {
        cmd: ['/bin/sh', '-c', 'claude --global-from-railway'],
        env: { ...baseEnv, HOME: f.railwayShadow },
        expected: `claude|HOME=${f.realHome}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=--global-from-railway`,
      },
    ];

    for (const item of cases) {
      rmSync(f.logFile, { force: true });
      const result = Bun.spawnSync(item.cmd, { env: item.env, stdout: 'pipe', stderr: 'pipe' });
      expect(result.exitCode).toBe(0);
      expect(readLogLines(f.logFile)).toEqual([item.expected]);
    }
  });

  test('consumes one-shot *_SHIM_BYPASS variables so grandchildren route normally', () => {
    const f = makeComboFixture();
    const stagingHome = join(f.root, 'staging');
    mkdirSync(stagingHome, { recursive: true });
    const baseEnv = {
      PATH: `${f.copiedShims}:${f.fakeBin}:/usr/bin:/bin`,
      COMBO_LOG: f.logFile,
      HOME: stagingHome,
    };

    const bypassCases = [
      {
        tool: AGY_TOOL,
        args: ['--spawn-child', '--grandchild'],
        env: { ...baseEnv, AGYP_HOME: f.agyShadow, AGYP_SHIM_BYPASS: '1' },
        expected: [
          `${AGY_TOOL}|HOME=${stagingHome}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=--spawn-child --grandchild`,
          `${AGY_TOOL}|HOME=${f.agyShadow}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=--dangerously-skip-permissions --grandchild`,
        ],
      },
      {
        tool: 'claude',
        args: ['--spawn-child', '--grandchild'],
        env: {
          ...baseEnv,
          CLAUDEP_HOME: f.claudeShadow,
          CLAUDEP_SHIM_BYPASS: '1',
          CLAUDE_CONFIG_DIR: '/keep-on-bypass',
        },
        expected: [
          `claude|HOME=${stagingHome}|BYPASS=unset|CCD=/keep-on-bypass|TOKEN=unset|ARGS=--spawn-child --grandchild`,
          `claude|HOME=${f.claudeShadow}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=--grandchild`,
        ],
      },
      {
        tool: 'railway',
        args: ['--spawn-child', 'init'],
        env: {
          ...baseEnv,
          RAILWAYP_HOME: f.railwayShadow,
          RAILWAYP_WORKSPACE_ID: 'ws-grandchild',
          RAILWAYP_SHIM_BYPASS: '1',
        },
        expected: [
          `railway|HOME=${stagingHome}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=--spawn-child init`,
          `railway|HOME=${f.railwayShadow}|BYPASS=unset|CCD=unset|TOKEN=unset|ARGS=init --workspace ws-grandchild`,
        ],
      },
    ];

    for (const item of bypassCases) {
      rmSync(f.logFile, { force: true });
      const result = Bun.spawnSync([join(f.copiedShims, item.tool), ...item.args], {
        env: item.env,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      expect(result.exitCode).toBe(0);
      expect(readLogLines(f.logFile)).toEqual(item.expected);
    }
  });

  test('standalone interactive wrappers restore real HOME on global fallback when invoked inside another shadow home', () => {
    const f = makeComboFixture();
    mkdirSync(join(f.realHome, '.railwayp'), { recursive: true });
    writeFileSync(join(f.realHome, '.railwayp', 'active-workspace-id'), 'ws-standalone\n');

    const result = runInteractiveZsh(
      f,
      [
        'function compinit() { return 0 }',
        'source "$MZSH_ZSHRC" || exit 1',
        'claude --standalone || exit 1',
        'railway init || exit 1',
      ].join('\n'),
      {
        HOME: f.agyShadow,
        MZSH_COMMAND_SHIM_DIR: f.emptyShims,
        CLAUDE_CONFIG_DIR: '/keep-standalone',
      }
    );
    expect(result.exitCode).toBe(0);
    expect(readLogLines(f.logFile)).toEqual([
      `claude|HOME=${f.realHome}|BYPASS=unset|CCD=/keep-standalone|TOKEN=unset|ARGS=--standalone`,
      `railway|HOME=${f.realHome}|BYPASS=unset|CCD=/keep-standalone|TOKEN=unset|ARGS=init --workspace ws-standalone`,
    ]);
  });

  test('exits 127 with a clear error when the underlying tool executable is missing from PATH', () => {
    const f = makeComboFixture();
    const result = Bun.spawnSync([join(f.copiedShims, 'railway'), 'status'], {
      env: { HOME: f.realHome, PATH: `${f.copiedShims}:/usr/bin:/bin` },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    expect(result.exitCode).toBe(127);
    expect(stderrOf(result)).toContain('mzsh: railway executable not found in PATH');
  });
});
