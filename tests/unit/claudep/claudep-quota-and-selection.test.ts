import { describe, expect, test } from 'bun:test';
import {
  formatPlanLabel,
  formatResetHint,
  parseOAuthUsage,
} from '../../../src/domain/claudep/claudep-quota';
import {
  chooseBestAccount,
  decideAutoSwitch,
  DEFAULT_SWITCH_THRESHOLD,
  type AccountQuotaView,
} from '../../../src/domain/claudep/claudep-selection';

describe('parseOAuthUsage', () => {
  test('parses five_hour, seven_day, and extra_usage and selects constraining window', () => {
    const payload = {
      five_hour: {
        utilization: 25,
        resets_at: '2026-11-06T08:00:00Z',
      },
      seven_day: {
        utilization: 76,
        resets_at: '2026-11-10T12:00:00Z',
      },
      extra_usage: {
        is_enabled: true,
        utilization: 12,
        used_credits: 600,
        monthly_limit: 5000,
        currency: 'USD',
      },
    };

    const snapshot = parseOAuthUsage('Alice@Example.com', payload, 'max 20x', 'live_api');
    expect(snapshot).not.toBeNull();
    expect(snapshot?.email).toBe('alice@example.com');
    expect(snapshot?.planName).toBe('max 20x');
    expect(snapshot?.fiveHour).toEqual({
      remainingPercentage: 75,
      utilizationPercentage: 25,
      resetTime: '2026-11-06T08:00:00Z',
    });
    expect(snapshot?.sevenDay).toEqual({
      remainingPercentage: 24,
      utilizationPercentage: 76,
      resetTime: '2026-11-10T12:00:00Z',
    });
    // Constraining remainingPercentage is min(75, 24) = 24, with 7d resetTime.
    expect(snapshot?.remainingPercentage).toBe(24);
    expect(snapshot?.resetTime).toBe('2026-11-10T12:00:00Z');
    expect(snapshot?.extraUsage).toEqual({
      enabled: true,
      utilizationPercentage: 12,
      usedCredits: 600,
      monthlyLimit: 5000,
      currency: 'USD',
    });
  });

  test('picks five_hour resetTime when five_hour is the constraining window', () => {
    const snapshot = parseOAuthUsage('alice@example.com', {
      five_hour: { utilization: 90, resets_at: '2026-11-06T05:00:00Z' },
      seven_day: { utilization: 40, resets_at: '2026-11-10T12:00:00Z' },
    });
    expect(snapshot?.remainingPercentage).toBe(10);
    expect(snapshot?.resetTime).toBe('2026-11-06T05:00:00Z');
  });

  test('unwraps .claude.json cachedUsageUtilization.utilization envelope', () => {
    const cachedEnvelope = {
      utilization: {
        five_hour: { utilization: 30, resets_at: '2026-11-06T06:00:00Z' },
        seven_day: { utilization: 50, resets_at: '2026-11-09T00:00:00Z' },
      },
      timestamp: 1762390000000,
    };

    const snapshot = parseOAuthUsage('bob@example.com', cachedEnvelope, 'team 5x', 'claude_cache');
    expect(snapshot?.source).toBe('claude_cache');
    expect(snapshot?.fiveHour?.remainingPercentage).toBe(70);
    expect(snapshot?.sevenDay?.remainingPercentage).toBe(50);
    expect(snapshot?.remainingPercentage).toBe(50);
  });

  test('falls back to limits[] array (session and weekly_all) including fractional utilization', () => {
    const payload = {
      limits: [
        { kind: 'session', utilization: 0.2, reset_at: '2026-11-06T07:00:00Z' },
        { kind: 'weekly_all', percentage_used: 65, reset_at: '2026-11-11T00:00:00Z' },
      ],
    };

    const snapshot = parseOAuthUsage('alice@example.com', payload);
    expect(snapshot?.fiveHour?.remainingPercentage).toBe(80);
    expect(snapshot?.sevenDay?.remainingPercentage).toBe(35);
    expect(snapshot?.remainingPercentage).toBe(35);
    expect(snapshot?.resetTime).toBe('2026-11-11T00:00:00Z');
  });

  test('returns null for invalid email or empty payload', () => {
    expect(parseOAuthUsage('invalid-email', { five_hour: { utilization: 10 } })).toBeNull();
    expect(parseOAuthUsage('alice@example.com', {})).toBeNull();
    expect(parseOAuthUsage('alice@example.com', null)).toBeNull();
  });
});

describe('formatPlanLabel and formatResetHint', () => {
  test('formats subscriptionType and rateLimitTier into human-readable labels', () => {
    expect(formatPlanLabel('max', 'default_claude_max_20x')).toBe('max 20x');
    expect(formatPlanLabel('team', 'default_claude_max_5x')).toBe('team 5x');
    expect(formatPlanLabel('pro', null)).toBe('pro');
    expect(formatPlanLabel(null, 'default_claude_max_20x')).toBe('20x');
    expect(formatPlanLabel(null, null)).toBeNull();
  });

  test('formats reset countdown across due, minutes, hours, and days', () => {
    const now = new Date('2026-09-06T15:12:00Z');
    expect(formatResetHint('2026-09-06T15:00:00Z', now)).toBe('due');
    expect(formatResetHint('2026-09-06T15:40:00Z', now)).toBe('28m');
    expect(formatResetHint('2026-09-06T17:04:00Z', now)).toBe('1h 52m');
    expect(formatResetHint('2026-09-10T06:12:00Z', now)).toBe('3d 15h');
    expect(formatResetHint(null, now)).toBe('');
  });
});

describe('chooseBestAccount and decideAutoSwitch', () => {
  test('picks highest remainingPercentage and tie-breaks on fiveHourRemaining then sevenDayRemaining', () => {
    const candidates: AccountQuotaView[] = [
      {
        email: 'alice@example.com',
        remainingPercentage: 50,
        fiveHourRemaining: 60,
        sevenDayRemaining: 50,
      },
      {
        email: 'bob@example.com',
        remainingPercentage: 50,
        fiveHourRemaining: 85,
        sevenDayRemaining: 50,
      },
      {
        email: 'work@example.com',
        remainingPercentage: 50,
        fiveHourRemaining: 85,
        sevenDayRemaining: 90,
      },
    ];
    expect(chooseBestAccount(candidates)?.email).toBe('work@example.com');
  });

  test('honors minimumPercentage and ignores null readings', () => {
    const candidates: AccountQuotaView[] = [
      { email: 'alice@example.com', remainingPercentage: 20 },
      { email: 'bob@example.com', remainingPercentage: null },
    ];
    expect(chooseBestAccount(candidates)?.email).toBe('alice@example.com');
    expect(chooseBestAccount(candidates, 50)).toBeNull();
  });

  test('decideAutoSwitch switches when below threshold and reports stuck when no better option exists', () => {
    expect(DEFAULT_SWITCH_THRESHOLD).toBe(15);
    const views: AccountQuotaView[] = [
      { email: 'alice@example.com', remainingPercentage: 8 },
      { email: 'bob@example.com', remainingPercentage: 72 },
    ];
    expect(decideAutoSwitch('alice@example.com', views, 15)).toMatchObject({
      switched: true,
      from: 'alice@example.com',
      to: 'bob@example.com',
    });
    expect(decideAutoSwitch('bob@example.com', views, 15)).toMatchObject({
      switched: false,
      stuck: false,
    });
    expect(
      decideAutoSwitch(
        'alice@example.com',
        [{ email: 'alice@example.com', remainingPercentage: 5 }],
        15
      )
    ).toMatchObject({
      switched: false,
      stuck: true,
    });
  });
});
