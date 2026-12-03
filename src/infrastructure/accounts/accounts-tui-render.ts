import type {
  AccountBundle,
  BundleDriftReport,
  ProviderDescriptor,
  ProviderScopeSummary,
} from '../../domain/accounts/accounts-types';
import type { ProviderAccountEntry } from './accounts-service-types';

export type AccountsTuiTab = 'bundles' | 'providers' | 'profiles';

export interface AccountsTuiProviderItem {
  readonly descriptor: ProviderDescriptor;
  readonly summary: ProviderScopeSummary;
  readonly accounts: readonly ProviderAccountEntry[];
}

export interface AccountsTuiModel {
  readonly activeGlobalBundle: string | null;
  readonly envBundle: string | null;
  readonly effectiveBundle: string | null;
  readonly drift: BundleDriftReport;
  readonly bundles: readonly AccountBundle[];
  readonly providers: readonly AccountsTuiProviderItem[];
  readonly notice: string | null;
}

export interface RenderAccountsTuiInput {
  readonly model: AccountsTuiModel;
  readonly tab: AccountsTuiTab;
  readonly selectedBundleIndex: number;
  readonly selectedProviderIndex: number;
  readonly selectedProfileIndex: number;
  readonly activeProviderId: string | null;
  readonly columns: number;
}

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const CYAN = '\x1b[36m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';

function truncate(text: string, maxLen: number): string {
  if (maxLen <= 3 || text.length <= maxLen) {
    return text.slice(0, Math.max(0, maxLen));
  }
  return `${text.slice(0, maxLen - 1)}~`;
}

function scopeBadges(isShell: boolean, isGlobal: boolean): string {
  return `${isShell ? `${GREEN}S${RESET}` : ' '}${isGlobal ? `${CYAN}G${RESET}` : ' '}`;
}

export function renderAccountsTuiFrame(input: RenderAccountsTuiInput): string {
  const { model, tab, columns } = input;
  const width = Math.max(50, Math.min(columns, 110));
  const lines: string[] = [];

  const bundleLabel =
    model.effectiveBundle !== null
      ? `${model.effectiveBundle}${model.drift.status === 'overridden' ? ` ${YELLOW}(overridden)${RESET}` : ''}`
      : `${DIM}(none)${RESET}`;
  lines.push(`${BOLD}mzsh accounts${RESET}  bundle: ${bundleLabel}`);

  const bundlesTabStyle =
    tab === 'bundles'
      ? `${BOLD}${CYAN}[Bundles (${model.bundles.length})]${RESET}`
      : `${DIM} Bundles (${model.bundles.length}) ${RESET}`;
  const providersTabStyle =
    tab !== 'bundles'
      ? `${BOLD}${CYAN}[Providers (${model.providers.length})]${RESET}`
      : `${DIM} Providers (${model.providers.length}) ${RESET}`;
  lines.push(`${bundlesTabStyle}  ${providersTabStyle}`);
  lines.push(DIM + '-'.repeat(width) + RESET);

  if (tab === 'bundles') {
    if (model.bundles.length === 0) {
      lines.push(
        '  No bundles defined yet. Add one with: mzsh accounts bundle add <name> -s <provider>=<account>'
      );
    } else {
      model.bundles.forEach((bundle, idx) => {
        const cursor = idx === input.selectedBundleIndex ? `${CYAN}>${RESET}` : ' ';
        const badges = scopeBadges(
          model.envBundle === bundle.name,
          model.activeGlobalBundle === bundle.name
        );
        const bindings = Object.entries(bundle.providers)
          .map(([pid, binding]) =>
            binding.workspace
              ? `${pid}=${binding.account}:${binding.workspace}`
              : `${pid}=${binding.account}`
          )
          .join('  ');
        const rowText = `${bundle.name.padEnd(16)} ${bindings}`;
        lines.push(`${cursor} ${badges} ${truncate(rowText, width - 6)}`);
      });
    }
    lines.push(DIM + '-'.repeat(width) + RESET);
    lines.push(
      `${DIM}Enter${RESET} switch shell  ${DIM}g${RESET} set global  ${DIM}c${RESET} clear shell  ${DIM}Tab${RESET} providers  ${DIM}q${RESET} quit`
    );
  } else if (tab === 'providers') {
    model.providers.forEach((item, idx) => {
      const cursor = idx === input.selectedProviderIndex ? `${CYAN}>${RESET}` : ' ';
      const badges = scopeBadges(
        item.summary.shellAccount !== null,
        item.summary.globalAccount !== null
      );
      const active =
        item.summary.effectiveAccount !== null
          ? item.summary.effectiveWorkspace
            ? `${item.summary.effectiveAccount} (${item.summary.effectiveWorkspace})`
            : item.summary.effectiveAccount
          : '(unset)';
      const cliStatus = item.summary.installed ? '' : ' [missing CLI]';
      const detail = `${item.descriptor.id.padEnd(10)} ${active.padEnd(28)} ${item.accounts.length} profile(s)${cliStatus}`;
      lines.push(`${cursor} ${badges} ${truncate(detail, width - 6)}`);
    });
    lines.push(DIM + '-'.repeat(width) + RESET);
    lines.push(
      `${DIM}Enter${RESET} open/select  ${DIM}c${RESET} clear provider shell  ${DIM}Tab${RESET} bundles  ${DIM}q${RESET} quit`
    );
  } else {
    const providerItem =
      model.providers.find((entry) => entry.descriptor.id === input.activeProviderId) ?? null;
    if (providerItem === null) {
      lines.push('  Provider not found.');
    } else {
      lines.push(
        `${BOLD}${providerItem.descriptor.displayName}${RESET} (${providerItem.descriptor.id})`
      );
      if (providerItem.accounts.length === 0) {
        lines.push(
          `  No profiles yet. Add one with: mzsh accounts profile add ${providerItem.descriptor.id} <name>`
        );
      } else {
        providerItem.accounts.forEach((acc, idx) => {
          const cursor = idx === input.selectedProfileIndex ? `${CYAN}>${RESET}` : ' ';
          const badges = scopeBadges(acc.isSession, acc.isGlobal);
          const extra = acc.detail ?? acc.configDir ?? '';
          const rowText = `${acc.label.padEnd(24)} ${extra}`.trimEnd();
          lines.push(`${cursor} ${badges} ${truncate(rowText, width - 6)}`);
        });
      }
    }
    lines.push(DIM + '-'.repeat(width) + RESET);
    lines.push(
      `${DIM}Enter${RESET} use in shell  ${DIM}g${RESET} set global  ${DIM}c${RESET} clear shell  ${DIM}Left/Esc${RESET} back  ${DIM}q${RESET} quit`
    );
  }

  if (model.notice !== null && model.notice.length > 0) {
    lines.push(`${YELLOW}${truncate(model.notice, width)}${RESET}`);
  }
  return lines.join('\n');
}
