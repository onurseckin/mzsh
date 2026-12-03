import type { ProviderDescriptor } from '../../domain/accounts/accounts-types';
import {
  ACTION_ALIASES,
  CORE_COMMAND_ALIASES,
  TIER1_PASSTHROUGH_MAP,
  findFlagSpec,
  type AccountsFlagMetadata,
  type ParsedAccountsCommand,
  type ProviderActionKind,
} from './accounts-commands';
import { resolveAccountsHelpTopic } from './accounts-help';

export type AccountsParseOutcome =
  | { readonly ok: true; readonly command: ParsedAccountsCommand }
  | { readonly ok: false; readonly message: string; readonly topic?: string };

interface ExtractedTokens {
  readonly positionals: readonly string[];
  readonly booleans: ReadonlySet<string>;
  readonly singles: ReadonlyMap<string, string>;
  readonly multi: ReadonlyMap<string, readonly string[]>;
}

function fail(message: string, topic?: string): AccountsParseOutcome {
  return { ok: false, message, ...(topic !== undefined ? { topic } : {}) };
}

function recordOptionValue(
  flag: AccountsFlagMetadata,
  val: string,
  singles: Map<string, string>,
  multi: Map<string, string[]>
): void {
  if (flag.multiValue === true) {
    const list = multi.get(flag.long) ?? [];
    list.push(val);
    multi.set(flag.long, list);
    return;
  }
  singles.set(flag.long, val);
}

function extractTokens(
  argv: readonly string[]
): { ok: true; data: ExtractedTokens } | { ok: false; message: string } {
  const positionals: string[] = [];
  const booleans = new Set<string>();
  const singles = new Map<string, string>();
  const multi = new Map<string, string[]>();

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) continue;
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith('-') || token === '-') {
      positionals.push(token);
      continue;
    }
    const isLong = token.startsWith('--');
    const eqIdx = isLong ? token.indexOf('=') : -1;
    const key = eqIdx >= 0 ? token.slice(2, eqIdx) : isLong ? token.slice(2) : token.slice(1);
    const inlineVal = eqIdx >= 0 ? token.slice(eqIdx + 1) : undefined;
    const spec = findFlagSpec(key, !isLong);
    if (spec === undefined) return { ok: false, message: `Unknown option "${token}".` };
    if (!spec.takesValue) {
      if (inlineVal !== undefined) {
        return { ok: false, message: `Flag --${key} does not take a value.` };
      }
      booleans.add(spec.long);
      continue;
    }
    const val = inlineVal ?? argv[i + 1];
    if (val === undefined) {
      return { ok: false, message: `Missing value for ${isLong ? '--' : '-'}${key}.` };
    }
    if (inlineVal === undefined) i += 1;
    recordOptionValue(spec, val, singles, multi);
  }

  return { ok: true, data: { positionals, booleans, singles, multi } };
}

function parseBundleSubcommand(
  pos: readonly string[],
  tokens: ExtractedTokens,
  json: boolean
): AccountsParseOutcome {
  const action = (pos[0] ?? 'list').toLowerCase();
  const resolved = ACTION_ALIASES[action];
  if (resolved === undefined) {
    return fail(
      `Unknown bundle action "${action}". Expected list, show, add, edit, remove, use, or global.`,
      'bundle'
    );
  }
  if (resolved === 'list') {
    if (pos.length > 1) return fail(`Unexpected argument "${pos[1]}".`, 'bundle');
  } else {
    if (pos[1] === undefined)
      return fail(`Missing bundle name for \`bundle ${resolved}\`.`, 'bundle');
    if (pos.length > 2) return fail(`Unexpected argument "${pos[2]}".`, 'bundle');
  }
  const name = resolved === 'list' ? undefined : pos[1];
  const description = tokens.singles.get('description');
  return {
    ok: true,
    command: {
      kind: 'bundle',
      action: resolved,
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      setEntries: tokens.multi.get('set') ?? [],
      removeProviders: tokens.multi.get('unset') ?? [],
      clean: tokens.booleans.has('clean'),
      global: tokens.booleans.has('global'),
      json,
    },
  };
}

