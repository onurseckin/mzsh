import { join } from 'node:path';
import { resolveRealHome } from '../profile-switcher/real-home';

/**
 * Resolves filesystem paths for MZSH's cross-provider registry, custom tool
 * profiles, and global shim routing files outside the Git repository.
 */
export class AccountsPaths {
  public readonly realHome: string;
  public readonly xdgConfigHome: string;

  constructor(realHome?: string, xdgConfigHome?: string) {
    this.realHome = resolveRealHome(realHome);
    this.xdgConfigHome =
      xdgConfigHome ?? process.env.XDG_CONFIG_HOME ?? join(this.realHome, '.config');
  }

  public get accountsRoot(): string {
    return join(this.xdgConfigHome, 'mzsh', 'accounts');
  }

  public get registryPath(): string {
    return join(this.accountsRoot, 'registry.json');
  }

  public get profilesRoot(): string {
    return join(this.accountsRoot, 'profiles');
  }

  public providerProfilesDir(provider: string): string {
    return join(this.profilesRoot, provider);
  }

  public profileDir(provider: string, slug: string): string {
    return join(this.providerProfilesDir(provider), slug);
  }

  public get activeVercelConfigPath(): string {
    return join(this.accountsRoot, 'active-vercel-config-dir');
  }
}
