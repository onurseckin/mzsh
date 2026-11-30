import {
  isTtyAvailable,
  runTtyMenu,
  type DecodedTtyKey,
  type OpenControllingTtyOptions,
  type TtyAvailabilityOptions,
  type TtyMenuContext,
  type TtyMenuIo,
} from '../profile-switcher/tty-menu';
import {
  renderRailwaypTuiFrame,
  type RailwaypTuiAccountRow,
  type RailwaypTuiMode,
  type RailwaypTuiModel,
} from './railwayp-tui-render';

export type RailwaypTuiAction =
  | { readonly kind: 'useAccount'; readonly slug: string }
  | { readonly kind: 'useWorkspace'; readonly slug: string; readonly workspaceId: string | null }
  | { readonly kind: 'login' }
  | { readonly kind: 'cancel' };

export type RailwaypTuiUpdate =
  | { readonly kind: 'globalAccount'; readonly slug: string }
  | { readonly kind: 'globalWorkspace'; readonly slug: string; readonly workspaceId: string | null }
  | { readonly kind: 'sync'; readonly slug?: string }
  | { readonly kind: 'import' }
  | { readonly kind: 'remove'; readonly slug: string };

export interface RailwaypTuiController {
  update(action: RailwaypTuiUpdate): Promise<RailwaypTuiModel>;
}

export interface RailwaypTuiPresentOptions {
  readonly io?: TtyMenuIo;
  readonly ttyOptions?: OpenControllingTtyOptions;
}

function defaultAccountIndex(model: RailwaypTuiModel): number {
  const shellIndex = model.rows.findIndex((row) => row.isShellAccount);
  if (shellIndex !== -1) {
    return shellIndex;
  }
  const globalIndex = model.rows.findIndex((row) => row.isGlobalAccount);
  return globalIndex === -1 ? 0 : globalIndex;
}

function defaultWorkspaceIndex(model: RailwaypTuiModel, account: RailwaypTuiAccountRow): number {
  const preferredId = account.isShellAccount
    ? (model.shellWorkspaceId ?? account.defaultWorkspaceId)
    : account.isGlobalAccount
      ? (model.globalWorkspaceId ?? account.defaultWorkspaceId)
      : account.defaultWorkspaceId;
  const matched =
    preferredId === null
      ? -1
      : account.workspaces.findIndex((workspace) => workspace.id === preferredId);
  return matched === -1 ? 0 : matched;
}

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

function describeUpdate(action: RailwaypTuiUpdate, model: RailwaypTuiModel): string {
  const labelFor = (slug: string): string => {
    const found = model.rows.find((row) => row.slug === slug);
    return found !== undefined ? found.email || found.slug : slug;
  };
  switch (action.kind) {
    case 'globalAccount':
      return `Setting global default to ${labelFor(action.slug)}...`;
    case 'globalWorkspace':
      return action.workspaceId === null
        ? `Clearing global workspace for ${labelFor(action.slug)}...`
        : `Setting global workspace for ${labelFor(action.slug)}...`;
    case 'sync':
      return action.slug !== undefined
        ? `Syncing workspaces for ${labelFor(action.slug)}...`
        : 'Syncing Railway accounts...';
    case 'import':
      return 'Importing current ~/.railway account...';
    case 'remove':
      return `Removing ${labelFor(action.slug)}...`;
  }
}

export class RailwaypTui {
  private model: RailwaypTuiModel;
  private readonly controller: RailwaypTuiController;
  private mode: RailwaypTuiMode = 'accounts';
  private selectedAccountIndex: number;
  private workspaceAccountSlug: string | null = null;
  private selectedWorkspaceIndex = 0;
  private confirmRemoveSlug: string | null = null;
  private busy = false;

  private constructor(model: RailwaypTuiModel, controller: RailwaypTuiController) {
    this.model = model;
    this.controller = controller;
    this.selectedAccountIndex = defaultAccountIndex(model);
  }

  public static isAvailable(options?: TtyAvailabilityOptions): boolean {
    return isTtyAvailable(options);
  }

