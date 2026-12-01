import { afterEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import * as helpers from '../portable-zsh-test-helpers';

const {
  chmodSync,
  cleanupFixtures,
  createFixture,
  entrypoint,
  errorOutputOf,
  makeDirectory,
  outputOf,
  portableEnvironment,
  repositoryRoot,
  symlinkSync,
  writeFileSync,
  zshPath,
} = helpers;

const loginManifest = join(repositoryRoot, 'portable', 'zsh', 'login-manifest.zsh');

function writeExecutable(path: string, body = '#!/bin/sh\necho ok\n'): void {
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

afterEach(cleanupFixtures);

test('orders shims and runtime-paths ahead of Homebrew, and Homebrew bin, sbin, and rustup ahead of local apps', () => {
  const fixture = createFixture();
  for (const directory of [
    'home/.local/bin',
    'system',
    'shims',
    'runtime-targets/python',
    'homebrew/bin',
    'homebrew/sbin',
    'homebrew/opt/rustup/bin',
    'bun/bin',
    'cargo/bin',
  ]) {
    makeDirectory(fixture, directory);
  }
  const runtimeRoot = makeDirectory(fixture, 'runtime-paths');
  symlinkSync(join(fixture, 'runtime-targets', 'python'), join(runtimeRoot, 'python'));
  chmodSync(runtimeRoot, 0o700);

  writeExecutable(join(fixture, 'homebrew', 'bin', 'claude'));
  writeExecutable(join(fixture, 'home', '.local', 'bin', 'claude'));
  writeExecutable(join(fixture, 'homebrew', 'bin', 'uv'));
  writeExecutable(join(fixture, 'home', '.local', 'bin', 'uv'));
  writeExecutable(join(fixture, 'homebrew', 'opt', 'rustup', 'bin', 'rustup'));
  writeExecutable(join(fixture, 'cargo', 'bin', 'rustup'));

  const env = {
    ...portableEnvironment(),
    HOME: join(fixture, 'home'),
    PATH: `${join(fixture, 'system')}:/usr/bin:/bin`,
    FPATH: '',
    MZSH_ENTRYPOINT: entrypoint,
    MZSH_LOGIN_MANIFEST: loginManifest,
    MZSH_COMMAND_SHIM_DIR: join(fixture, 'shims'),
    MZSH_RUNTIME_PATHS_DIRECTORY: runtimeRoot,
    MZSH_HOMEBREW_PREFIX: join(fixture, 'homebrew'),
    BUN_INSTALL: join(fixture, 'bun'),
    NVM_DIR: '',
    CARGO_HOME: join(fixture, 'cargo'),
    ANDROID_HOME: '',
    ANDROID_SDK_ROOT: '',
    MZSH_OH_MY_ZSH_ROOT: '',
    MZSH_DOCKER_COMPLETION_DIR: '',
    MZSH_PRIVATE_ZSH: join(fixture, 'missing-private.zsh'),
  };

  const script = [
    'function compinit() { return 0 }',
    'source "$MZSH_ENTRYPOINT" || exit 1',
    'print -r -- "PATH=$PATH"',
    'print -r -- "CLAUDE=$(command -v claude)"',
    'print -r -- "UV=$(command -v uv)"',
    'print -r -- "RUSTUP=$(command -v rustup)"',
  ].join('\n');
  const interactive = Bun.spawnSync([zshPath, '-fc', script], {
    cwd: fixture,
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  });

  expect(interactive.exitCode).toBe(0);
  expect(errorOutputOf(interactive)).toBe('');
  expect(outputOf(interactive)).toContain(
    [
      `PATH=${join(fixture, 'shims')}`,
      join(runtimeRoot, 'python'),
      join(fixture, 'homebrew', 'bin'),
      join(fixture, 'homebrew', 'sbin'),
      join(fixture, 'homebrew', 'opt', 'rustup', 'bin'),
      join(fixture, 'home', '.local', 'bin'),
      join(fixture, 'bun', 'bin'),
      join(fixture, 'cargo', 'bin'),
      join(fixture, 'system'),
      '/usr/bin',
      '/bin',
    ].join(':')
  );
  expect(outputOf(interactive)).toContain(`CLAUDE=${join(fixture, 'homebrew', 'bin', 'claude')}\n`);
  expect(outputOf(interactive)).toContain(`UV=${join(fixture, 'homebrew', 'bin', 'uv')}\n`);
  expect(outputOf(interactive)).toContain(
    `RUSTUP=${join(fixture, 'homebrew', 'opt', 'rustup', 'bin', 'rustup')}\n`
  );

  const login = Bun.spawnSync(
    [zshPath, '-lc', 'source "$MZSH_LOGIN_MANIFEST" || exit 1; print -r -- "LOGIN_PATH=$PATH"'],
    {
      cwd: fixture,
      env,
      stdout: 'pipe',
      stderr: 'pipe',
    }
  );

  expect(login.exitCode).toBe(0);
  expect(errorOutputOf(login)).toBe('');
  expect(outputOf(login)).toContain(
    [
      `LOGIN_PATH=${join(fixture, 'shims')}`,
      join(runtimeRoot, 'python'),
      join(fixture, 'homebrew', 'bin'),
      join(fixture, 'homebrew', 'sbin'),
      join(fixture, 'homebrew', 'opt', 'rustup', 'bin'),
      join(fixture, 'home', '.local', 'bin'),
      join(fixture, 'bun', 'bin'),
      join(fixture, 'cargo', 'bin'),
    ].join(':')
  );
});

test('prefers Homebrew zsh plugins and powerlevel10k over custom duplicates and sources syntax highlighting before zsh-vi-mode', () => {
  const fixture = createFixture();
  makeDirectory(fixture, 'home');
  makeDirectory(fixture, 'system');
  const homebrew = makeDirectory(fixture, 'homebrew');
  const framework = makeDirectory(fixture, 'oh-my-zsh');
  const customDir = makeDirectory(fixture, 'custom');
  const logFile = join(fixture, 'load-order.log');

  makeDirectory(fixture, 'homebrew/opt/fzf-tab/share/fzf-tab');
  writeFileSync(
    join(homebrew, 'opt/fzf-tab/share/fzf-tab/fzf-tab.zsh'),
    'print -r -- "brew:fzf-tab" >> "$TEST_LOAD_LOG"\n'
  );
  makeDirectory(fixture, 'homebrew/share/zsh-you-should-use');
  writeFileSync(
    join(homebrew, 'share/zsh-you-should-use/you-should-use.plugin.zsh'),
    'print -r -- "brew:you-should-use" >> "$TEST_LOAD_LOG"\n'
  );
  makeDirectory(fixture, 'homebrew/share/zsh-autosuggestions');
  writeFileSync(
    join(homebrew, 'share/zsh-autosuggestions/zsh-autosuggestions.zsh'),
    'print -r -- "brew:zsh-autosuggestions" >> "$TEST_LOAD_LOG"\n'
  );
  makeDirectory(fixture, 'homebrew/opt/zsh-vi-mode/share/zsh-vi-mode');
  writeFileSync(
    join(homebrew, 'opt/zsh-vi-mode/share/zsh-vi-mode/zsh-vi-mode.plugin.zsh'),
    'print -r -- "brew:zsh-vi-mode" >> "$TEST_LOAD_LOG"\n'
  );
  makeDirectory(fixture, 'homebrew/share/zsh-syntax-highlighting/highlighters');
  writeFileSync(
    join(homebrew, 'share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh'),
    'print -r -- "brew:zsh-syntax-highlighting" >> "$TEST_LOAD_LOG"\n'
  );
  makeDirectory(fixture, 'homebrew/share/powerlevel10k');
  writeFileSync(
    join(homebrew, 'share/powerlevel10k/powerlevel10k.zsh-theme'),
    'print -r -- "brew:powerlevel10k" >> "$TEST_LOAD_LOG"\n'
  );

  for (const [name, entry] of [
    ['fzf-tab', 'fzf-tab.plugin.zsh'],
    ['you-should-use', 'you-should-use.plugin.zsh'],
    ['zsh-autosuggestions', 'zsh-autosuggestions.plugin.zsh'],
    ['zsh-vi-mode', 'zsh-vi-mode.plugin.zsh'],
    ['zsh-syntax-highlighting', 'zsh-syntax-highlighting.plugin.zsh'],
    ['zsh-bat', 'zsh-bat.plugin.zsh'],
  ] as const) {
    makeDirectory(fixture, `custom/plugins/${name}`);
    writeFileSync(
      join(customDir, 'plugins', name, entry),
      `print -r -- "custom:${name}" >> "$TEST_LOAD_LOG"\n`
    );
  }
  makeDirectory(fixture, 'custom/themes/powerlevel10k');
  writeFileSync(
    join(customDir, 'themes/powerlevel10k/powerlevel10k.zsh-theme'),
    'print -r -- "custom:powerlevel10k" >> "$TEST_LOAD_LOG"\n'
  );
  writeFileSync(
    join(framework, 'oh-my-zsh.sh'),
    [
      'for p in "${plugins[@]}"; do',
      '  [[ -r "$ZSH_CUSTOM/plugins/$p/$p.plugin.zsh" ]] && source "$ZSH_CUSTOM/plugins/$p/$p.plugin.zsh"',
      'done',
      '[[ -n "$ZSH_THEME" && -r "$ZSH_CUSTOM/themes/$ZSH_THEME.zsh-theme" ]] && source "$ZSH_CUSTOM/themes/$ZSH_THEME.zsh-theme"',
      'return 0',
    ].join('\n')
  );

  const script = [
    'function compinit() { return 0 }',
    'source "$MZSH_ENTRYPOINT" || exit 1',
    'print -r -- "OMZ_PLUGINS=${(j:,:)plugins}"',
    'print -r -- "BREW_PLUGINS=${(j:,:)MZSH_HOMEBREW_ZSH_PLUGINS}"',
    'print -r -- "BREW_THEME=$MZSH_HOMEBREW_ZSH_THEME"',
    'print -r -- "HL_DIR=${ZSH_HIGHLIGHT_HIGHLIGHTERS_DIR:-absent}"',
    'print -r -- "ORDER=$(tr "\\n" "," < "$TEST_LOAD_LOG")"',
  ].join('\n');
  const result = Bun.spawnSync([zshPath, '-fic', script], {
    cwd: fixture,
    env: {
      ...portableEnvironment(),
      HOME: join(fixture, 'home'),
      PATH: `${join(fixture, 'system')}:/usr/bin:/bin`,
      FPATH: '',
      XDG_CACHE_HOME: join(fixture, 'cache'),
      MZSH_ENTRYPOINT: entrypoint,
      MZSH_HOMEBREW_PREFIX: homebrew,
      MZSH_OH_MY_ZSH_ROOT: framework,
      ZSH_CUSTOM: customDir,
      TEST_LOAD_LOG: logFile,
      BUN_INSTALL: '',
      NVM_DIR: '',
      CARGO_HOME: join(fixture, 'missing-cargo'),
      ANDROID_HOME: '',
      ANDROID_SDK_ROOT: '',
      MZSH_PRIVATE_ZSH: join(fixture, 'missing-private.zsh'),
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });

  expect(result.exitCode).toBe(0);
  expect(errorOutputOf(result)).toBe('');
  expect(outputOf(result)).toContain('OMZ_PLUGINS=zsh-bat\n');
  expect(outputOf(result)).toContain(
    'BREW_PLUGINS=you-should-use,fzf-tab,zsh-autosuggestions,zsh-syntax-highlighting,zsh-vi-mode\n'
  );
  expect(outputOf(result)).toContain('BREW_THEME=powerlevel10k\n');
  expect(outputOf(result)).toContain(
    `HL_DIR=${join(homebrew, 'share', 'zsh-syntax-highlighting', 'highlighters')}\n`
  );
  expect(outputOf(result)).toContain(
    'ORDER=custom:zsh-bat,brew:you-should-use,brew:fzf-tab,brew:zsh-autosuggestions,brew:zsh-syntax-highlighting,brew:zsh-vi-mode,brew:powerlevel10k,\n'
  );
  const loadedOrder = outputOf(result);
  expect(loadedOrder.indexOf('brew:zsh-syntax-highlighting')).toBeLessThan(
    loadedOrder.indexOf('brew:zsh-vi-mode')
  );
});

test('falls back to $ZSH_CUSTOM plugins and powerlevel10k when Homebrew prefix has no Zsh packages', () => {
  const fixture = createFixture();
  makeDirectory(fixture, 'home');
  makeDirectory(fixture, 'system');
  const homebrew = makeDirectory(fixture, 'homebrew');
  const framework = makeDirectory(fixture, 'oh-my-zsh');
  const customDir = makeDirectory(fixture, 'custom');

  makeDirectory(fixture, 'custom/plugins/zsh-autosuggestions');
  writeFileSync(
    join(customDir, 'plugins/zsh-autosuggestions/zsh-autosuggestions.zsh'),
    'return 0\n'
  );
  makeDirectory(fixture, 'custom/themes/powerlevel10k');
  writeFileSync(join(customDir, 'themes/powerlevel10k/powerlevel10k.zsh-theme'), 'return 0\n');
  writeFileSync(
    join(framework, 'oh-my-zsh.sh'),
    'print -r -- "CUSTOM_ONLY_PLUGINS=${(j:,:)plugins}"\nprint -r -- "CUSTOM_ONLY_THEME=$ZSH_THEME"\n'
  );

  const script = [
    'function compinit() { return 0 }',
    'source "$MZSH_ENTRYPOINT" || exit 1',
    'print -r -- "BREW_PLUGINS_COUNT=${#MZSH_HOMEBREW_ZSH_PLUGINS[@]}"',
    'print -r -- "BREW_THEME=${MZSH_HOMEBREW_ZSH_THEME:-empty}"',
  ].join('\n');
  const result = Bun.spawnSync([zshPath, '-fic', script], {
    cwd: fixture,
    env: {
      ...portableEnvironment(),
      HOME: join(fixture, 'home'),
      PATH: `${join(fixture, 'system')}:/usr/bin:/bin`,
      FPATH: '',
      XDG_CACHE_HOME: join(fixture, 'cache'),
      MZSH_ENTRYPOINT: entrypoint,
      MZSH_HOMEBREW_PREFIX: homebrew,
      MZSH_OH_MY_ZSH_ROOT: framework,
      ZSH_CUSTOM: customDir,
      BUN_INSTALL: '',
      NVM_DIR: '',
      CARGO_HOME: join(fixture, 'missing-cargo'),
      ANDROID_HOME: '',
      ANDROID_SDK_ROOT: '',
      MZSH_PRIVATE_ZSH: join(fixture, 'missing-private.zsh'),
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });

  expect(result.exitCode).toBe(0);
  expect(errorOutputOf(result)).toBe('');
  expect(outputOf(result)).toContain('CUSTOM_ONLY_PLUGINS=zsh-autosuggestions\n');
  expect(outputOf(result)).toContain('CUSTOM_ONLY_THEME=powerlevel10k/powerlevel10k\n');
  expect(outputOf(result)).toContain('BREW_PLUGINS_COUNT=0\n');
  expect(outputOf(result)).toContain('BREW_THEME=empty\n');
});
