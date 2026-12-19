import { expect, test } from 'bun:test'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Exercise the package scripts in isolation, without installing any dependencies.
test.each(['.', 'docs'])('native lint and format load the %s project settings', (project) => {
  const cwd = mkdtempSync(join(tmpdir(), 'typeclaw-native-tools-'))
  const run = (script: 'lint' | 'format' | 'format:check', ...args: string[]) =>
    Bun.spawnSync([process.execPath, 'run', script, ...args], { cwd })
  try {
    for (const config of ['package.json', '.oxlintrc.json', '.oxfmtrc.json']) {
      copyFileSync(join(import.meta.dir, '..', project, config), join(cwd, config))
    }
    writeFileSync(join(cwd, 'tsconfig.json'), '{ "compilerOptions": { "target": "esnext", "strict": true } }\n')
    const file = join(cwd, 'example.ts')
    writeFileSync(file, 'const unused=1;\nPromise.resolve("안녕");\n')

    const lint = run('lint', '--max-warnings=0', 'example.ts')
    expect(lint.exitCode).toBe(1)
    const diagnostics = lint.stdout.toString() + lint.stderr.toString()
    expect(diagnostics).toContain('no-unused-vars')
    expect(diagnostics).toContain('no-floating-promises')

    const check = run('format:check')
    expect(check.exitCode).toBe(1)
    expect(check.stdout.toString() + check.stderr.toString()).toContain('example.ts')
    expect(run('format').exitCode).toBe(0)
    expect(readFileSync(file, 'utf8')).toBe("const unused = 1\nPromise.resolve('안녕')\n")

    writeFileSync(file, "void Promise.resolve('안녕')\n")
    expect(run('lint', '--max-warnings=0', 'example.ts').exitCode).toBe(0)
    expect(run('format:check').exitCode).toBe(0)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
