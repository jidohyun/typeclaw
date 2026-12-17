import { providerForModelRef } from '@/config/providers'

import { isAccountScopedFault, isModelRouteFault } from './provider-error'

// Per-turn record of provider accounts that rejected a request with an auth or
// billing fault. A provider id names one credential and one origin (the base
// URL override is per provider too), so every ref on a faulted provider is
// skipped for the rest of the turn while refs on other providers stay usable.
// This is what lets a chain like [gatewayA/x, gatewayB/x, google/y] reach the
// next provider instead of surfacing the first ref's 403, without replaying
// the same rejected account under another model id. A model-route fault (the
// provider does not serve that model id) skips only the failing ref.
export class FaultedAccounts {
  private readonly providers = new Set<string>()
  private readonly refs = new Set<string>()

  record(ref: string, error: Error): boolean {
    if (isAccountScopedFault(error.message)) {
      this.providers.add(providerForModelRef(ref))
      return true
    }
    if (isModelRouteFault(error.message)) {
      this.refs.add(ref)
      return true
    }
    return false
  }

  covers(ref: string): boolean {
    return this.refs.has(ref) || this.providers.has(providerForModelRef(ref))
  }
}
