import { providerForModelRef } from '@/config/providers'

import { isAccountScopedFault } from './provider-error'

// Per-turn record of provider accounts that rejected a request with an auth or
// billing fault. A provider id names one credential and one origin (the base
// URL override is per provider too), so every ref on a faulted provider is
// skipped for the rest of the turn while refs on other providers stay usable.
// This is what lets a chain like [gatewayA/x, gatewayB/x, google/y] reach the
// next provider instead of surfacing the first ref's 403, without replaying
// the same rejected account under another model id.
export class FaultedAccounts {
  private readonly providers = new Set<string>()

  record(ref: string, error: Error): boolean {
    if (!isAccountScopedFault(error.message)) return false
    this.providers.add(providerForModelRef(ref))
    return true
  }

  covers(ref: string): boolean {
    return this.providers.has(providerForModelRef(ref))
  }
}
