import { RAILWAYP_SHELL_ENV_VARS } from '../../domain/railwayp/railwayp-export';
import type {
  RailwaypAccountRecord,
  RailwaypProvisionResult,
  RailwaypSwitchResult,
  RailwaypWorkspace,
} from '../../domain/railwayp/railwayp-types';
import type { RailwaypService } from '../../infrastructure/railwayp/railwayp-service';
import type { RailwaypTuiPresentOptions } from '../../infrastructure/railwayp/railwayp-tui';
import { PROFILE_EXIT_CODES, type CommandOutcome } from '../profile-switcher/outcome-envelope';
import { RailwaypInteractiveController } from './railwayp-interactive';
import {
  formatAccountsTable,
  formatActiveStatusText,
  formatDoctorText,
  formatSyncText,
  formatWorkspacesListText,
  serializeAccountRecord,
  serializeActiveStatus,
  serializeDoctorReport,
  serializeListEntry,
  serializeSyncResult,
  serializeWorkspace,
} from './railwayp-output';

export interface RailwaypUseHandlerOptions {
  readonly workspace?: string;
  readonly clearWorkspace?: boolean;
}

export interface RailwaypWorkspaceHandlerOptions {
  readonly account?: string;
  readonly global?: boolean;
  readonly clear?: boolean;
  readonly list?: boolean;
}

export interface RailwaypSyncHandlerOptions {
  readonly all?: boolean;
}

export interface RailwaypImportHandlerOptions {
  readonly workspace?: string;
  readonly global?: boolean;
}

export interface RailwaypLoginHandlerOptions extends RailwaypImportHandlerOptions {
  readonly browserless?: boolean;
}

export interface RailwaypHandlersContext {
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
  readonly presentOptions?: RailwaypTuiPresentOptions;
}

const NO_CANDIDATE_PATTERN = /not found|ambiguous|no active account|no global account/i;

function classifyFailureExitCode(message: string): number {
  if (NO_CANDIDATE_PATTERN.test(message)) {
    return PROFILE_EXIT_CODES.NO_CANDIDATE;
  }
  return /empty .+ query/i.test(message) ? PROFILE_EXIT_CODES.USAGE : PROFILE_EXIT_CODES.FAILURE;
}

function usageError(error: string): CommandOutcome {
  return { exitCode: PROFILE_EXIT_CODES.USAGE, error };
}

function failedOutcome(message: string, json?: Record<string, unknown>): CommandOutcome {
  return {
    exitCode: classifyFailureExitCode(message),
    error: message,
    ...(json !== undefined ? { json } : {}),
  };
}

function shellOutcome(
  exportScript: string | null,
  json: Record<string, unknown>,
  note?: string
): CommandOutcome {
  return {
    exitCode: PROFILE_EXIT_CODES.OK,
    ...(exportScript !== null ? { shell: exportScript } : {}),
    ...(note !== undefined ? { note } : {}),
    json,
  };
}

function buildShellEnvPayload(
  account: RailwaypAccountRecord | null,
  shadowHome: string | null,
  realHome: string,
  workspace: RailwaypWorkspace | null,
  includeAccount: boolean
): Record<string, string | null> {
  const ws = {
    RAILWAYP_WORKSPACE: workspace?.name ?? null,
    RAILWAYP_WORKSPACE_ID: workspace?.id ?? null,
  };
  return includeAccount
    ? {
        RAILWAYP_ACCOUNT: account !== null ? account.email || account.slug : null,
        RAILWAYP_HOME: shadowHome,
        RAILWAYP_REAL_HOME: realHome,
        ...ws,
      }
    : ws;
}

function textOutcome(text: string, json: Record<string, unknown>): CommandOutcome {
  return { exitCode: PROFILE_EXIT_CODES.OK, text, json };
}

export class RailwaypHandlers {
  private readonly service: RailwaypService;
  private readonly context: RailwaypHandlersContext;

  constructor(service: RailwaypService, context: RailwaypHandlersContext = {}) {
    this.service = service;
    this.context = context;
  }

