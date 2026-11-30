import { afterEach, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { delimiter, join } from 'node:path';

const fixtures: string[] = [];

function fixture(): string {
  const fixtureParent = join(import.meta.dir, '.fixtures');
  mkdirSync(fixtureParent, { recursive: true });
  const root = mkdtempSync(join(fixtureParent, 'local-mzsh-'));
  fixtures.push(root);
  mkdirSync(join(root, 'home', '.config'), { recursive: true });
  return root;
}

function isolatedCheckoutEnv(root: string): NodeJS.ProcessEnv {
  const binDir = join(root, 'bin');
  mkdirSync(binDir, { recursive: true });
  symlinkSync(process.execPath, join(binDir, 'bun'));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: join(root, 'home'),
    XDG_CONFIG_HOME: join(root, 'home', '.config'),
    XDG_CACHE_HOME: join(root, 'home', '.cache'),
    PATH: [binDir, '/usr/bin', '/bin'].join(delimiter),
  };
  delete env.AGYP_REAL_HOME;
  delete env.CLAUDEP_REAL_HOME;
  delete env.RAILWAYP_REAL_HOME;
  return env;
}

afterEach(() => {
  for (const root of fixtures.splice(0)) rmSync(root, { recursive: true, force: true });
});

test('runs audit from a checkout through the supported package script', () => {
  const root = fixture();
  expect(readFileSync(join(import.meta.dir, '../..', 'package.json'), 'utf8')).toContain(
    '"mzsh": "bun run bin/run-standalone.ts"'
  );
  const result = spawnSync(process.execPath, ['run', 'mzsh', '--', 'audit', '--json'], {
    cwd: join(import.meta.dir, '../..'),
    encoding: 'utf8',
    env: isolatedCheckoutEnv(root),
  });

  expect(result.status).toBe(0);
  const jsonPayload = result.stdout.slice(result.stdout.indexOf('{'));
  expect(JSON.parse(jsonPayload)).toEqual(
    expect.objectContaining({
      version: 1,
      findings: expect.any(Array),
      roots: expect.objectContaining({ home: join(root, 'home') }),
    })
  );
}, 15_000);
