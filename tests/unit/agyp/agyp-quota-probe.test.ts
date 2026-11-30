import { describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgypPaths } from '../../../src/domain/agyp/agyp-paths';
import {
  AgypQuotaProbe,
  type ListeningPort,
} from '../../../src/infrastructure/agyp/agyp-quota-probe';

const preAuth = { userStatus: {} };
const signedIn = {
  userStatus: {
    email: 'person@example.com',
    cascadeModelConfigData: { clientModelConfigs: [] },
  },
};

class ScriptedProbe extends AgypQuotaProbe {
  public calls = 0;
  public lastCsrfToken: string | undefined = undefined;

  constructor(private readonly answers: readonly unknown[]) {
    super('fake-sign-in');
  }

  public override async fetchUserStatus(_port?: number, csrfToken?: string): Promise<unknown> {
    this.lastCsrfToken = csrfToken;
    const answer = this.answers[Math.min(this.calls, this.answers.length - 1)];
    this.calls += 1;
    return answer ?? null;
  }
}

class EnvCapturingProbe extends AgypQuotaProbe {
  constructor(
    binaryPath: string,
    private readonly recordFile: string
  ) {
    super(binaryPath);
  }

  protected override async awaitNewPort(): Promise<ListeningPort | null> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (existsSync(this.recordFile) && readFileSync(this.recordFile, 'utf8').includes('DONE=1')) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return null;
  }
}

describe('awaitIdentity', () => {
  test('keeps polling through answers that carry no account yet', async () => {
    const probe = new ScriptedProbe([preAuth, null, preAuth, signedIn]);
    const snapshot = await probe.awaitIdentity(1, 'spawned_probe', 10);

    expect(snapshot?.email).toBe('person@example.com');
    expect(probe.calls).toBe(4);
  });

  test('gives up only after the budget is spent', async () => {
    const probe = new ScriptedProbe([preAuth]);
    const snapshot = await probe.awaitIdentity(1, 'spawned_probe', 3);

    expect(snapshot).toBeNull();
    expect(probe.calls).toBe(3);
  });

  test('forwards csrfToken to fetchUserStatus', async () => {
    const probe = new ScriptedProbe([signedIn]);
    const snapshot = await probe.awaitIdentity(1, 'spawned_probe', 1, 'secret-csrf-token');

    expect(snapshot?.email).toBe('person@example.com');
    expect(probe.lastCsrfToken).toBe('secret-csrf-token');
  });
});

describe('readLiveQuota', () => {
  test('forwards csrfToken to fetchUserStatus', async () => {
    const probe = new ScriptedProbe([signedIn]);
    const snapshot = await probe.readLiveQuota(1234, 'live-session-token');

    expect(snapshot?.email).toBe('person@example.com');
    expect(probe.lastCsrfToken).toBe('live-session-token');
  });
});

describe('probeShadowHome', () => {
  test('passes AGYP_SHIM_BYPASS=1 and shadow HOME to the spawned binary', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'agyp-probe-bypass-'));
    try {
      const shadowHome = join(dir, 'shadow-home');
      mkdirSync(shadowHome, { recursive: true, mode: 0o700 });
      const recordFile = join(dir, 'probe-env.txt');
      const fakeBinary = join(dir, 'fake-probe-bin.sh');
      writeFileSync(
        fakeBinary,
        [
          '#!/usr/bin/env sh',
          'set -eu',
          `printf 'BYPASS=%s\\nHOME=%s\\nDONE=1\\n' "\${AGYP_SHIM_BYPASS:-}" "\${HOME:-}" > "${recordFile}"`,
        ].join('\n'),
        { encoding: 'utf8', mode: 0o755 }
      );
      chmodSync(fakeBinary, 0o755);

      const probe = new EnvCapturingProbe(fakeBinary, recordFile);
      const snapshot = await probe.probeShadowHome(shadowHome);

      expect(snapshot).toBeNull();
      const recorded = readFileSync(recordFile, 'utf8');
      expect(recorded).toContain('BYPASS=1\n');
      expect(recorded).toContain(`HOME=${shadowHome}\n`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('AgypPaths home resolution', () => {
  test('unwraps shadow home back to real home', () => {
    const originalHome = process.env.HOME;
    try {
      process.env.HOME = '/Users/testuser/.agyp/accounts/person@example.com/home';
      const paths = new AgypPaths(undefined, undefined);
      expect(paths.realHome).toBe('/Users/testuser');
      expect(paths.vaultRoot).toBe('/Users/testuser/.agyp');
      expect(paths.realKeychain).toBe('/Users/testuser/Library/Keychains/login.keychain-db');
    } finally {
      process.env.HOME = originalHome;
    }
  });

  test('respects explicit AGYP_REAL_HOME environment variable', () => {
    const originalReal = process.env.AGYP_REAL_HOME;
    try {
      process.env.AGYP_REAL_HOME = '/Custom/RealHome';
      const paths = new AgypPaths(undefined, undefined);
      expect(paths.realHome).toBe('/Custom/RealHome');
    } finally {
      if (originalReal === undefined) {
        delete process.env.AGYP_REAL_HOME;
      } else {
        process.env.AGYP_REAL_HOME = originalReal;
      }
    }
  });

  test('provides paths to Antigravity IDE globalStorage state databases', () => {
    const paths = new AgypPaths('/Users/testuser');
    expect(paths.ideStateDatabases).toEqual([
      '/Users/testuser/Library/Application Support/Antigravity/User/globalStorage/state.vscdb',
      '/Users/testuser/Library/Application Support/Antigravity/User/globalStorage/state.vscdb.backup',
      '/Users/testuser/Library/Application Support/Antigravity IDE/User/globalStorage/state.vscdb',
      '/Users/testuser/Library/Application Support/Antigravity IDE/User/globalStorage/state.vscdb.backup',
    ]);
  });
});