  private applyAccountSwitch(
    scope: 'shell' | 'global',
    query: string,
    options: RailwaypUseHandlerOptions
  ): CommandOutcome {
    if (options.workspace !== undefined && options.clearWorkspace === true) {
      return usageError('Cannot combine --workspace with --clear-workspace.');
    }
    const result: RailwaypSwitchResult =
      scope === 'shell'
        ? this.service.useAccount(query, {
            workspace: options.workspace,
            clearWorkspace: options.clearWorkspace,
            env: this.context.env,
          })
        : this.service.setGlobalAccount(query, {
            workspace: options.workspace,
            clearWorkspace: options.clearWorkspace,
          });
    if (!result.ok) {
      return failedOutcome(result.message, {
        scope,
        account: serializeAccountRecord(result.account),
      });
    }
    const json: Record<string, unknown> = {
      scope,
      account: serializeAccountRecord(result.account),
      workspace: serializeWorkspace(result.workspace),
      shadowHome: result.shadowHome,
      message: result.message,
    };
    if (scope === 'global') {
      return { exitCode: PROFILE_EXIT_CODES.OK, text: result.message, json };
    }
    json.env = buildShellEnvPayload(
      result.account,
      result.shadowHome,
      this.service.paths.realHome,
      result.workspace,
      true
    );
    return shellOutcome(result.exportScript, json);
  }

  private provisionOutcome(result: RailwaypProvisionResult): CommandOutcome {
    if (!result.ok) {
      return failedOutcome(result.message, { account: serializeAccountRecord(result.account) });
    }
    const env = buildShellEnvPayload(
      result.account,
      result.shadowHome,
      this.service.paths.realHome,
      result.workspace,
      true
    );
    return shellOutcome(
      result.exportScript,
      {
        account: serializeAccountRecord(result.account),
        workspace: serializeWorkspace(result.workspace),
        shadowHome: result.shadowHome,
        setGlobal: result.setGlobal,
        env,
        message: result.message,
      },
      result.message
    );
  }

  public use(query: string, options: RailwaypUseHandlerOptions = {}): CommandOutcome {
    return this.applyAccountSwitch('shell', query, options);
  }

  public setGlobal(query: string, options: RailwaypUseHandlerOptions = {}): CommandOutcome {
    return this.applyAccountSwitch('global', query, options);
  }

  public workspace(
    query: string | undefined,
    options: RailwaypWorkspaceHandlerOptions = {}
  ): CommandOutcome {
    if (options.list === true && (query !== undefined || options.clear === true)) {
      return usageError('Cannot combine --list with a workspace query or --clear.');
    }
    if (options.clear === true && query !== undefined) {
      return usageError('Cannot pass a workspace query together with --clear.');
    }
    if (options.list === true || (query === undefined && options.clear !== true)) {
      const listed = this.service.listWorkspaces({
        accountQuery: options.account,
        env: this.context.env,
      });
      if (!listed.ok) {
        return failedOutcome(listed.message, {
          account: null,
          workspaces: [],
          activeWorkspaceId: null,
        });
      }
      return textOutcome(formatWorkspacesListText(listed), {
        account: serializeAccountRecord(listed.account),
        activeWorkspaceId: listed.activeWorkspaceId,
        workspaces: listed.workspaces.map((ws) => ({ id: ws.id, name: ws.name })),
        message: listed.message,
      });
    }

    const switched = this.service.switchWorkspace(query, {
      accountQuery: options.account,
      global: options.global,
      clear: options.clear,
      env: this.context.env,
    });
    if (!switched.ok) {
      return failedOutcome(switched.message, {
        scope: switched.scope,
        account: serializeAccountRecord(switched.account),
        workspace: null,
      });
    }
    const baseJson: Record<string, unknown> = {
      scope: switched.scope,
      account: serializeAccountRecord(switched.account),
      workspace: serializeWorkspace(switched.workspace),
      message: switched.message,
    };
    if (switched.scope === 'global') {
      return textOutcome(switched.message, baseJson);
    }
    const exportsAccount =
      switched.exportScript !== null && switched.exportScript.includes('export RAILWAYP_ACCOUNT=');
    const shadowHome =
      exportsAccount && switched.account !== null
        ? this.service.paths.shadowHomeDir(switched.account.slug)
        : null;
    baseJson.env = buildShellEnvPayload(
      switched.account,
      shadowHome,
      this.service.paths.realHome,
      switched.workspace,
      exportsAccount
    );
    return shellOutcome(
      switched.exportScript,
      baseJson,
      options.clear === true ? switched.message : undefined
    );
  }

