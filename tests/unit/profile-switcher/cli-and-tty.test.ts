import { describe, expect, test } from 'bun:test';
import { Readable, Writable } from 'node:stream';
import {
  findProfileCommand,
  PROFILE_HELP_OPTION,
  PROFILE_JSON_OPTION,
  profileCommandNames,
  type ProfileCommandSpec,
} from '../../../src/cli/profile-switcher/cli-spec';
import {
  parseProfileArguments,
  readNumericFlag,
  readStringFlag,
} from '../../../src/cli/profile-switcher/argument-parser';
import {
  renderProfileCommandHelp,
  renderProfileOverviewHelp,
} from '../../../src/cli/profile-switcher/help-renderer';
import {
  emitCommandOutcome,
  PROFILE_EXIT_CODES,
  renderJsonEnvelope,
} from '../../../src/cli/profile-switcher/outcome-envelope';
import {
  decodeTtyKey,
  decodeTtyKeys,
  isTtyAvailable,
  openControllingTty,
  runTtyMenu,
  type DecodedTtyKey,
  type TtyMenuIo,
} from '../../../src/infrastructure/profile-switcher/tty-menu';
import { openInteractiveTerminal } from '../../../src/infrastructure/profile-switcher/terminal-stdio';

const COMMANDS: readonly ProfileCommandSpec[] = [
  {
    name: 'use',
    aliases: ['switch'],
    summary: 'Bind a profile to this shell.',
    argument: { name: 'profile', required: true, summary: 'Profile name or prefix.' },
    options: [
      { flag: '--workspace', alias: '-w', argument: '<workspace>', summary: 'Optional workspace.' },
      PROFILE_JSON_OPTION,
      PROFILE_HELP_OPTION,
    ],
    examples: ['toolp use work', 'toolp use work --workspace prod'],
  },
  {
    name: 'logout',
    aliases: ['rm'],
    summary: 'Remove a profile.',
    argument: { name: 'account', required: true, summary: 'Account to remove.' },
    options: [PROFILE_JSON_OPTION, PROFILE_HELP_OPTION],
    examples: ['toolp logout work'],
    mutates: true,
  },
  {
    name: 'doctor',
    aliases: [],
    summary: 'Inspect vault health.',
    options: [PROFILE_JSON_OPTION, PROFILE_HELP_OPTION],
    examples: ['toolp doctor'],
  },
  {
    name: 'menu',
    aliases: [],
    summary: 'Open interactive menu.',
    options: [PROFILE_HELP_OPTION],
    examples: ['toolp'],
  },
];

class FakeInput extends Readable {
  public isTTY = true;
  public rawMode = false;

  override _read(): void {}

  public setRawMode(mode: boolean): this {
    this.rawMode = mode;
    return this;
  }

  public send(text: string): void {
    this.push(Buffer.from(text));
  }
}

class FakeOutput extends Writable {
  public isTTY = true;
  public columns = 90;
  public rows = 30;
  public chunks: string[] = [];

  override _write(chunk: unknown, _encoding: BufferEncoding, callback: () => void): void {
    this.chunks.push(String(chunk));
    callback();
  }

