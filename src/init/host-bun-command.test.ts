import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { hostInstallFlags } from './host-bun-command'

describe('hostInstallFlags', () => {
  let agent: string

  beforeEach(async () => {
    agent = await mkdtemp(join(tmpdir(), 'typeclaw-host-flags-'))
  })

  afterEach(async () => {
    await rm(agent, { recursive: true, force: true })
  })

  test('keeps an isolated tree isolated', async () => {
    await mkdir(join(agent, 'node_modules', '.bun'), { recursive: true })

    expect(hostInstallFlags(agent)).toEqual(['--linker=isolated', '--ignore-scripts', '--backend=copyfile'])
  })

  test('installs hoisted when there is no tree yet or the tree is hoisted', async () => {
    expect(hostInstallFlags(agent)).toEqual(['--linker=hoisted', '--ignore-scripts', '--backend=copyfile'])

    await mkdir(join(agent, 'node_modules', 'zod'), { recursive: true })
    expect(hostInstallFlags(agent)).toEqual(['--linker=hoisted', '--ignore-scripts', '--backend=copyfile'])
  })

  test('does not take a file named .bun for the isolated store', async () => {
    await mkdir(join(agent, 'node_modules'), { recursive: true })
    await writeFile(join(agent, 'node_modules', '.bun'), '')

    expect(hostInstallFlags(agent)).toEqual(['--linker=hoisted', '--ignore-scripts', '--backend=copyfile'])
  })
})
