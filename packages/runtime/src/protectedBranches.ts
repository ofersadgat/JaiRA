/**
 * Which branches a project PROTECTS now — what the branch place `$UNPROTECTED` leaves out (amended
 * 2026-12-30, the person: "there should also be a scope 'for any non-protected branch' and also a way to
 * manually define (perhaps in settings) what a protected branch is").
 *
 * Three sources, each switched by the project's setting (`permissions.protectedBranches`): the branch
 * the remotes open on, the ones GitLab or GitHub protects, and the names and prefixes written there. A
 * policy asks while it judges a push, so the answer is read beforehand and held: the setting as it is at
 * that moment, git's and the forge's as last read, read again once they are {@link STALE_MS} old.
 *
 * What cannot be read is not guessed. While a source that is switched on has not answered, what is
 * protected is NOT KNOWN, `$UNPROTECTED` matches nothing, and a push asks. A remote this machine is not
 * signed in to has no such answer to wait for: it is left out, and Settings says so.
 */
import { protectedBranchesOf, type JairaIntegrationsConfig, type JairaPermissionsConfig, type ProtectedBranchesView } from "@jaira/shared";
import { NoForgeConnection, type ForgeProvider } from "@declarative-ai/connectors/git";
import type { Git } from "./git";
import { projectRemotes, type ProjectRemote } from "./gitRemotes";

const STALE_MS = 10 * 60_000;
/** After a read that failed, how soon it is tried again. */
const RETRY_MS = 60_000;
/** How long the first push waits for the first read. */
const FIRST_READ_MS = 5_000;

/** The project, as it is now: read each time, since a setting written while a run goes on counts from then. */
export interface ProtectedBranchesSource {
  config(): { permissions: Pick<JairaPermissionsConfig, "protectedBranches">; integrations: JairaIntegrationsConfig };
  git(): Pick<Git, "tryRun" | "defaultBranches">;
  /** The provider a remote's host picks; throws where there is none. */
  provider(host: string): Pick<ForgeProvider, "protectedBranches">;
  clock?: () => number;
}

interface RemoteRead {
  remote: ProjectRemote;
  /** Whether this machine has a way in to its forge: a connection, signed in. */
  connected: boolean;
  patterns?: readonly string[];
  error?: string;
}

export class ProtectedBranches {
  private defaults: readonly string[] | undefined;
  private remotes: RemoteRead[] | undefined;
  private readAt = -Infinity;
  private failed = false;
  private reading: Promise<void> | undefined;

  constructor(private readonly source: ProtectedBranchesSource) {}

  /** The patterns protected now, or `undefined` while a source that is switched on has not answered. Never waits; starts another read when the last is old — the first is {@link ready}'s, which whoever judges a push waits for. */
  now(): readonly string[] | undefined {
    if (this.readAt !== -Infinity && this.stale()) void this.refresh();
    const setting = protectedBranchesOf(this.source.config().permissions);
    if (setting.defaultBranch && this.defaults === undefined) return undefined;
    if (setting.forge && (this.remotes === undefined || this.remotes.some((read) => read.connected && read.patterns === undefined))) return undefined;
    return [
      ...new Set([
        ...(setting.defaultBranch ? this.defaults! : []),
        ...(setting.forge ? this.remotes!.flatMap((read) => read.patterns ?? []) : []),
        ...setting.also,
      ]),
    ];
  }

  /** Wait for the first read, for as long as a push can be kept waiting: a forge that is slower than that is not known yet. */
  async ready(): Promise<void> {
    if (this.readAt !== -Infinity) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.refresh(), new Promise<void>((resolve) => { timer = setTimeout(resolve, FIRST_READ_MS); })]);
    clearTimeout(timer);
  }

  /** What Settings shows: each source and what it said. */
  async view(): Promise<ProtectedBranchesView> {
    if (this.stale() || this.failed) await this.refresh();
    const patterns = this.now();
    return {
      ...(this.defaults !== undefined ? { defaultBranches: [...this.defaults] } : {}),
      remotes: (this.remotes ?? []).map(({ remote, connected, patterns: read, error }) => ({
        remote: remote.name,
        host: remote.host,
        connected,
        ...(read !== undefined ? { patterns: [...read] } : {}),
        ...(error !== undefined ? { error } : {}),
      })),
      ...(patterns !== undefined ? { protected: [...patterns] } : {}),
    };
  }

  /** Read git and the forges again. One read at a time: a second caller waits for the one going on. */
  refresh(): Promise<void> {
    this.reading ??= this.read().finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  }

  private stale(): boolean {
    return this.time() - this.readAt > (this.failed ? RETRY_MS : STALE_MS);
  }

  private time(): number {
    return (this.source.clock ?? Date.now)();
  }

  private async read(): Promise<void> {
    const { integrations } = this.source.config();
    let failed = false;
    try {
      const git = this.source.git();
      const [defaults, remotes] = await Promise.all([git.defaultBranches(), projectRemotes(git as Git, integrations)]);
      this.defaults = defaults ?? this.defaults;
      this.remotes = await Promise.all(
        remotes.map(async (remote): Promise<RemoteRead> => {
          if (remote.connection === undefined) return { remote, connected: false };
          try {
            const provider = this.source.provider(remote.host);
            if (provider.protectedBranches === undefined) return { remote, connected: true, patterns: [] };
            return { remote, connected: true, patterns: await provider.protectedBranches(remote.repository) };
          } catch (error) {
            if (error instanceof NoForgeConnection) return { remote, connected: false };
            failed = true;
            // What it said last still holds: better known a while ago than not at all.
            const before = this.remotes?.find((read) => read.remote.name === remote.name && read.remote.url === remote.url)?.patterns;
            return { remote, connected: true, ...(before !== undefined ? { patterns: before } : {}), error: error instanceof Error ? error.message : String(error) };
          }
        }),
      );
    } catch {
      failed = true;
    }
    this.failed = failed;
    this.readAt = this.time();
  }
}
