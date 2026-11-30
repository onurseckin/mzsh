export type MatchTier = 'exact' | 'prefix' | 'substring';

export type QueryMatchFailureReason = 'empty' | 'ambiguous' | 'not_found';

export type QueryMatchResult<T> =
  | { readonly ok: true; readonly item: T; readonly tier: MatchTier }
  | {
      readonly ok: false;
      readonly reason: QueryMatchFailureReason;
      readonly candidates: readonly T[];
      readonly error: string;
    };

export type QueryKeySelector<T> = (item: T) => string | readonly string[];

export interface QueryMatchOptions<T> {
  readonly entityName?: string;
  readonly notFoundLocation?: string;
  readonly describe?: (item: T) => string;
}

function rawKeysOf<T>(item: T, selectKeys: QueryKeySelector<T>): readonly string[] {
  const raw = selectKeys(item);
  const values = typeof raw === 'string' ? [raw] : raw;
  return values.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
}

function normalizedKeysOf<T>(item: T, selectKeys: QueryKeySelector<T>): readonly string[] {
  return rawKeysOf(item, selectKeys).map((entry) => entry.toLowerCase());
}

function capitalize(value: string): string {
  return value.length === 0 ? value : `${value[0]!.toUpperCase()}${value.slice(1)}`;
}

function labelFor<T>(
  item: T,
  selectKeys: QueryKeySelector<T>,
  describe?: (item: T) => string
): string {
  if (describe !== undefined) {
    return describe(item);
  }
  return rawKeysOf(item, selectKeys)[0] ?? '';
}

export function matchByQuery<T>(
  items: readonly T[],
  query: string,
  selectKeys: QueryKeySelector<T>,
  options: QueryMatchOptions<T> = {}
): QueryMatchResult<T> {
  const entityName = options.entityName ?? 'profile';
  const cleanQuery = query.trim().toLowerCase();

  if (cleanQuery.length === 0) {
    return {
      ok: false,
      reason: 'empty',
      candidates: [],
      error: `Empty ${entityName} query specified.`,
    };
  }

  const keyed = items.map((item) => ({
    item,
    keys: normalizedKeysOf(item, selectKeys),
  }));

  const exactMatches = keyed
    .filter((entry) => entry.keys.some((key) => key === cleanQuery))
    .map((entry) => entry.item);
  if (exactMatches.length === 1 && exactMatches[0] !== undefined) {
    return { ok: true, item: exactMatches[0], tier: 'exact' };
  }
  if (exactMatches.length > 1) {
    const candidates = exactMatches
      .map((item) => labelFor(item, selectKeys, options.describe))
      .join(', ');
    return {
      ok: false,
      reason: 'ambiguous',
      candidates: exactMatches,
      error: `Ambiguous ${entityName} query "${query}". Multiple matches found: ${candidates}`,
    };
  }

  const prefixMatches = keyed
    .filter((entry) => entry.keys.some((key) => key.startsWith(cleanQuery)))
    .map((entry) => entry.item);
  if (prefixMatches.length === 1 && prefixMatches[0] !== undefined) {
    return { ok: true, item: prefixMatches[0], tier: 'prefix' };
  }
  if (prefixMatches.length > 1) {
    const candidates = prefixMatches
      .map((item) => labelFor(item, selectKeys, options.describe))
      .join(', ');
    return {
      ok: false,
      reason: 'ambiguous',
      candidates: prefixMatches,
      error: `Ambiguous ${entityName} query "${query}". Multiple matches found: ${candidates}`,
    };
  }

  const substringMatches = keyed
    .filter((entry) => entry.keys.some((key) => key.includes(cleanQuery)))
    .map((entry) => entry.item);
  if (substringMatches.length === 1 && substringMatches[0] !== undefined) {
    return { ok: true, item: substringMatches[0], tier: 'substring' };
  }
  if (substringMatches.length > 1) {
    const candidates = substringMatches
      .map((item) => labelFor(item, selectKeys, options.describe))
      .join(', ');
    return {
      ok: false,
      reason: 'ambiguous',
      candidates: substringMatches,
      error: `Ambiguous ${entityName} query "${query}". Multiple matches found: ${candidates}`,
    };
  }

  const location =
    options.notFoundLocation !== undefined && options.notFoundLocation.trim().length > 0
      ? ` ${options.notFoundLocation.trim()}`
      : '';
  return {
    ok: false,
    reason: 'not_found',
    candidates: [],
    error: `${capitalize(entityName)} "${query}" not found${location}.`,
  };
}
