import { describe, expect, test } from 'bun:test'

import type { ModelRef } from '@/config/providers'

import type { AgentSession } from './index'
import { promptWithFallback } from './model-fallback'
import { isAccountScopedFault, isFailoverWorthy, wrapTransformContextWithLocalFailureMarker } from './provider-error'
import { ThrottleCircuit } from './throttle-circuit'
import { promptPersistentTurnWithFallback } from './turn-runner'

// Two refs on one provider share its account; the third is a different provider.
const GATEWAY_OPUS = 'anthropic/claude-opus-4-6' as ModelRef
const GATEWAY_SONNET = 'anthropic/claude-sonnet-5' as ModelRef
const OTHER_PROVIDER = 'fireworks/accounts/fireworks/routers/kimi-k2p6-turbo' as ModelRef

const PERMISSION_ERROR =
  '403 {"type":"error","error":{"type":"permission_error","message":"The client harness could not be verified"}}'
const QUOTA_ERROR = '429 insufficient_quota: You exceeded your current quota'
const CONTEXT_OVERFLOW = 'context_length_exceeded'

type Listener = (event: { type: string; message?: unknown }) => void

// One persistent session whose n-th prompt fails softly with `errors[n]`, or
// succeeds once the script runs out (the turn-runner path).
function scriptedSession(errors: string[]) {
  const listeners: Listener[] = []
  const loaded: ModelRef[] = []
  let prompts = 0
  const session = {
    prompt: async () => {
      const error = errors[prompts++]
      if (error === undefined) return
      for (const listener of listeners) {
        listener({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage: error } })
      }
    },
    subscribe: (listener: Listener) => {
      listeners.push(listener)
      return () => listeners.splice(listeners.indexOf(listener), 1)
    },
    abortRetry: () => {},
  } as unknown as AgentSession
  return { session, loaded, prompts: () => prompts }
}

async function runTurn(refs: ModelRef[], errors: string[]) {
  const fake = scriptedSession(errors)
  const result = await promptPersistentTurnWithFallback({
    refs,
    currentModelRef: refs[0]!,
    session: fake.session,
    text: 'hello',
    circuit: new ThrottleCircuit(),
    shouldFailover: (err) => isFailoverWorthy(err.message),
    setModelForRef: async (ref) => {
      fake.loaded.push(ref)
    },
  })
  return { result, loaded: fake.loaded, prompts: fake.prompts() }
}

describe('isAccountScopedFault', () => {
  test('auth, permission and billing/quota rejections are account faults', () => {
    expect(isAccountScopedFault(PERMISSION_ERROR)).toBe(true)
    expect(isAccountScopedFault('{"type":"permission_error"}')).toBe(true)
    expect(isAccountScopedFault('401 Unauthorized')).toBe(true)
    expect(isAccountScopedFault(QUOTA_ERROR)).toBe(true)
    expect(isAccountScopedFault('billing required')).toBe(true)
  })

  test('throttle, context overflow and local pre-request failures are not', async () => {
    const local = await wrapTransformContextWithLocalFailureMarker(async () => {
      throw new Error('tool echoed 401 Unauthorized')
    })([]).then(
      () => '',
      (err: unknown) => (err as Error).message,
    )
    expect(isAccountScopedFault('server_is_overloaded')).toBe(false)
    expect(isAccountScopedFault(`${CONTEXT_OVERFLOW} (403)`)).toBe(false)
    expect(isAccountScopedFault(local)).toBe(false)
  })
})

describe('promptPersistentTurnWithFallback account faults', () => {
  test('a permission_error fails over to a ref on a different provider', async () => {
    const { result, loaded } = await runTurn([GATEWAY_OPUS, OTHER_PROVIDER], [PERMISSION_ERROR])

    expect(result.success).toBe(true)
    expect(result.refUsed).toBe(OTHER_PROVIDER)
    expect(loaded).toEqual([OTHER_PROVIDER])
  })

  test('skips the remaining refs on the faulted provider and lands on a different one', async () => {
    const { result, loaded, prompts } = await runTurn(
      [GATEWAY_OPUS, GATEWAY_SONNET, OTHER_PROVIDER],
      [PERMISSION_ERROR],
    )

    expect(result.success).toBe(true)
    expect(result.attempts.map((attempt) => attempt.ref)).toEqual([GATEWAY_OPUS, OTHER_PROVIDER])
    expect(loaded).toEqual([OTHER_PROVIDER])
    expect(prompts).toBe(2)
  })

  test('surfaces the fault when only refs on the same provider remain', async () => {
    const { result, loaded, prompts } = await runTurn([GATEWAY_OPUS, GATEWAY_SONNET], [PERMISSION_ERROR])

    expect(result.success).toBe(false)
    expect(result.refUsed).toBe(GATEWAY_OPUS)
    expect(result.lastError?.message).toBe(PERMISSION_ERROR)
    expect(loaded).toEqual([])
    expect(prompts).toBe(1)
  })

  test('a quota fault on a same-account chain surfaces without trying the sibling ref', async () => {
    const { result, prompts } = await runTurn([GATEWAY_OPUS, GATEWAY_SONNET], [QUOTA_ERROR])

    expect(result.success).toBe(false)
    expect(result.lastError?.message).toBe(QUOTA_ERROR)
    expect(prompts).toBe(1)
  })

  test('context overflow still does not fail over, even to a different provider', async () => {
    const { result, loaded } = await runTurn([GATEWAY_OPUS, OTHER_PROVIDER], [CONTEXT_OVERFLOW])

    expect(result.success).toBe(false)
    expect(loaded).toEqual([])
  })
})

describe('promptWithFallback account faults', () => {
  test('skips same-provider refs after an account fault and fails over to a different provider', async () => {
    const created: ModelRef[] = []
    const result = await promptWithFallback({
      refs: [GATEWAY_OPUS, GATEWAY_SONNET, OTHER_PROVIDER],
      text: 'hello',
      shouldFailover: (err) => isFailoverWorthy(err.message),
      createSessionForRef: async (ref) => {
        created.push(ref)
        const fake = scriptedSession(ref === OTHER_PROVIDER ? [] : [PERMISSION_ERROR])
        return { session: fake.session, dispose: async () => {} }
      },
    })

    expect(result.success).toBe(true)
    expect(result.refUsed).toBe(OTHER_PROVIDER)
    expect(created).toEqual([GATEWAY_OPUS, OTHER_PROVIDER])
  })

  test('surfaces when every remaining ref shares the faulted account', async () => {
    const created: ModelRef[] = []
    const result = await promptWithFallback({
      refs: [GATEWAY_OPUS, GATEWAY_SONNET],
      text: 'hello',
      createSessionForRef: async (ref) => {
        created.push(ref)
        return { session: scriptedSession([QUOTA_ERROR]).session, dispose: async () => {} }
      },
    })

    expect(result.success).toBe(false)
    expect(result.lastError?.message).toBe(QUOTA_ERROR)
    expect(created).toEqual([GATEWAY_OPUS])
  })
})
