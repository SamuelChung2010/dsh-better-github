/** Resolve a registered workspace's main directory across supported DSH hosts. */

interface WorkspaceRecord {
  readonly path?: unknown
  readonly defaultEnvironmentId?: unknown
}

interface EnvironmentStore {
  mainDirectory?(id: string): unknown
}

interface WorkspaceRegistry {
  get?(id: string): WorkspaceRecord | undefined
  readonly environments?: EnvironmentStore | null
}

function directory(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * DSH 0.4 removes Workspace.path: a workspace owns an environment whose main
 * directory is its first resource. Older hosts only expose path.
 *
 * When the environment API is present, a missing workspace, missing
 * environment, or throwing mainDirectory() returns undefined instead of
 * guessing from a stale path or another configured directory.
 */
export function workspaceDirectory(provider: unknown, id: string): string | undefined {
  if (!provider || typeof provider !== 'object' || typeof id !== 'string' || id === '') return undefined
  const registry = provider as WorkspaceRegistry
  if (typeof registry.get !== 'function') return undefined
  let workspace: WorkspaceRecord | undefined
  try {
    workspace = registry.get(id)
  } catch {
    return undefined
  }
  if (!workspace || typeof workspace !== 'object') return undefined
  const environments = registry.environments
  if (environments !== undefined && environments !== null) {
    if (typeof environments.mainDirectory !== 'function') return undefined
    const environmentId = directory(workspace.defaultEnvironmentId)
    if (!environmentId) return undefined
    try {
      return directory(environments.mainDirectory.call(environments, environmentId))
    } catch {
      return undefined
    }
  }
  return directory(workspace.path)
}