  public output(): string {
    return this.chunks.join('');
  }
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

describe('profile-switcher CLI spec, parser, help, and outcome envelope', () => {
  const resolveDefault = (token: string | undefined): ProfileCommandSpec | undefined =>
    token === undefined || token.startsWith('-')
      ? findProfileCommand(COMMANDS, 'menu')
      : findProfileCommand(COMMANDS, 'use');
  const parse = (argv: readonly string[]) =>
    parseProfileArguments(argv, { appName: 'toolp', commands: COMMANDS, resolveDefault });
  const parseStrict = (argv: readonly string[]) =>
    parseProfileArguments(argv, { appName: 'toolp', commands: COMMANDS });

  test('finds commands, parses flags, inline values, help, -- separator, and flag readers', () => {
    expect(findProfileCommand(COMMANDS, 'SWITCH')?.name).toBe('use');
    expect(profileCommandNames(COMMANDS)).toContain('rm');

    const bare = parse(['work', '-w', 'prod', '--json']);
    expect(bare.ok).toBeTrue();
    if (bare.ok) {
      expect(bare.parsed.command.name).toBe('use');
      expect(bare.parsed.argument).toBe('work');
      expect(bare.parsed.flags.get('--workspace')).toBe('prod');
      expect(bare.parsed.flags.get('--json')).toBe(true);
    }

    const inline = parse(['use', 'work', '--workspace=staging']);
    expect(inline.ok).toBeTrue();
    if (inline.ok) {
      expect(readStringFlag(inline.parsed.flags, '--workspace')).toEqual({ value: 'staging' });
    }

    const helpReq = parseStrict(['use', '-h']);
    expect(helpReq.ok && helpReq.parsed.wantsHelp).toBeTrue();

    const dashed = parseStrict(['use', '--', '-weird-profile']);
    expect(dashed.ok && dashed.parsed.argument).toBe('-weird-profile');

    expect(readStringFlag(new Map([['--workspace', '  ']]), '--workspace').error).toBeDefined();
    expect(readNumericFlag(new Map([['--min', '25']]), '--min')).toEqual({ value: 25 });
    expect(readNumericFlag(new Map([['--min', '']]), '--min').error).toBeDefined();
    expect(readNumericFlag(new Map([['--min', '120']]), '--min').error).toBeDefined();
    expect(
      readNumericFlag(new Map([['--limit', '5']]), '--limit', { min: 1, max: 10, label: 'number' })
    ).toEqual({ value: 5 });
  });

  test('rejects unknown flags, missing or invalid values, wrong arity, and suggests commands', () => {
    const unknownFlag = parseStrict(['doctor', '--bogus']);
    expect(unknownFlag.ok).toBeFalse();
    if (!unknownFlag.ok) {
      expect(unknownFlag.failure.usageError).toContain('--bogus');
      expect(unknownFlag.failure.command?.name).toBe('doctor');
    }

    expect(parseStrict(['use', 'work', '--workspace']).ok).toBeFalse();
    expect(parseStrict(['use', 'work', '--workspace', '--json']).ok).toBeFalse();
    expect(parseStrict(['doctor', '--json=true']).ok).toBeFalse();
    expect(parseStrict(['doctor', 'extra']).ok).toBeFalse();

    const missingRequired = parseStrict(['logout']);
    expect(missingRequired.ok).toBeFalse();
    if (!missingRequired.ok) {
      expect(missingRequired.failure.usageError).toContain('needs an account');
    }

    const unknownCmd = parseStrict(['doct']);
    expect(unknownCmd.ok).toBeFalse();
    if (!unknownCmd.ok) {
      expect(unknownCmd.failure.usageError).toContain('Did you mean `toolp doctor`?');
    }
  });

  test('renders command/overview help and emits JSON/text outcomes', () => {
    const logoutHelp = renderProfileCommandHelp('toolp', COMMANDS[1]!);
    expect(logoutHelp).toContain('toolp logout <account> [options]');
    expect(logoutHelp).toContain('Aliases: rm');
    expect(logoutHelp).toContain('This command changes stored state.');

    const overview = renderProfileOverviewHelp({
      appName: 'toolp',
      tagline: 'Tool profile manager',
      usageLines: ['toolp', 'toolp <command> [options]'],
      commands: COMMANDS,
      scopes: [{ label: 'this shell', summary: 'TOOLP_PROFILE env var.' }],
      exitCodes: [{ label: '0', summary: 'success' }],
      environment: [{ label: 'TOOLP_NO_TUI', summary: 'Disable menu.' }],
    });
    expect(overview).toContain('toolp - Tool profile manager');
    expect(overview).toContain('Scopes:');
    expect(overview).toContain('Exit codes:');
    expect(overview).toContain('Environment:');

    const rawJson = renderJsonEnvelope('use', {
      exitCode: PROFILE_EXIT_CODES.OK,
      shell: 'export TOOLP_PROFILE=work',
      note: 'Switched to work.',
      json: { profile: 'work' },
    });
    expect(JSON.parse(rawJson)).toEqual({
      ok: true,
      command: 'use',
      profile: 'work',
      note: 'Switched to work.',
    });

    const jsonOut: string[] = [];
    const jsonErr: string[] = [];
    expect(
      emitCommandOutcome(
        'use',
        { exitCode: PROFILE_EXIT_CODES.FAILURE, error: 'Missing profile.' },
        true,
        { stdout: (line) => jsonOut.push(line), stderr: (line) => jsonErr.push(line) }
      )
    ).toBe(1);
    expect(jsonErr).toEqual([]);
    expect(JSON.parse(jsonOut[0]!)).toEqual({
      ok: false,
      command: 'use',
      error: 'Missing profile.',
    });

    const textOut: string[] = [];
    const textErr: string[] = [];
    expect(
      emitCommandOutcome(
        'use',
        { exitCode: 0, shell: 'export TOOLP_PROFILE=work', text: 'ignored', note: 'Switched.' },
        false,
        { stdout: (line) => textOut.push(line), stderr: (line) => textErr.push(line) }
      )
    ).toBe(0);
    expect(textOut).toEqual(['export TOOLP_PROFILE=work']);
    expect(textErr).toEqual(['Switched.']);
  });
});

describe('profile-switcher TTY menu and terminal stdio', () => {
  test('decodes navigation, action, control, printable keys, and ignores mouse events', () => {
    expect(decodeTtyKey('\x1b[A').kind).toBe('up');
    expect(decodeTtyKey('\x1bOA').kind).toBe('up');
    expect(decodeTtyKey('k').kind).toBe('up');
    expect(decodeTtyKey('\x1b[B').kind).toBe('down');
    expect(decodeTtyKey('j').kind).toBe('down');
    expect(decodeTtyKey('\x1b[C').kind).toBe('right');
    expect(decodeTtyKey('\x1b[D').kind).toBe('left');
    expect(decodeTtyKey('\r').kind).toBe('enter');
    expect(decodeTtyKey('\x1b').kind).toBe('escape');
    expect(decodeTtyKey('\x03').kind).toBe('ctrl-c');
    expect(decodeTtyKey('w')).toEqual({ kind: 'char', char: 'w', raw: 'w' });
    expect(decodeTtyKeys(Buffer.from('\x1b[Bj\r')).map((entry) => entry.kind)).toEqual([
      'down',
      'down',
      'enter',
    ]);
    expect(decodeTtyKeys(Buffer.from('\x1b[<0;12;5M'))).toEqual([]);
  });

  test('checks TTY availability and opens controlling TTY via injectable hooks', () => {
    const fakeInput = new FakeInput();
    const fakeOutput = new FakeOutput();
    fakeInput.isTTY = false;
    fakeOutput.isTTY = false;

    expect(
      isTtyAvailable({ stdin: fakeInput, stdout: fakeOutput, exists: () => false })
    ).toBeFalse();
    expect(
      openControllingTty({ stdin: fakeInput, stdout: fakeOutput, exists: () => false })
    ).toBeNull();

    let openedPath = '';
    const ttyIo = openControllingTty({
      stdin: fakeInput,
      stdout: fakeOutput,
      ttyPath: '/fake/tty',
      exists: (path) => path === '/fake/tty',
      openTtyStreams: (path) => {
        openedPath = path;
        return { input: fakeInput, output: fakeOutput, close: () => {} };
      },
    });
    expect(openedPath).toBe('/fake/tty');
    expect(ttyIo).not.toBeNull();
  });

  test('runTtyMenu handles navigation, resize, restore on finish, and Ctrl-C cancel', async () => {
    const input = new FakeInput();
    const output = new FakeOutput();
    let closeCalls = 0;
    const io: TtyMenuIo = { input, output, close: () => (closeCalls += 1) };
    const items = ['alpha', 'beta', 'gamma'];
    let selected = 0;
    const seenKeys: DecodedTtyKey[] = [];

    const run = runTtyMenu<string | null>({
      io,
      render: (ctx) => `cols=${ctx.columns} item=${items[selected]}`,
      onKey: (key, ctx) => {
        seenKeys.push(key);
        if (key.kind === 'down') {
          selected = (selected + 1) % items.length;
          ctx.redraw();
        } else if (key.kind === 'enter') {
          ctx.finish(items[selected] ?? null);
        }
      },
      onCancel: () => null,
    });

    await tick();
    expect(input.rawMode).toBeTrue();
    expect(output.output()).toContain('\x1b[?1049h\x1b[?25l');
    expect(output.output()).toContain('cols=90 item=alpha');

    output.columns = 120;
    output.emit('resize');
    await tick();
    expect(output.output()).toContain('cols=120 item=alpha');

    input.send('j');
    await tick();
    expect(output.output()).toContain('cols=120 item=beta');

    input.send('\r');
    expect(await run).toBe('beta');
    expect(seenKeys.map((entry) => entry.kind)).toEqual(['down', 'enter']);
    expect(input.rawMode).toBeFalse();
    expect(closeCalls).toBe(1);
    expect(output.output()).toContain('\x1b[?25h\x1b[?1049l\x1b[0m');

    const cancelInput = new FakeInput();
    const cancelOutput = new FakeOutput();
    let cancelCloses = 0;
    const cancelRun = runTtyMenu<string>({
      io: { input: cancelInput, output: cancelOutput, close: () => (cancelCloses += 1) },
      render: () => 'menu',
      onKey: () => {},
      onCancel: () => 'cancelled',
    });
    await tick();
    cancelInput.send('\x03');
    expect(await cancelRun).toBe('cancelled');
    expect(cancelCloses).toBe(1);
  });

  test('openInteractiveTerminal opens controlling tty fds when piped and cleans up on error', () => {
    const inherited = openInteractiveTerminal({ stdinIsTty: true, stdoutIsTty: true });
    expect(inherited.stdio).toBe('inherit');
    expect(inherited.usesControllingTty).toBeFalse();

    const closedFds: number[] = [];
    const openedCalls: Array<{ path: string; flags: string }> = [];
    const handle = openInteractiveTerminal({
      ttyPath: '/fake/tty',
      stdinIsTty: true,
      stdoutIsTty: false,
      exists: () => true,
      openFd: (path, flags) => {
        openedCalls.push({ path, flags });
        return 42;
      },
      closeFd: (fd) => closedFds.push(fd),
    });
    expect(handle.usesControllingTty).toBeTrue();
    expect(handle.stdio).toEqual(['inherit', 42, 'inherit']);
    expect(openedCalls).toEqual([{ path: '/fake/tty', flags: 'w' }]);

    handle.close();
    handle.close();
    expect(closedFds).toEqual([42]);

    const failedClosed: number[] = [];
    const fallback = openInteractiveTerminal({
      ttyPath: '/fake/tty',
      stdinIsTty: false,
      stdoutIsTty: false,
      exists: () => true,
      openFd: (_path, flags) => {
        if (flags === 'r') return 11;
        throw new Error('EACCES');
      },
      closeFd: (fd) => failedClosed.push(fd),
    });
    expect(fallback.stdio).toBe('inherit');
    expect(fallback.usesControllingTty).toBeFalse();
    expect(failedClosed).toEqual([11]);
  });
});
