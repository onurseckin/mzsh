import { lstatSync } from 'node:fs';
import type { ProviderDescriptor } from '../../domain/accounts/accounts-types';
import { AgypRecovery, type AccountHealth as AgypAccountHealth } from '../agyp/agyp-recovery';
import {
  ClaudepRecovery,
  type AccountHealth as ClaudepAccountHealth,
} from '../claudep/claudep-recovery';
import { ensureProfileStoragePath } from './accounts-crud';
import type { AccountsProviderBridge } from './accounts-provider-bridge';
import type { AccountsDoctorReport, ProviderDiagnostics } from './accounts-service-types';

function collectSandboxIssues(
  health: readonly (AgypAccountHealth | ClaudepAccountHealth)[]
): string[] {
  const issues: string[] = [];
  for (const item of health) {
    if (!item.hasCredential) {
      issues.push(`${item.email}: missing credential`);
    }
    if (!item.sandboxReady) {
      issues.push(`${item.email}: shadow home missing`);
    }
    if (item.staleExcludedSymlinks.length > 0) {
      issues.push(`${item.email}: stale symlinks (${item.staleExcludedSymlinks.join(', ')})`);
    }
  }
  return issues;
}

/**
 * Inspects (and optionally repairs) account vault health, Claude install &
 * desktop profile state, Railway symlinks, and isolated Tier-2/custom paths.
 */
export function inspectProviderDiagnostics(
  bridge: AccountsProviderBridge,
  descriptor: ProviderDescriptor,
  repair: boolean,
  env: NodeJS.ProcessEnv
): ProviderDiagnostics {
  const installed = bridge.isCliInstalled(descriptor.cliBinary, env);

  if (descriptor.id === 'agyp') {
    const repairs = repair ? bridge.agyp.repairAccounts() : [];
    const health = bridge.agyp.inspectAccounts();
    return {
      provider: descriptor.id,
      displayName: descriptor.displayName,
      tier: descriptor.tier,
      installed,
      ok: !AgypRecovery.needsRepair(health),
      issues: collectSandboxIssues(health),
      repairActions: repairs.map((step) => `${step.email}: ${step.action}`),
      accountCount: health.length,
    };
  }

  if (descriptor.id === 'claudep') {
    const repairs = repair ? bridge.claudep.repairAccounts() : [];
    const health = bridge.claudep.inspectAccounts();
    const envHealth = bridge.claudep.inspectEnvironment();
    const issues = collectSandboxIssues(health);
    for (const stalePath of envHealth.installDrift.staleStatePaths) {
      issues.push(`Stale native install metadata in ${stalePath}`);
    }
    const desktopStatus = envHealth.desktopProfile.status;
    if (
      desktopStatus === 'unlinked-real-dir' ||
      desktopStatus === 'dangling' ||
      desktopStatus === 'mismatched'
    ) {
      const runningHint = envHealth.desktopProfile.appRunning
        ? ' (quit Claude Desktop to allow repair)'
        : '';
      issues.push(`Claude Desktop profile state is ${desktopStatus}${runningHint}`);
    }
    return {
      provider: descriptor.id,
      displayName: descriptor.displayName,
      tier: descriptor.tier,
      installed,
      ok: !ClaudepRecovery.needsRepair(health, envHealth),
      issues,
      repairActions: repairs.map((step) => `${step.email}: ${step.action}`),
      accountCount: health.length,
    };
  }

  if (descriptor.id === 'railwayp') {
    const report = repair ? bridge.railwayp.repair() : bridge.railwayp.inspect();
    return {
      provider: descriptor.id,
      displayName: descriptor.displayName,
      tier: descriptor.tier,
      installed,
      ok: report.ok,
      issues: report.issues.map((issue) => issue.message),
      repairActions: [...report.repairs],
      accountCount: report.accounts.length,
    };
  }

  const profiles = bridge.store.listProfiles(descriptor.id);
  const registry = bridge.store.readRegistry();
  const issues: string[] = [];
  const repairActions: string[] = [];

  for (const profile of profiles) {
    if (profile.configDir !== undefined && profile.configDir.length > 0) {
      const stats = lstatSync(profile.configDir, { throwIfNoEntry: false });
      if (!stats) {
        if (repair) {
          ensureProfileStoragePath(descriptor, profile.configDir);
          repairActions.push(`${profile.id}: created ${profile.configDir}`);
        } else {
          issues.push(`${profile.id}: missing isolated config path ${profile.configDir}`);
        }
      }
    }
  }

  const globalId = registry.globalProfiles[descriptor.id];
  if (globalId !== undefined && !profiles.some((profile) => profile.id === globalId)) {
    if (repair) {
      bridge.store.setGlobalProfile(descriptor.id, null);
      repairActions.push(`Cleared dangling global profile "${globalId}"`);
    } else {
      issues.push(`Global profile "${globalId}" does not exist in ${descriptor.id}`);
    }
  }

  return {
    provider: descriptor.id,
    displayName: descriptor.displayName,
    tier: descriptor.tier,
    installed,
    ok: issues.length === 0,
    issues,
    repairActions,
    accountCount: profiles.length,
  };
}

/** Runs provider diagnostics plus bundle-reference integrity checks. */
export function runAccountsDoctor(
  bridge: AccountsProviderBridge,
  options: {
    readonly repair?: boolean;
    readonly providerQuery?: string;
    readonly env?: NodeJS.ProcessEnv;
  } = {}
): AccountsDoctorReport {
  const activeEnv = options.env ?? process.env;
  let descriptors = bridge.listDescriptors();
  if (options.providerQuery !== undefined) {
    const matched = bridge.resolveDescriptor(options.providerQuery);
    descriptors = matched !== undefined ? [matched] : [];
  }
  const providers = descriptors.map((desc) =>
    inspectProviderDiagnostics(bridge, desc, options.repair === true, activeEnv)
  );
  const bundleIssues: string[] = [];
  if (options.providerQuery === undefined) {
    for (const bundle of bridge.store.listBundles()) {
      for (const [providerId, binding] of Object.entries(bundle.providers)) {
        const desc = bridge.resolveDescriptor(providerId);
        if (desc === undefined) {
          bundleIssues.push(`Bundle "${bundle.name}": unknown provider "${providerId}"`);
          continue;
        }
        const check = bridge.verifyAccountExists(desc, binding.account, binding.workspace);
        if (!check.ok) {
          bundleIssues.push(
            `Bundle "${bundle.name}": ${desc.id} binding "${binding.account}" invalid (${check.message})`
          );
        }
      }
    }
  }
  return {
    ok: bundleIssues.length === 0 && providers.every((entry) => entry.ok),
    providers,
    bundleIssues,
  };
}
