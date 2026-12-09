import { describe, expect, test } from 'bun:test'

import { devSourceInstallAliasPath } from './dev-source-install-alias'

describe('devSourceInstallAliasPath', () => {
  test('mounts the checkout where the relative file: spec resolves from /agent', () => {
    expect(devSourceInstallAliasPath('/home/u/src/typeclaw', '/home/u/kanye-agent')).toBe('/src/typeclaw')
    expect(devSourceInstallAliasPath('/srv/src/typeclaw', '/srv/agents/coder')).toBe('/src/typeclaw')
  })

  test('adds no alias when the relative spec already resolves to the mirrored host path', () => {
    expect(devSourceInstallAliasPath('/typeclaw', '/agent-x')).toBeNull()
  })

  test('never lands inside /agent or on a system directory', () => {
    expect(devSourceInstallAliasPath('/home/u/agent/typeclaw', '/home/u/kanye')).toBeNull()
    expect(devSourceInstallAliasPath('/home/u/usr/typeclaw', '/home/u/kanye')).toBeNull()
    expect(devSourceInstallAliasPath('/srv/tmp/typeclaw', '/srv/agents/coder')).toBeNull()
  })
})
