import type {
  AccountBundle,
  CustomProviderDefinition,
  ManagedToolProfile,
  ProviderDescriptor,
} from '../../domain/accounts/accounts-types';
import type {
  AccountsDoctorReport,
  AccountsListReport,
  AccountsStatusReport,
} from '../../infrastructure/accounts/accounts-service-types';
import { PROFILE_EXIT_CODES, type CommandOutcome } from '../profile-switcher/outcome-envelope';

export function failureOutcome(
  message: string,
  exitCode: number = PROFILE_EXIT_CODES.FAILURE
): CommandOutcome {
  return { exitCode, error: message, json: { error: message } };
}

export function formatStatusOutcome(report: AccountsStatusReport): CommandOutcome {
  const lines: string[] = [
    `active bundle     ${report.effectiveBundle ?? '(none)'}${
      report.envBundle !== null ? ' (shell)' : report.activeGlobalBundle !== null ? ' (global)' : ''
    }`,
    `global bundle     ${report.activeGlobalBundle ?? '(none)'}`,
  ];
  if (report.drift.status === 'overridden') {
    const details = report.drift.overrides
      .map(
        (item) =>
          `${item.provider}: expected ${item.expectedAccount}, got ${item.actualAccount ?? '(unset)'}`
      )
      .join('; ');
    lines.push(`bundle drift      overridden (${details})`);
  } else if (report.drift.status === 'missing-bundle') {
    lines.push(`bundle drift      missing bundle definition "${report.drift.activeBundle}"`);
  }

  lines.push(
    '',
    'provider   tier    cli       shell                     global                    accounts'
  );
  for (const item of report.providers) {
    const shell =
      item.shellWorkspace !== undefined &&
      item.shellWorkspace !== null &&
      item.shellAccount !== null
        ? `${item.shellAccount}:${item.shellWorkspace}`
        : (item.shellAccount ?? '-');
    const global =
      item.globalWorkspace !== undefined &&
      item.globalWorkspace !== null &&
      item.globalAccount !== null
        ? `${item.globalAccount}:${item.globalWorkspace}`
        : (item.globalAccount ?? '-');
    const cli = item.installed ? 'installed' : 'missing';
    lines.push(
      `${item.provider.padEnd(10)} ${item.tier.padEnd(7)} ${cli.padEnd(9)} ${shell.slice(0, 25).padEnd(25)} ${global.slice(0, 25).padEnd(25)} ${item.accountCount}`
    );
  }

  return {
    exitCode: PROFILE_EXIT_CODES.OK,
    text: lines.join('\n'),
    json: { ...report },
  };
}

export function formatListOutcome(report: AccountsListReport): CommandOutcome {
  const lines: string[] = ['bundles'];
  if (report.bundles.length === 0) {
    lines.push('  (none)');
  } else {
    for (const bundle of report.bundles) {
      const bindings = Object.entries(bundle.providers)
        .map(([pid, b]) =>
          b.workspace ? `${pid}=${b.account}:${b.workspace}` : `${pid}=${b.account}`
        )
        .join(', ');
      lines.push(`  ${bundle.name.padEnd(16)} ${bindings}`);
    }
  }

  lines.push('', 'providers');
  for (const entry of report.providers) {
    const cliNote = entry.installed ? '' : ' [missing CLI]';
    lines.push(`  ${entry.descriptor.id} (${entry.descriptor.tier})${cliNote}`);
    if (entry.accounts.length === 0) {
      lines.push('    (none)');
      continue;
    }
    for (const acc of entry.accounts) {
      const badges = `${acc.isSession ? 'S' : ' '}${acc.isGlobal ? 'G' : ' '}`;
      const extra = acc.detail ?? (acc.configDir !== undefined ? acc.configDir : '');
      lines.push(`    ${badges} ${acc.label.padEnd(26)} ${extra}`.trimEnd());
    }
  }

  return {
    exitCode: PROFILE_EXIT_CODES.OK,
    text: lines.join('\n'),
    json: {
      bundles: report.bundles,
      providers: report.providers.map((item) => ({
        id: item.descriptor.id,
        tier: item.descriptor.tier,
        installed: item.installed,
        accounts: item.accounts,
      })),
    },
  };
}

