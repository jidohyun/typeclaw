import { lstatSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { InstallResult } from './run-bun-install'

// The agent folder is agent-writable: its root and workspace manifests, and
// its bunfig.toml and .npmrc. Host Bun runs there as the operator, so the
// agent must not reach host execution or host secrets through it:
// - `--ignore-scripts` stops every lifecycle script (root, workspace, and
//   dependency). The agent runs trusted scripts itself, in the sandbox.
// - `--config` points Bun at a private empty bunfig, so the agent's
//   bunfig.toml (including `[install.security] scanner`, a module Bun loads
//   during install) is never read.
// - `--backend=copyfile` keeps installed files off the host cache's inodes;
//   Linux defaults to hardlinks, and the agent can write node_modules.
// - .npmrc expands `${VAR}` from this env into registry auth headers, so the
//   child gets only what an install needs, never the operator's shell secrets.
//   Proxy and registry URLs stay because corporate networks and mirrors cannot
//   install without them, but one carrying credentials is refused rather than
//   exposed.
export function hostInstallFlags(cwd: string): string[] {
  return [`--linker=${installedLinker(cwd)}`, '--ignore-scripts', '--backend=copyfile']
}

// The linker always matches the tree already there. Bun 1.4.4+ honors
// `--linker` on an existing tree, so a hoisted refresh of the isolated tree the
// agent installed in the sandbox would re-lay it, and with `--ignore-scripts`
// the re-extracted packages lose the native binaries and postinstall output
// the sandbox built. Bun keeps the isolated store in node_modules/.bun.
//
// A tree without that store (none yet, or hoisted) stays hoisted: that
// sidesteps a deadlock in Bun 1.3.x's isolated linker, which hangs instead of
// erroring when a single package fetch fails (oven-sh/bun#26341,
// oven-sh/bun#29646), and is indistinguishable for an agent folder.
function installedLinker(cwd: string): 'isolated' | 'hoisted' {
  const store = lstatSync(join(cwd, 'node_modules', '.bun'), { throwIfNoEntry: false })
  return store?.isDirectory() === true ? 'isolated' : 'hoisted'
}

export function hostBunCommand(args: string[]): string[] {
  return ['bun', `--config=${join(operatorConfigDir(), 'bunfig.toml')}`, ...args]
}

let configDir: string | undefined

export function operatorConfigDir(): string {
  if (configDir === undefined) {
    const dir = mkdtempSync(join(tmpdir(), 'typeclaw-bun-'))
    writeFileSync(join(dir, 'bunfig.toml'), '')
    // `bun pm view` refuses to run without a manifest in its working directory.
    writeFileSync(join(dir, 'package.json'), '{"name":"typeclaw-registry-lookup","private":true}\n')
    configDir = dir
  }
  return configDir
}

const URL_ENV_NAMES = new Set(['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'BUN_CONFIG_REGISTRY', 'NPM_CONFIG_REGISTRY'])

const HOST_INSTALL_ENV_NAMES = new Set([
  'PATH',
  'PATHEXT',
  'HOME',
  'USER',
  'USERNAME',
  'LOGNAME',
  'SHELL',
  'TMPDIR',
  'TMP',
  'TEMP',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'COMSPEC',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'HOMEDRIVE',
  'HOMEPATH',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'ALL_PROXY',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'BUN_INSTALL',
  'BUN_INSTALL_CACHE_DIR',
  'BUN_INSTALL_GLOBAL_DIR',
  'BUN_CONFIG_REGISTRY',
  'NPM_CONFIG_REGISTRY',
  'XDG_CACHE_HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
])

export function hostInstallEnv(
  env: Record<string, string | undefined>,
): { ok: true; env: Record<string, string> } | { ok: false; reason: string } {
  const allowed: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    const upper = name.toUpperCase()
    if (value === undefined || !HOST_INSTALL_ENV_NAMES.has(upper)) continue
    if (URL_ENV_NAMES.has(upper) && value.includes('@')) {
      return {
        ok: false,
        reason: `${name} carries credentials in its URL. TypeClaw does not pass a credentialed URL to Bun in the agent folder, because the folder's agent-writable .npmrc can copy environment values into registry requests. Point ${name} at a URL without credentials (for a proxy, a local authenticating proxy; for a registry, a token in your user-level ~/.npmrc) and retry.`,
      }
    }
    allowed[name] = value
  }
  return { ok: true, env: allowed }
}

export async function runTimedBunProcess({
  cmd,
  cwd,
  env,
  timeoutMs,
  spawn,
  timeoutReason,
  failureReason,
}: {
  cmd: string[]
  cwd: string
  env: Record<string, string>
  timeoutMs: number
  spawn: typeof Bun.spawn
  timeoutReason: (seconds: number) => string
  failureReason: (code: number, stderr: string) => string
}): Promise<InstallResult> {
  const proc = spawn({ cmd, cwd, env, stdout: 'pipe', stderr: 'pipe' })
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    proc.kill('SIGKILL')
  }, timeoutMs)
  try {
    // Drain both pipes alongside exit: an undrained 'pipe' stdout/stderr holds
    // its fd (and can deadlock a child that fills the buffer) until GC. A drain
    // that rejects must not escape before the child is reaped — otherwise the
    // `finally` clears the timeout while the process is still alive. Kill and
    // await exit on any drain failure so the timer never disarms a live child.
    const stdoutDrain = new Response(proc.stdout).text()
    const stderrDrain = new Response(proc.stderr).text()
    let code: number
    let stderr: string
    try {
      ;[code, , stderr] = await Promise.all([proc.exited, stdoutDrain, stderrDrain])
    } catch (err) {
      proc.kill('SIGKILL')
      await Promise.allSettled([proc.exited, stdoutDrain, stderrDrain])
      throw err
    }
    if (timedOut) return { ok: false, reason: timeoutReason(timeoutMs / 1000) }
    if (code === 0) return { ok: true }
    return { ok: false, reason: failureReason(code, stderr) }
  } finally {
    clearTimeout(timeout)
  }
}
