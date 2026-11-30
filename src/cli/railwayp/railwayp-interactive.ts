import type { RailwaypRemoveResult } from '../../domain/railwayp/railwayp-types';
import type { RailwaypService } from '../../infrastructure/railwayp/railwayp-service';
import {
  RailwaypTui,
  type RailwaypTuiController,
  type RailwaypTuiPresentOptions,
  type RailwaypTuiUpdate,
} from '../../infrastructure/railwayp/railwayp-tui';
import type {
  RailwaypTuiAccountRow,
  RailwaypTuiModel,
} from '../../infrastructure/railwayp/railwayp-tui-render';
import { PROFILE_EXIT_CODES, type CommandOutcome } from '../profile-switcher/outcome-envelope';

export type RailwaypInteractiveService = Pick<
  RailwaypService,
  | 'listAccounts'
  | 'currentStatus'
  | 'useAccount'
  | 'setGlobalAccount'
  | 'switchWorkspace'
  | 'syncAccounts'
  | 'login'
  | 'importCurrent'
  | 'removeAccount'
>;

export interface RailwaypInteractiveOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
}

export class RailwaypInteractiveController {
  private readonly service: RailwaypInteractiveService;
  private readonly env: NodeJS.ProcessEnv | undefined;
  private readonly cwd: string | undefined;
  private pendingClear: RailwaypRemoveResult | null = null;

  constructor(service: RailwaypInteractiveService, options: RailwaypInteractiveOptions = {}) {
    this.service = service;
    this.env = options.env;
    this.cwd = options.cwd;
  }

  private effectiveEnv(): NodeJS.ProcessEnv {
    if (this.pendingClear === null) {
      return this.env ?? process.env;
    }
    const base = { ...(this.env ?? process.env) };
    delete base.RAILWAYP_ACCOUNT;
    delete base.RAILWAYP_HOME;
    delete base.RAILWAYP_REAL_HOME;
    delete base.RAILWAYP_WORKSPACE;
    delete base.RAILWAYP_WORKSPACE_ID;
    return base;
  }

  private buildModel(notice: string | null): RailwaypTuiModel {
    const activeEnv = this.effectiveEnv();
    const entries = this.service.listAccounts(activeEnv, this.cwd);
    const status = this.service.currentStatus(activeEnv, this.cwd);

    const rows: RailwaypTuiAccountRow[] = entries.map((entry) => ({
      slug: entry.account.slug,
      email: entry.account.email,
      name: entry.account.name,
      isShellAccount: entry.isShellAccount,
      isGlobalAccount: entry.isGlobalAccount,
      activeWorkspace: entry.activeWorkspace,
      defaultWorkspaceId: entry.account.defaultWorkspaceId,
      workspaces: entry.account.workspaces,
      auth: entry.auth,
    }));

    return {
      rows,
      shellAccount:
        status.shellAccount !== null
          ? status.shellAccount.email || status.shellAccount.slug
          : status.shellScope.account,
      shellWorkspace: status.shellWorkspace?.name ?? null,
      shellWorkspaceId: status.shellWorkspace?.id ?? null,
      globalAccount:
        status.globalAccount !== null
          ? status.globalAccount.email || status.globalAccount.slug
          : null,
      globalWorkspace: status.globalWorkspace?.name ?? null,
      globalWorkspaceId: status.globalWorkspace?.id ?? null,
      linkedProject: status.linkedProject,
      envOverrides: status.envOverrides,
      notice,
    };
  }

  private readonly tuiController: RailwaypTuiController = {
    update: async (action: RailwaypTuiUpdate): Promise<RailwaypTuiModel> => {
      const activeEnv = this.effectiveEnv();
      switch (action.kind) {
        case 'globalAccount': {
          const result = this.service.setGlobalAccount(action.slug);
          return this.buildModel(result.message);
        }
        case 'globalWorkspace': {
          const result =
            action.workspaceId === null
              ? this.service.setGlobalAccount(action.slug, { clearWorkspace: true })
              : this.service.switchWorkspace(action.workspaceId, {
                  accountQuery: action.slug,
                  global: true,
                  env: activeEnv,
                });
          return this.buildModel(result.message);
        }
        case 'sync': {
          const result = await this.service.syncAccounts(
            action.slug !== undefined
              ? { accountQuery: action.slug, env: activeEnv }
              : { all: true, env: activeEnv }
          );
          return this.buildModel(result.message);
        }
        case 'import': {
          const result = await this.service.importCurrent();
          return this.buildModel(result.message);
        }
        case 'remove': {
          const result = this.service.removeAccount(action.slug, activeEnv);
          if (result.ok && result.clearedShell && result.exportScript !== null) {
            this.pendingClear = result;
          }
          return this.buildModel(result.message);
        }
      }
    },
  };

  public async run(options: RailwaypTuiPresentOptions = {}): Promise<CommandOutcome> {
    if (options.io === undefined && !RailwaypTui.isAvailable(options.ttyOptions)) {
      return {
        exitCode: PROFILE_EXIT_CODES.FAILURE,
        error:
          'No terminal available for the interactive menu. Use `railwayp list`, `railwayp current`, or `railwayp use <account>` instead.',
      };
    }

    let notice: string | null = null;

    for (;;) {
      const action = await RailwaypTui.present(
        this.buildModel(notice),
        this.tuiController,
        options
      );

      if (action.kind === 'cancel') {
        if (this.pendingClear !== null && this.pendingClear.exportScript !== null) {
          return {
            exitCode: PROFILE_EXIT_CODES.OK,
            shell: this.pendingClear.exportScript,
            note: this.pendingClear.message,
          };
        }
        return { exitCode: PROFILE_EXIT_CODES.OK };
      }

      if (action.kind === 'useAccount') {
        const result = this.service.useAccount(action.slug, { env: this.effectiveEnv() });
        if (result.ok && result.exportScript !== null) {
          return {
            exitCode: PROFILE_EXIT_CODES.OK,
            shell: result.exportScript,
          };
        }
        notice = result.message;
        continue;
      }

      if (action.kind === 'useWorkspace') {
        const result =
          action.workspaceId === null
            ? this.service.useAccount(action.slug, {
                clearWorkspace: true,
                env: this.effectiveEnv(),
              })
            : this.service.useAccount(action.slug, {
                workspace: action.workspaceId,
                env: this.effectiveEnv(),
              });
        if (result.ok && result.exportScript !== null) {
          return {
            exitCode: PROFILE_EXIT_CODES.OK,
            shell: result.exportScript,
          };
        }
        notice = result.message;
        continue;
      }

      const loginResult = await this.service.login();
      if (loginResult.ok) {
        return {
          exitCode: PROFILE_EXIT_CODES.OK,
          ...(loginResult.exportScript !== null ? { shell: loginResult.exportScript } : {}),
          note: loginResult.message,
        };
      }
      notice = loginResult.message;
    }
  }
}