export function formatBundleDetailOutcome(bundle: AccountBundle): CommandOutcome {
  const lines = [
    `bundle       ${bundle.name}`,
    ...(bundle.description !== undefined ? [`description  ${bundle.description}`] : []),
    'bindings',
    ...Object.entries(bundle.providers).map(
      ([pid, b]) =>
        `  ${pid.padEnd(12)} ${b.workspace ? `${b.account} (workspace: ${b.workspace})` : b.account}`
    ),
  ];
  return { exitCode: PROFILE_EXIT_CODES.OK, text: lines.join('\n'), json: { bundle } };
}

export function formatProfileDetailOutcome(
  profile: ManagedToolProfile,
  isGlobal: boolean
): CommandOutcome {
  const lines = [
    `provider     ${profile.provider}`,
    `profile      ${profile.id}${isGlobal ? ' (global)' : ''}`,
    ...(profile.description !== undefined ? [`description  ${profile.description}`] : []),
    ...(profile.configDir !== undefined ? [`configPath   ${profile.configDir}`] : []),
    'env',
    ...(Object.keys(profile.env).length === 0
      ? ['  (none)']
      : Object.entries(profile.env).map(([k, v]) => `  ${k}=${v}`)),
  ];
  return { exitCode: PROFILE_EXIT_CODES.OK, text: lines.join('\n'), json: { profile, isGlobal } };
}

export function formatProvidersListOutcome(
  descriptors: readonly ProviderDescriptor[]
): CommandOutcome {
  const lines = [
    'provider   tier    cli       configDir   summary',
    ...descriptors.map(
      (desc) =>
        `${desc.id.padEnd(10)} ${desc.tier.padEnd(7)} ${desc.cliBinary.padEnd(9)} ${String(desc.supportsConfigDir).padEnd(11)} ${desc.summary}`
    ),
  ];
  return {
    exitCode: PROFILE_EXIT_CODES.OK,
    text: lines.join('\n'),
    json: { providers: descriptors },
  };
}

export function formatProviderShowOutcome(
  descriptor: ProviderDescriptor,
  installed: boolean,
  customDef?: CustomProviderDefinition
): CommandOutcome {
  const lines = [
    `id                ${descriptor.id}`,
    `tier              ${descriptor.tier}`,
    `displayName       ${descriptor.displayName}`,
    `cliBinary         ${descriptor.cliBinary} (${installed ? 'installed' : 'not found on PATH'})`,
    `primaryEnvVar     ${descriptor.primaryEnvVar}`,
    `allowedEnvVars    ${descriptor.allowedEnvVars.join(', ')}`,
    `supportsConfigDir ${descriptor.supportsConfigDir}`,
    ...(descriptor.configDirEnvVar !== undefined
      ? [`configDirEnvVar   ${descriptor.configDirEnvVar}`]
      : []),
    ...(customDef !== undefined ? [`createdAt         ${customDef.createdAt}`] : []),
  ];
  return {
    exitCode: PROFILE_EXIT_CODES.OK,
    text: lines.join('\n'),
    json: { provider: descriptor, installed, customDefinition: customDef ?? null },
  };
}

export function formatDoctorOutcome(report: AccountsDoctorReport): CommandOutcome {
  const lines: string[] = [];
  for (const item of report.providers) {
    const state = item.ok ? 'ok' : 'needs attention';
    lines.push(
      `${item.provider.padEnd(10)} [${item.tier}] ${state} (${item.accountCount} account(s))`
    );
    for (const issue of item.issues) {
      lines.push(`  ! ${issue}`);
    }
    for (const action of item.repairActions) {
      lines.push(`  + repaired: ${action}`);
    }
  }
  if (report.bundleIssues.length > 0) {
    lines.push('', 'bundle issues');
    for (const issue of report.bundleIssues) {
      lines.push(`  ! ${issue}`);
    }
  }
  return {
    exitCode: report.ok ? PROFILE_EXIT_CODES.OK : PROFILE_EXIT_CODES.FAILURE,
    text: lines.join('\n'),
    json: { ...report },
  };
}