  public static present(
    model: RailwaypTuiModel,
    controller: RailwaypTuiController,
    options: RailwaypTuiPresentOptions = {}
  ): Promise<RailwaypTuiAction> {
    return new RailwaypTui(model, controller).run(options);
  }

  private run(options: RailwaypTuiPresentOptions): Promise<RailwaypTuiAction> {
    return runTtyMenu<RailwaypTuiAction>({
      io: options.io,
      ttyOptions: options.ttyOptions,
      render: (context) =>
        renderRailwaypTuiFrame({
          model: this.model,
          mode: this.mode,
          selectedAccountIndex: this.selectedAccountIndex,
          workspaceAccountSlug: this.workspaceAccountSlug,
          selectedWorkspaceIndex: this.selectedWorkspaceIndex,
          confirmRemoveSlug: this.confirmRemoveSlug,
          columns: context.columns,
        }),
      onKey: (key, context) => this.handleKey(key, context),
      onCancel: () => ({ kind: 'cancel' }),
    });
  }

  private selectedAccount(): RailwaypTuiAccountRow | null {
    return this.model.rows[this.selectedAccountIndex] ?? null;
  }

  private activeWorkspaceAccount(): RailwaypTuiAccountRow | null {
    return this.workspaceAccountSlug === null
      ? null
      : (this.model.rows.find((row) => row.slug === this.workspaceAccountSlug) ?? null);
  }

  private exitWorkspacePicker(context?: TtyMenuContext<RailwaypTuiAction>): void {
    this.mode = 'accounts';
    this.workspaceAccountSlug = null;
    this.selectedWorkspaceIndex = 0;
    context?.redraw();
  }

  private handleKey(key: DecodedTtyKey, context: TtyMenuContext<RailwaypTuiAction>): void {
    if (this.mode === 'workspaces') {
      this.handleWorkspaceKey(key, context);
    } else {
      this.handleAccountKey(key, context);
    }
  }

  private handleAccountKey(key: DecodedTtyKey, context: TtyMenuContext<RailwaypTuiAction>): void {
    if (this.confirmRemoveSlug !== null) {
      this.handleConfirmRemoveKey(key, context);
      return;
    }
    if (key.kind === 'escape' || (key.kind === 'char' && key.char.toLowerCase() === 'q')) {
      context.finish({ kind: 'cancel' });
      return;
    }
    const nextIndex = resolveListNavigation(key, this.selectedAccountIndex, this.model.rows.length);
    if (nextIndex !== null) {
      this.selectedAccountIndex = nextIndex;
      context.redraw();
      return;
    }
    if (this.busy) {
      return;
    }

    const selected = this.selectedAccount();
    if (key.kind === 'enter' || key.kind === 'space') {
      context.finish(
        selected === null ? { kind: 'cancel' } : { kind: 'useAccount', slug: selected.slug }
      );
      return;
    }
    if (key.kind === 'right' && selected !== null) {
      this.openWorkspacePicker(selected, context);
      return;
    }
    if (key.kind !== 'char') {
      return;
    }

    const char = key.char.toLowerCase();
    if (char === 'n') {
      context.finish({ kind: 'login' });
    } else if (char === 'i') {
      void this.applyUpdate({ kind: 'import' }, context);
    } else if (char === 'r') {
      void this.applyUpdate({ kind: 'sync' }, context);
    } else if (char === 'g' && selected !== null) {
      void this.applyUpdate({ kind: 'globalAccount', slug: selected.slug }, context);
    } else if (char === 'w' && selected !== null) {
      this.openWorkspacePicker(selected, context);
    } else if (char === 'x' && selected !== null) {
      this.confirmRemoveSlug = selected.slug;
      context.redraw();
    }
  }

  private handleConfirmRemoveKey(
    key: DecodedTtyKey,
    context: TtyMenuContext<RailwaypTuiAction>
  ): void {
    const slug = this.confirmRemoveSlug;
    if (slug === null) {
      return;
    }
    if (key.kind === 'escape' || (key.kind === 'char' && key.char.toLowerCase() === 'n')) {
      this.confirmRemoveSlug = null;
      context.redraw();
      return;
    }
    if (key.kind === 'enter' || (key.kind === 'char' && key.char.toLowerCase() === 'y')) {
      this.confirmRemoveSlug = null;
      void this.applyUpdate({ kind: 'remove', slug }, context);
    }
  }

