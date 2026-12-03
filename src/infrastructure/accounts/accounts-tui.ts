import { VAULT_PROVIDER_IDS } from '../../domain/accounts/accounts-providers';
import {
  isTtyAvailable,
  runTtyMenu,
  type DecodedTtyKey,
  type TtyAvailabilityOptions,
  type TtyMenuContext,
  type TtyMenuIo,
} from '../profile-switcher/tty-menu';
import {
  renderAccountsTuiFrame,
  type AccountsTuiModel,
  type AccountsTuiProviderItem,
  type AccountsTuiTab,
} from './accounts-tui-render';

function resolveListNavigation(key: DecodedTtyKey, current: number, count: number): number | null {
  if (count <= 0) {
    return null;
  }
  if (key.kind === 'up') {
    return (current - 1 + count) % count;
  }
  if (key.kind === 'down') {
    return (current + 1) % count;
  }
  if (key.kind === 'char' && /^[1-9]$/.test(key.char)) {
    const target = Number.parseInt(key.char, 10) - 1;
    return target < count ? target : null;
  }
  return null;
}

export type AccountsTuiAction =
  | { readonly kind: 'useBundle'; readonly name: string }
  | { readonly kind: 'useProfile'; readonly provider: string; readonly profileId: string }
  | { readonly kind: 'delegateProvider'; readonly provider: string }
  | { readonly kind: 'clearAll' }
  | { readonly kind: 'clearProvider'; readonly provider: string }
  | { readonly kind: 'cancel' };

export type AccountsTuiUpdate =
  | { readonly kind: 'globalBundle'; readonly name: string }
  | { readonly kind: 'globalProfile'; readonly provider: string; readonly profileId: string };

export interface AccountsTuiController {
  update(action: AccountsTuiUpdate): Promise<AccountsTuiModel>;
}

export interface AccountsTuiPresentOptions {
  readonly io?: TtyMenuIo;
  readonly ttyOptions?: TtyAvailabilityOptions;
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * Interactive multi-provider menu for bundles, native providers, and vault
 * switcher drill-down. Writes exclusively to `/dev/tty` or injected IO so
 * stdout stays reserved for eval-ready shell exports.
 */
export class AccountsTui {
  private model: AccountsTuiModel;
  private readonly controller: AccountsTuiController;
  private tab: AccountsTuiTab;
  private selectedBundleIndex = 0;
  private selectedProviderIndex = 0;
  private selectedProfileIndex = 0;
  private activeProviderId: string | null = null;
  private busy = false;

  private constructor(model: AccountsTuiModel, controller: AccountsTuiController) {
    this.model = model;
    this.controller = controller;
    this.tab = model.bundles.length > 0 ? 'bundles' : 'providers';
    if (model.effectiveBundle !== null) {
      const idx = model.bundles.findIndex((b) => b.name === model.effectiveBundle);
      if (idx >= 0) {
        this.selectedBundleIndex = idx;
      }
    }
  }

  public static isAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
    if (env.MZSH_ACCOUNTS_NO_TUI === '1') {
      return false;
    }
    return isTtyAvailable();
  }

  public static present(
    model: AccountsTuiModel,
    controller: AccountsTuiController,
    options: AccountsTuiPresentOptions = {}
  ): Promise<AccountsTuiAction> {
    return new AccountsTui(model, controller).run(options);
  }

  private run(options: AccountsTuiPresentOptions): Promise<AccountsTuiAction> {
    return runTtyMenu<AccountsTuiAction>({
      io: options.io,
      ttyOptions: options.ttyOptions,
      render: (context) =>
        renderAccountsTuiFrame({
          model: this.model,
          tab: this.tab,
          selectedBundleIndex: this.selectedBundleIndex,
          selectedProviderIndex: this.selectedProviderIndex,
          selectedProfileIndex: this.selectedProfileIndex,
          activeProviderId: this.activeProviderId,
          columns: context.columns,
        }),
      onKey: (key, context) => this.handleKey(key, context),
      onCancel: () => ({ kind: 'cancel' }),
    });
  }

  private activeProviderItem(): AccountsTuiProviderItem | null {
    return (
      this.model.providers.find((entry) => entry.descriptor.id === this.activeProviderId) ?? null
    );
  }

  private async applyUpdate(
    action: AccountsTuiUpdate,
    context: TtyMenuContext<AccountsTuiAction>
  ): Promise<void> {
    this.busy = true;
    try {
      this.model = await this.controller.update(action);
      context.redraw();
    } finally {
      this.busy = false;
    }
  }

