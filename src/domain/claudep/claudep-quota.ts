import type {
  ExtraUsageReading,
  QuotaSnapshot,
  QuotaSource,
  QuotaWindowReading,
} from './claudep-types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampPercentage(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function readResetString(record: Record<string, unknown>): string | null {
  const candidate = record.resets_at ?? record.reset_at ?? record.resetTime;
  return typeof candidate === 'string' && candidate.trim().length > 0 ? candidate.trim() : null;
}

function readWindow(raw: unknown, allowFractionScale = false): QuotaWindowReading | null {
  if (!isRecord(raw)) {
    return null;
  }
  const rawValue = raw.utilization ?? raw.percentage_used ?? raw.utilizationPercentage;
  if (typeof rawValue !== 'number' || !Number.isFinite(rawValue)) {
    return null;
  }
  const scaledValue =
    allowFractionScale && rawValue > 0 && rawValue <= 1 && !Number.isInteger(rawValue)
      ? rawValue * 100
      : rawValue;
  const utilizationPercentage = clampPercentage(scaledValue);
  const remainingPercentage = clampPercentage(100 - utilizationPercentage);
  return {
    remainingPercentage,
    utilizationPercentage,
    resetTime: readResetString(raw),
  };
}

function readExtraUsage(raw: unknown): ExtraUsageReading | null {
  if (!isRecord(raw)) {
    return null;
  }
  const enabled =
    typeof raw.is_enabled === 'boolean'
      ? raw.is_enabled
      : typeof raw.enabled === 'boolean'
        ? raw.enabled
        : null;
  if (enabled === null) {
    return null;
  }
  const rawUtilization = raw.utilization ?? raw.utilizationPercentage;
  const utilizationPercentage =
    typeof rawUtilization === 'number' && Number.isFinite(rawUtilization)
      ? clampPercentage(rawUtilization)
      : null;
  const rawUsed = raw.used_credits ?? raw.usedCredits;
  const usedCredits = typeof rawUsed === 'number' && Number.isFinite(rawUsed) ? rawUsed : null;
  const rawLimit = raw.monthly_limit ?? raw.monthlyLimit;
  const monthlyLimit = typeof rawLimit === 'number' && Number.isFinite(rawLimit) ? rawLimit : null;
  const currency =
    typeof raw.currency === 'string' && raw.currency.trim().length > 0 ? raw.currency.trim() : null;

  return {
    enabled,
    utilizationPercentage,
    usedCredits,
    monthlyLimit,
    currency,
  };
}

/**
 * Parses an Anthropic `/api/oauth/usage` response (or `.claude.json`
 * `cachedUsageUtilization`) into a structured `QuotaSnapshot`.
 */
export function parseOAuthUsage(
  email: string,
  payload: unknown,
  planName: string | null = null,
  source: QuotaSource = 'live_api',
  capturedAt?: string
): QuotaSnapshot | null {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail.includes('@') || !isRecord(payload)) {
    return null;
  }

  const body = isRecord(payload.utilization) ? payload.utilization : payload;

  let fiveHour = readWindow(body.five_hour ?? body.fiveHour);
  let sevenDay = readWindow(body.seven_day ?? body.sevenDay);

  if ((fiveHour === null || sevenDay === null) && Array.isArray(body.limits)) {
    for (const entry of body.limits) {
      if (!isRecord(entry)) {
        continue;
      }
      if (entry.kind === 'session' && fiveHour === null) {
        fiveHour = readWindow(entry, true);
      } else if ((entry.kind === 'weekly_all' || entry.kind === 'weekly') && sevenDay === null) {
        sevenDay = readWindow(entry, true);
      }
    }
  }

  const extraUsage = readExtraUsage(body.extra_usage ?? body.extraUsage);

  if (fiveHour === null && sevenDay === null && extraUsage === null) {
    return null;
  }

  let remainingPercentage: number | null = null;
  let resetTime: string | null = null;

  if (fiveHour !== null && sevenDay !== null) {
    remainingPercentage = Math.min(fiveHour.remainingPercentage, sevenDay.remainingPercentage);
    resetTime =
      fiveHour.remainingPercentage <= sevenDay.remainingPercentage
        ? fiveHour.resetTime
        : sevenDay.resetTime;
  } else if (fiveHour !== null) {
    remainingPercentage = fiveHour.remainingPercentage;
    resetTime = fiveHour.resetTime;
  } else if (sevenDay !== null) {
    remainingPercentage = sevenDay.remainingPercentage;
    resetTime = sevenDay.resetTime;
  }

  return {
    email: cleanEmail,
    planName: planName ?? null,
    remainingPercentage,
    resetTime,
    fiveHour,
    sevenDay,
    extraUsage,
    capturedAt: capturedAt ?? new Date().toISOString(),
    source,
  };
}

/**
 * Formats a concise human-readable plan label from `subscriptionType` and
 * `rateLimitTier` (for example `'max'` + `'default_claude_max_20x'` -> `'max 20x'`).
 */
export function formatPlanLabel(
  subscriptionType?: string | null,
  rateLimitTier?: string | null
): string | null {
  const cleanSub =
    typeof subscriptionType === 'string' && subscriptionType.trim().length > 0
      ? subscriptionType.trim().toLowerCase()
      : null;
  const cleanTier =
    typeof rateLimitTier === 'string' && rateLimitTier.trim().length > 0
      ? rateLimitTier.trim()
      : null;

  const multiplierMatch = cleanTier ? /(\d+x)/i.exec(cleanTier) : null;
  const multiplier = multiplierMatch?.[1]?.toLowerCase() ?? null;

  if (cleanSub && multiplier) {
    return `${cleanSub} ${multiplier}`;
  }
  if (cleanSub) {
    return cleanSub;
  }
  if (multiplier) {
    return multiplier;
  }
  return cleanTier;
}

/**
 * Renders a reset timestamp as a compact countdown (`'3d 15h'`, `'1h 52m'`, `'28m'`, or `'due'`).
 */
export function formatResetHint(resetTime: string | null, now?: number | Date): string {
  if (resetTime === null || resetTime.trim().length === 0) {
    return '';
  }
  const target = Date.parse(resetTime);
  if (Number.isNaN(target)) {
    return '';
  }
  const currentNow =
    typeof now === 'number' ? now : now instanceof Date ? now.getTime() : Date.now();
  const diffMinutes = Math.round((target - currentNow) / 60_000);
  if (diffMinutes <= 0) {
    return 'due';
  }
  if (diffMinutes < 60) {
    return `${diffMinutes}m`;
  }
  const totalHours = Math.floor(diffMinutes / 60);
  const minutes = diffMinutes % 60;
  if (totalHours >= 24) {
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    return hours === 0 ? `${days}d` : `${days}d ${hours}h`;
  }
  return minutes === 0 ? `${totalHours}h` : `${totalHours}h ${minutes}m`;
}
