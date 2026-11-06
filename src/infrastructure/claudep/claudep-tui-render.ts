import { formatResetHint } from '../../domain/claudep/claudep-quota';
import type { QuotaSnapshot } from '../../domain/claudep/claudep-types';

export interface ClaudepTuiRow {
  email: string;
  snapshot: QuotaSnapshot | null;
  liveSessionCount: number;
  isSession: boolean;
  isGlobal: boolean;
}

const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const RED = '\x1b[31m';
const DIM = '\x1b[2;37m';
const RESET = '\x1b[0m';

/** Healthy above half, tight in the middle, spent at the bottom. */
export function quotaColour(remainingPercentage: number): string {
  if (remainingPercentage >= 50) {
    return GREEN;
  }
  return remainingPercentage >= 15 ? YELLOW : RED;
}

export function formatQuotaCell(percentage: number, resetTime: string | null): string {
  const colour = quotaColour(percentage);
  const value = percentage === 0 ? 'empty' : `${percentage}%`;
  const hint = formatResetHint(resetTime);
  const reset = hint.length > 0 ? ` ${DIM}resets in ${hint}${RESET}` : '';
  return `${colour}${value.padEnd(6)}${RESET}${reset}`;
}

export function formatQuota(snapshot: QuotaSnapshot | null): string {
  if (!snapshot) {
    return `${DIM}quota unavailable${RESET}`;
  }
  const parts: string[] = [];
  if (snapshot.fiveHour !== null) {
    parts.push(
      `5h ${formatQuotaCell(snapshot.fiveHour.remainingPercentage, snapshot.fiveHour.resetTime)}`
    );
  }
  if (snapshot.sevenDay !== null) {
    parts.push(
      `7d ${formatQuotaCell(snapshot.sevenDay.remainingPercentage, snapshot.sevenDay.resetTime)}`
    );
  }
  if (parts.length === 0) {
    if (snapshot.remainingPercentage !== null) {
      parts.push(formatQuotaCell(snapshot.remainingPercentage, snapshot.resetTime));
    } else {
      return `${DIM}no metered windows${RESET}`;
    }
  }
  const plan =
    snapshot.planName && snapshot.planName.trim().length > 0
      ? ` ${DIM}[${snapshot.planName}]${RESET}`
      : '';
  const stale =
    snapshot.source === 'cache' || snapshot.source === 'claude_cache'
      ? ` ${DIM}[cached]${RESET}`
      : '';
  return `${parts.join('  ')}${plan}${stale}`;
}

export function formatScopeBadge(row: ClaudepTuiRow): string {
  const session = row.isSession ? `${GREEN}S${RESET}` : ' ';
  const global = row.isGlobal ? `${YELLOW}G${RESET}` : ' ';
  return `${session}${global}`;
}

export function formatLiveBadge(liveSessionCount: number): string {
  return liveSessionCount > 0 ? `${DIM}${liveSessionCount} running${RESET}` : '';
}

export function truncate(value: string, maxWidth: number): string {
  if (value.length <= maxWidth) {
    return value;
  }
  return `${value.slice(0, Math.max(3, maxWidth - 3))}...`;
}

export function formatScopeHeader(
  sessionAccount: string | null,
  globalAccount: string | null
): string[] {
  const sessionValue =
    sessionAccount ?? `${DIM}unset — this shell follows the global default${RESET}`;
  const globalValue = globalAccount ?? `${DIM}none${RESET}`;
  return [
    `  ${GREEN}S${RESET} this shell    ${sessionValue}`,
    `  ${YELLOW}G${RESET} global        ${globalValue} ${DIM}(Claude Desktop and unwrapped claude)${RESET}`,
  ];
}

export function formatRow(
  row: ClaudepTuiRow,
  index: number,
  selected: boolean,
  columns: number
): string {
  const cursor = selected ? `${GREEN}>${RESET} ` : '  ';
  const ordinal = index < 9 ? `${DIM}${index + 1}.${RESET} ` : '    ';
  const badge = formatScopeBadge(row);

  const emailWidth = Math.max(18, Math.min(34, columns - 40));
  const emailText = truncate(row.email, emailWidth).padEnd(emailWidth);
  const email = selected ? `\x1b[1;37m${emailText}${RESET}` : `\x1b[37m${emailText}${RESET}`;

  const live = formatLiveBadge(row.liveSessionCount);
  return `${cursor}${ordinal}${badge} ${email}  ${formatQuota(row.snapshot)}  ${live}`;
}

export const CLAUDEP_TUI_KEY_HINTS =
  '[↑/↓/j/k] move  •  [Enter] use here  •  [g] set global  •  [r] refresh  •  [n] add  •  [x] remove  •  [q] quit';