  public clear(): CommandOutcome {
    const result = this.service.clearShell();
    return shellOutcome(
      result.exportScript,
      {
        scope: 'shell',
        cleared: true,
        unset: [...RAILWAYP_SHELL_ENV_VARS],
        message: result.message,
      },
      result.message
    );
  }

  public list(): CommandOutcome {
    const entries = this.service.listAccounts(this.context.env, this.context.cwd);
    const status = this.service.currentStatus(this.context.env, this.context.cwd);
    return textOutcome(formatAccountsTable(entries), {
      effectiveScope: status.effectiveScope,
      shellAccount: status.shellAccount?.email ?? status.shellScope.account,
      shellWorkspace: serializeWorkspace(status.shellWorkspace),
      globalAccount: status.globalAccount?.email ?? null,
      globalWorkspace: serializeWorkspace(status.globalWorkspace),
      envOverrides: status.envOverrides,
      accounts: entries.map(serializeListEntry),
    });
  }

  public current(): CommandOutcome {
    const status = this.service.currentStatus(this.context.env, this.context.cwd);
    return textOutcome(formatActiveStatusText(status), serializeActiveStatus(status));
  }

  public async sync(
    query: string | undefined,
    options: RailwaypSyncHandlerOptions = {}
  ): Promise<CommandOutcome> {
    if (query !== undefined && options.all === true) {
      return usageError('Cannot pass an account query together with --all.');
    }
    const result = await this.service.syncAccounts({
      accountQuery: query,
      all: query === undefined ? options.all === true : undefined,
      env: this.context.env,
    });
    const json = serializeSyncResult(result);
    if (result.ok) {
      return textOutcome(formatSyncText(result), json);
    }
    return {
      exitCode:
        result.results.length === 0
          ? classifyFailureExitCode(result.message)
          : PROFILE_EXIT_CODES.FAILURE,
      error: result.message,
      ...(result.results.length > 0 ? { text: formatSyncText(result) } : {}),
      json,
    };
  }

  public async login(options: RailwaypLoginHandlerOptions = {}): Promise<CommandOutcome> {
    return this.provisionOutcome(
      await this.service.login({
        workspace: options.workspace,
        browserless: options.browserless,
        setGlobal: options.global,
      })
    );
  }

  public async importCurrent(options: RailwaypImportHandlerOptions = {}): Promise<CommandOutcome> {
    return this.provisionOutcome(
      await this.service.importCurrent({
        workspace: options.workspace,
        ...(options.global === true ? { setGlobal: true } : {}),
      })
    );
  }

  public logout(query: string): CommandOutcome {
    const result = this.service.removeAccount(query, this.context.env);
    if (!result.ok) {
      return failedOutcome(result.message, {
        removedSlug: null,
        removedEmail: null,
        clearedShell: false,
      });
    }
    const json = {
      removedSlug: result.removedSlug,
      removedEmail: result.removedEmail,
      newGlobalAccount: result.newGlobalAccount,
      clearedShell: result.clearedShell,
      message: result.message,
    };
    return result.clearedShell && result.exportScript !== null
      ? shellOutcome(result.exportScript, json, result.message)
      : textOutcome(result.message, json);
  }

  public doctor(repair: boolean): CommandOutcome {
    const report = repair ? this.service.repair() : this.service.inspect();
    return textOutcome(formatDoctorText(report, repair), serializeDoctorReport(report));
  }

  public async menu(): Promise<CommandOutcome> {
    return new RailwaypInteractiveController(this.service, {
      env: this.context.env,
      cwd: this.context.cwd,
    }).run(this.context.presentOptions);
  }
}
