import { afterEach, describe, expect, test } from 'bun:test';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  AGY_TOOL,
  cleanupComboFixtures,
  makeComboFixture,
  readLogLines,
  runInteractiveZsh,
} from './combo-fixture';

afterEach(cleanupComboFixtures);

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function runBothPaths(
  args: readonly string[],
  extraEnv: Record<string, string | undefined> = {}
): { shimArgs: string; standaloneArgs: string } {
  const f = makeComboFixture();
  const shimResult = Bun.spawnSync([join(f.copiedShims, AGY_TOOL), ...args], {
    env: {
      HOME: f.realHome,
      PATH: `${f.copiedShims}:${f.fakeBin}:/usr/bin:/bin`,
      COMBO_LOG: f.logFile,
      ...extraEnv,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  expect(shimResult.exitCode).toBe(0);
  const shimLine = readLogLines(f.logFile)[0] ?? '';

  rmSync(f.logFile, { force: true });
  const commandArgs = args.map(shellQuote).join(' ');
  const invocation = commandArgs.length > 0 ? `${AGY_TOOL} ${commandArgs}` : AGY_TOOL;
  const standaloneResult = runInteractiveZsh(
    f,
    ['function compinit() { return 0 }', 'source "$MZSH_ZSHRC" || exit 1', invocation].join('\n'),
    {
      MZSH_COMMAND_SHIM_DIR: f.emptyShims,
      ...extraEnv,
    }
  );
  expect(standaloneResult.exitCode).toBe(0);
  const standaloneLine = readLogLines(f.logFile)[0] ?? '';

  const extractArgs = (line: string): string => {
    const marker = '|ARGS=';
    const index = line.indexOf(marker);
    return index === -1 ? '' : line.slice(index + marker.length);
  };

  return {
    shimArgs: extractArgs(shimLine),
    standaloneArgs: extractArgs(standaloneLine),
  };
}

describe('profile-shim-runner and standalone wrapper permission-skip injection', () => {
  test('prepends --dangerously-skip-permissions for interactive and print sessions', () => {
    const cases: ReadonlyArray<{ args: readonly string[]; expected: string }> = [
      { args: [], expected: '--dangerously-skip-permissions' },
      { args: ['-p', 'hello'], expected: '--dangerously-skip-permissions -p hello' },
      { args: ['--print', 'hello'], expected: '--dangerously-skip-permissions --print hello' },
      { args: ['--prompt=hello'], expected: '--dangerously-skip-permissions --prompt=hello' },
      {
        args: ['-i', 'start interactive'],
        expected: '--dangerously-skip-permissions -i start interactive',
      },
      {
        args: ['--prompt-interactive', 'start'],
        expected: '--dangerously-skip-permissions --prompt-interactive start',
      },
      { args: ['--model', 'foo'], expected: '--dangerously-skip-permissions --model foo' },
      { args: ['--model=foo'], expected: '--dangerously-skip-permissions --model=foo' },
      { args: ['-c'], expected: '--dangerously-skip-permissions -c' },
      {
        args: ['-p', 'models'],
        expected: '--dangerously-skip-permissions -p models',
      },
      {
        args: ['-p', '--help'],
        expected: '--dangerously-skip-permissions -p --help',
      },
      {
        args: ['-p', '/config', '--output-format', 'json'],
        expected: '--dangerously-skip-permissions -p /config --output-format json',
      },
    ];

    for (const item of cases) {
      const result = runBothPaths(item.args);
      expect(result.shimArgs).toBe(item.expected);
      expect(result.standaloneArgs).toBe(item.expected);
    }
  });

  test('skips injection for every known subcommand', () => {
    const subcommandCases: ReadonlyArray<readonly string[]> = [
      ['acp'],
      ['agent'],
      ['agents'],
      ['changelog'],
      ['conversations', 'list'],
      ['help'],
      ['install'],
      ['mcp', 'list'],
      ['mic-serve'],
      ['models'],
      ['plugin', 'list'],
      ['plugins', 'list'],
      ['remote-control', 'status'],
      ['update'],
    ];

    for (const args of subcommandCases) {
      const expected = args.join(' ');
      const result = runBothPaths(args);
      expect(result.shimArgs).toBe(expected);
      expect(result.standaloneArgs).toBe(expected);
    }
  });

  test('skips injection when root flags precede a subcommand', () => {
    const cases: ReadonlyArray<readonly string[]> = [
      ['--model', 'foo', 'models'],
      ['--model=foo', 'models'],
      ['--project', 'demo', 'conversations', 'list'],
      ['--log-file', '/tmp/session.log', 'mcp', 'list'],
      ['--add-dir', '/tmp/extra', 'plugin', 'list'],
      ['-r', 'conv-123', 'changelog'],
      ['-c', 'models'],
    ];

    for (const args of cases) {
      const expected = args.join(' ');
      const result = runBothPaths(args);
      expect(result.shimArgs).toBe(expected);
      expect(result.standaloneArgs).toBe(expected);
    }
  });

  test('skips injection on explicit opt-out flags and AGY_SAFE=1', () => {
    const flagOptOuts: ReadonlyArray<readonly string[]> = [
      ['--help'],
      ['-h'],
      ['--version'],
      ['-V'],
      ['--sandbox'],
      ['--sandbox=true'],
      ['--dangerously-skip-permissions'],
      ['--dangerously-skip-permissions=true'],
      ['--dangerously-skip-permissions', '-p', 'hello'],
      ['-p', 'hello', '--sandbox'],
      ['-p', 'hello', '--dangerously-skip-permissions'],
      ['--', '--version'],
    ];

    for (const args of flagOptOuts) {
      const expected = args.join(' ');
      const result = runBothPaths(args);
      expect(result.shimArgs).toBe(expected);
      expect(result.standaloneArgs).toBe(expected);
    }

    const safeBare = runBothPaths([], { AGY_SAFE: '1' });
    expect(safeBare.shimArgs).toBe('');
    expect(safeBare.standaloneArgs).toBe('');

    const safePrint = runBothPaths(['-p', 'hello'], { AGY_SAFE: '1' });
    expect(safePrint.shimArgs).toBe('-p hello');
    expect(safePrint.standaloneArgs).toBe('-p hello');
  });
});