function parseProfileSubcommand(
  pos: readonly string[],
  tokens: ExtractedTokens,
  json: boolean,
  fixedProvider?: string,
  topic = 'profile'
): AccountsParseOutcome {
  const actionRaw = (pos[0] ?? 'list').toLowerCase();
  const resolved = ACTION_ALIASES[actionRaw];
  const providerFlag = fixedProvider ?? tokens.singles.get('provider');

  if (resolved === undefined) {
    if (fixedProvider !== undefined && pos.length === 1) {
      return parseProfileSubcommand(['use', pos[0] ?? ''], tokens, json, fixedProvider, topic);
    }
    return fail(`Unknown profile action "${actionRaw}".`, topic);
  }

  let provider = providerFlag;
  let profile: string | undefined;
  const rest = pos.slice(1);
  const expectedMax =
    resolved === 'list' ? (provider !== undefined ? 0 : 1) : provider !== undefined ? 1 : 2;
  if (rest.length > expectedMax) {
    return fail(`Unexpected argument "${rest[expectedMax]}".`, topic);
  }
  if (provider === undefined) {
    provider = rest[0];
    profile = resolved === 'list' ? undefined : rest[1];
  } else if (resolved !== 'list') {
    profile = rest[0];
  }

  if (resolved !== 'list' && (provider === undefined || profile === undefined)) {
    return fail(`Expected <provider> and <profile> for \`profile ${resolved}\`.`, topic);
  }

  const description = tokens.singles.get('description');
  const configDir = tokens.singles.get('config-dir');
  const workspace = tokens.singles.get('workspace');
  return {
    ok: true,
    command: {
      kind: 'profile',
      action: resolved,
      ...(provider !== undefined ? { provider } : {}),
      ...(profile !== undefined ? { profile } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(configDir !== undefined ? { configDir } : {}),
      isolated: tokens.booleans.has('isolated'),
      envEntries: tokens.multi.get('env') ?? [],
      unsetEnvKeys: tokens.multi.get('unset') ?? [],
      global: tokens.booleans.has('global'),
      ...(workspace !== undefined ? { workspace } : {}),
      clearWorkspace: tokens.booleans.has('clear-workspace'),
      json,
    },
  };
}

function parseProviderSubcommand(
  pos: readonly string[],
  tokens: ExtractedTokens,
  json: boolean
): AccountsParseOutcome {
  const actionRaw = (pos[0] ?? 'list').toLowerCase();
  const mapped = ACTION_ALIASES[actionRaw];
  const resolved: ProviderActionKind | undefined =
    mapped === 'list' || mapped === 'show' || mapped === 'add' || mapped === 'remove'
      ? mapped
      : undefined;
  if (resolved === undefined) {
    return fail(`Unknown provider action "${actionRaw}".`, 'provider');
  }
  if (resolved === 'list') {
    if (pos.length > 1) return fail(`Unexpected argument "${pos[1]}".`, 'provider');
  } else {
    if (pos[1] === undefined) {
      return fail(`Missing provider ID for \`provider ${resolved}\`.`, 'provider');
    }
    if (pos.length > 2) {
      return fail(`Unexpected argument "${pos[2]}".`, 'provider');
    }
  }
  const id = resolved === 'list' ? undefined : pos[1];
  const rawVars = tokens.multi.get('env') ?? [];
  const allowedEnvVars = rawVars.flatMap((entry) =>
    entry
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
  );
  return {
    ok: true,
    command: {
      kind: 'provider',
      action: resolved,
      ...(id !== undefined ? { id } : {}),
      ...(tokens.singles.get('name') !== undefined
        ? { displayName: tokens.singles.get('name') }
        : {}),
      ...(tokens.singles.get('bin') !== undefined ? { cliBinary: tokens.singles.get('bin') } : {}),
      ...(tokens.singles.get('description') !== undefined
        ? { summary: tokens.singles.get('description') }
        : {}),
      allowedEnvVars,
      supportsConfigDir: tokens.booleans.has('isolated'),
      json,
    },
  };
}

function parseScopedQuery(
  kind: 'status' | 'list' | 'clear' | 'doctor',
  positionals: readonly string[],
  tokens: ExtractedTokens,
  json: boolean
): AccountsParseOutcome {
  const providerOpt = tokens.singles.get('provider');
  if (providerOpt !== undefined && positionals.length > 1) {
    return fail(`Unexpected argument "${positionals[1]}".`, kind);
  }
  if (positionals.length > 2) {
    return fail(`Unexpected argument "${positionals[2]}".`, kind);
  }
  const provider = providerOpt ?? positionals[1];
  if (kind === 'doctor') {
    return {
      ok: true,
      command: {
        kind: 'doctor',
        repair: tokens.booleans.has('repair'),
        ...(provider !== undefined ? { provider } : {}),
        json,
      },
    };
  }
  return { ok: true, command: { kind, ...(provider !== undefined ? { provider } : {}), json } };
}

function parseUseOrGlobal(
  mode: 'use' | 'global',
  positionals: readonly string[],
  tokens: ExtractedTokens,
  json: boolean
): AccountsParseOutcome {
  const providerFlag = tokens.singles.get('provider');
  if (providerFlag !== undefined || positionals.length === 3) {
    return parseProfileSubcommand(
      [mode, ...positionals.slice(1)],
      tokens,
      json,
      providerFlag,
      mode
    );
  }
  if (positionals.length > 3) {
    return fail(`Unexpected argument "${positionals[3]}".`, mode);
  }
  const name = positionals[1];
  if (name === undefined) {
    return fail(
      mode === 'use'
        ? 'Missing bundle or profile name for `use`.'
        : 'Missing bundle name for `global`.',
      mode
    );
  }
  return mode === 'use'
    ? {
        ok: true,
        command: {
          kind: 'useBundle',
          name,
          clean: tokens.booleans.has('clean'),
          global: tokens.booleans.has('global'),
          json,
        },
      }
    : { ok: true, command: { kind: 'globalBundle', name, json } };
}

function parseProviderShorthand(
  providerId: string,
  positionals: readonly string[],
  tokens: ExtractedTokens,
  json: boolean
): AccountsParseOutcome {
  const sub = positionals[1]?.toLowerCase();
  const subKind =
    sub === undefined || sub === 'list' || sub === 'ls'
      ? 'list'
      : sub === 'status' || sub === 'st'
        ? 'status'
        : sub === 'clear' || sub === 'unset'
          ? 'clear'
          : undefined;
  if (subKind !== undefined) {
    return positionals.length > 2
      ? fail(`Unexpected argument "${positionals[2]}".`, providerId)
      : { ok: true, command: { kind: subKind, provider: providerId, json } };
  }
  return parseProfileSubcommand(positionals.slice(1), tokens, json, providerId, providerId);
}

export function parseAccountsArgs(
  argv: readonly string[],
  resolveProvider?: (query: string) => ProviderDescriptor | undefined
): AccountsParseOutcome {
  const first = argv[0];
  if (first !== undefined && !first.startsWith('-')) {
    const tier1 = TIER1_PASSTHROUGH_MAP[first.toLowerCase()];
    if (tier1 !== undefined) {
      return { ok: true, command: { kind: 'passthrough', provider: tier1, args: argv.slice(1) } };
    }
  }

  const extracted = extractTokens(argv);
  if (!extracted.ok) {
    return fail(extracted.message);
  }
  const { positionals, booleans } = extracted.data;
  const json = booleans.has('json');
  const cmd = positionals[0]?.toLowerCase();

  if (booleans.has('help') || cmd === 'help') {
    const topic = resolveAccountsHelpTopic(positionals, cmd, booleans.has('help'), resolveProvider);
    return { ok: true, command: { kind: 'help', ...(topic !== undefined ? { topic } : {}) } };
  }
  if (cmd === undefined || cmd === 'menu') {
    return positionals.length > 1
      ? fail(`Unexpected argument "${positionals[1]}".`, cmd === 'menu' ? 'menu' : undefined)
      : { ok: true, command: { kind: 'menu', json } };
  }
  const canonical = CORE_COMMAND_ALIASES[cmd];
  if (
    canonical === 'status' ||
    canonical === 'list' ||
    canonical === 'clear' ||
    canonical === 'doctor'
  ) {
    return parseScopedQuery(canonical, positionals, extracted.data, json);
  }
  if (cmd === 'use' || cmd === 'global') {
    return parseUseOrGlobal(cmd, positionals, extracted.data, json);
  }
  if (cmd === 'bundle') return parseBundleSubcommand(positionals.slice(1), extracted.data, json);
  if (cmd === 'profile') return parseProfileSubcommand(positionals.slice(1), extracted.data, json);
  if (cmd === 'provider')
    return parseProviderSubcommand(positionals.slice(1), extracted.data, json);

  const matchedProvider = resolveProvider?.(cmd);
  if (matchedProvider !== undefined) {
    return parseProviderShorthand(matchedProvider.id, positionals, extracted.data, json);
  }

  return fail(`Unknown accounts subcommand "${positionals[0]}". Run \`mzsh accounts --help\`.`);
}