  private handleKey(key: DecodedTtyKey, context: TtyMenuContext<AccountsTuiAction>): void {
    if (this.tab === 'profiles') {
      this.handleProfileKey(key, context);
      return;
    }
    if (key.kind === 'escape' || (key.kind === 'char' && key.char.toLowerCase() === 'q')) {
      context.finish({ kind: 'cancel' });
      return;
    }
    if (key.kind === 'tab') {
      this.tab = this.tab === 'bundles' ? 'providers' : 'bundles';
      context.redraw();
      return;
    }

    if (this.tab === 'bundles') {
      this.handleBundleKey(key, context);
    } else {
      this.handleProviderKey(key, context);
    }
  }

  private handleBundleKey(key: DecodedTtyKey, context: TtyMenuContext<AccountsTuiAction>): void {
    const nextIdx = resolveListNavigation(key, this.selectedBundleIndex, this.model.bundles.length);
    if (nextIdx !== null) {
      this.selectedBundleIndex = nextIdx;
      context.redraw();
      return;
    }
    if (this.busy) {
      return;
    }
    const selected = this.model.bundles[this.selectedBundleIndex] ?? null;
    if ((key.kind === 'enter' || key.kind === 'space') && selected !== null) {
      context.finish({ kind: 'useBundle', name: selected.name });
      return;
    }
    if (key.kind !== 'char') {
      return;
    }
    const ch = key.char.toLowerCase();
    if (ch === 'g' && selected !== null) {
      void this.applyUpdate({ kind: 'globalBundle', name: selected.name }, context);
    } else if (ch === 'c') {
      context.finish({ kind: 'clearAll' });
    }
  }

  private handleProviderKey(key: DecodedTtyKey, context: TtyMenuContext<AccountsTuiAction>): void {
    const nextIdx = resolveListNavigation(
      key,
      this.selectedProviderIndex,
      this.model.providers.length
    );
    if (nextIdx !== null) {
      this.selectedProviderIndex = nextIdx;
      context.redraw();
      return;
    }
    if (this.busy) {
      return;
    }
    const selected = this.model.providers[this.selectedProviderIndex] ?? null;
    if (selected === null) {
      return;
    }
    if (key.kind === 'enter' || key.kind === 'space' || key.kind === 'right') {
      if (VAULT_PROVIDER_IDS.has(selected.descriptor.id)) {
        context.finish({ kind: 'delegateProvider', provider: selected.descriptor.id });
        return;
      }
      this.activeProviderId = selected.descriptor.id;
      this.selectedProfileIndex = Math.max(
        0,
        selected.accounts.findIndex((acc) => acc.isSession || acc.isGlobal)
      );
      this.tab = 'profiles';
      context.redraw();
      return;
    }
    if (key.kind === 'char' && key.char.toLowerCase() === 'c') {
      context.finish({ kind: 'clearProvider', provider: selected.descriptor.id });
    }
  }

  private handleProfileKey(key: DecodedTtyKey, context: TtyMenuContext<AccountsTuiAction>): void {
    if (key.kind === 'char' && key.char.toLowerCase() === 'q') {
      context.finish({ kind: 'cancel' });
      return;
    }
    if (key.kind === 'escape' || key.kind === 'left' || key.kind === 'backspace') {
      this.tab = 'providers';
      this.activeProviderId = null;
      context.redraw();
      return;
    }
    if (key.kind === 'tab') {
      this.tab = 'bundles';
      this.activeProviderId = null;
      context.redraw();
      return;
    }

    const item = this.activeProviderItem();
    const accounts = item?.accounts ?? [];
    const nextIdx = resolveListNavigation(key, this.selectedProfileIndex, accounts.length);
    if (nextIdx !== null) {
      this.selectedProfileIndex = nextIdx;
      context.redraw();
      return;
    }
    if (this.busy || item === null) {
      return;
    }
    const selected = accounts[this.selectedProfileIndex] ?? null;
    if ((key.kind === 'enter' || key.kind === 'space') && selected !== null) {
      context.finish({
        kind: 'useProfile',
        provider: item.descriptor.id,
        profileId: selected.id,
      });
      return;
    }
    if (key.kind !== 'char') {
      return;
    }
    const ch = key.char.toLowerCase();
    if (ch === 'g' && selected !== null) {
      void this.applyUpdate(
        { kind: 'globalProfile', provider: item.descriptor.id, profileId: selected.id },
        context
      );
    } else if (ch === 'c') {
      context.finish({ kind: 'clearProvider', provider: item.descriptor.id });
    }
  }
}