  private openWorkspacePicker(
    account: RailwaypTuiAccountRow,
    context: TtyMenuContext<RailwaypTuiAction>
  ): void {
    this.mode = 'workspaces';
    this.workspaceAccountSlug = account.slug;
    this.confirmRemoveSlug = null;
    this.selectedWorkspaceIndex = defaultWorkspaceIndex(this.model, account);
    context.redraw();
  }

  private handleWorkspaceKey(key: DecodedTtyKey, context: TtyMenuContext<RailwaypTuiAction>): void {
    const account = this.activeWorkspaceAccount();
    if (
      account === null ||
      key.kind === 'escape' ||
      key.kind === 'left' ||
      key.kind === 'backspace'
    ) {
      this.exitWorkspacePicker(context);
      return;
    }
    if (key.kind === 'char' && key.char.toLowerCase() === 'q') {
      context.finish({ kind: 'cancel' });
      return;
    }
    const nextIndex = resolveListNavigation(
      key,
      this.selectedWorkspaceIndex,
      account.workspaces.length + 1
    );
    if (nextIndex !== null) {
      this.selectedWorkspaceIndex = nextIndex;
      context.redraw();
      return;
    }
    if (this.busy) {
      return;
    }

    const workspaceId = account.workspaces[this.selectedWorkspaceIndex]?.id ?? null;
    if (key.kind === 'enter' || key.kind === 'space') {
      context.finish({ kind: 'useWorkspace', slug: account.slug, workspaceId });
      return;
    }
    if (key.kind !== 'char') {
      return;
    }
    const char = key.char.toLowerCase();
    if (char === 'g') {
      void this.applyUpdate({ kind: 'globalWorkspace', slug: account.slug, workspaceId }, context);
    } else if (char === 'r') {
      void this.applyUpdate({ kind: 'sync', slug: account.slug }, context);
    }
  }

  private async applyUpdate(
    action: RailwaypTuiUpdate,
    context: TtyMenuContext<RailwaypTuiAction>
  ): Promise<void> {
    this.busy = true;
    this.model = { ...this.model, notice: describeUpdate(action, this.model) };
    context.redraw();

    let next: RailwaypTuiModel;
    try {
      next = await this.controller.update(action);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      next = { ...this.model, notice: `${action.kind} failed: ${message}` };
    }

    this.busy = false;
    if (context.isFinished) {
      return;
    }
    this.replaceModel(next);
    context.redraw();
  }

  private replaceModel(next: RailwaypTuiModel): void {
    const previousSlug = this.selectedAccount()?.slug ?? null;
    const previousWsAccount = this.activeWorkspaceAccount();
    const previousWasClear =
      previousWsAccount !== null &&
      this.selectedWorkspaceIndex >= previousWsAccount.workspaces.length;
    const previousWsId = previousWsAccount?.workspaces[this.selectedWorkspaceIndex]?.id ?? null;

    this.model = next;
    const keptAccount =
      previousSlug === null ? -1 : next.rows.findIndex((row) => row.slug === previousSlug);
    this.selectedAccountIndex = Math.min(
      keptAccount === -1 ? defaultAccountIndex(next) : keptAccount,
      Math.max(0, next.rows.length - 1)
    );

    if (this.mode !== 'workspaces') {
      return;
    }
    const updatedAccount = this.activeWorkspaceAccount();
    if (updatedAccount === null) {
      this.exitWorkspacePicker();
      return;
    }
    if (previousWasClear) {
      this.selectedWorkspaceIndex = updatedAccount.workspaces.length;
      return;
    }
    const keptWs =
      previousWsId === null
        ? -1
        : updatedAccount.workspaces.findIndex((ws) => ws.id === previousWsId);
    this.selectedWorkspaceIndex =
      keptWs === -1 ? defaultWorkspaceIndex(next, updatedAccount) : keptWs;
  }
}
