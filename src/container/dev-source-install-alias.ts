import { isAbsolute, posix, relative, sep } from 'node:path'

const AGENT_CONTAINER_DIR = '/agent'

const SYSTEM_TOP_DIRS = new Set([
  '',
  'agent',
  'bin',
  'dev',
  'etc',
  'home',
  'lib',
  'lib64',
  'opt',
  'proc',
  'root',
  'run',
  'sbin',
  'sys',
  'tmp',
  'usr',
  'var',
])

// POSIX dev mode declares `typeclaw: file:<rel>` relative to the agent folder.
// The mirror mount exposes the checkout at its host path, but inside the
// container the agent folder is `/agent`, so `<rel>` resolves elsewhere and a
// `bun add`/`bun install` run in `/agent` cannot link typeclaw: bun relinks
// node_modules/typeclaw to a store entry it never creates and every later
// spawn under it fails with ENOENT (typeclaw#20). Mounting the checkout again
// at the path `<rel>` names from `/agent` makes such an install resolve the
// same source the host does.
//
// Returns that container path, or null when the host path already serves
// (same path), or when the alias would land inside `/agent` or a system dir.
export function devSourceInstallAliasPath(devSourcePath: string, cwd: string): string | null {
  const rel = relative(cwd, devSourcePath)
  if (rel === '' || isAbsolute(rel)) return null
  const alias = posix.resolve(AGENT_CONTAINER_DIR, rel.split(sep).join(posix.sep))
  if (alias === devSourcePath || SYSTEM_TOP_DIRS.has(alias.split('/')[1] ?? '')) return null
  return alias
}
