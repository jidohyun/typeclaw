import { expect, test } from 'bun:test'

import { normalizeContext } from '@earendil-works/pi-ai'
import { streamSimple } from '@earendil-works/pi-ai/api/google-generative-ai'

import { KNOWN_PROVIDERS } from '@/config/providers'

import { normalizeProviderToolSampling } from './provider-tool-sampling'

test('sends the complete tool schemas in automatic mode despite built-in strict preferences', async () => {
  const parameters = { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }
  let captured: unknown
  const stream = streamSimple(
    Object.values(KNOWN_PROVIDERS.google.models)[0]!,
    normalizeContext({
      messages: [{ role: 'user', content: 'Read a file', timestamp: 0 }],
      tools: [
        {
          name: 'read',
          description: 'Read a file',
          parameters,
          constrainedSampling: { type: 'json_schema', strict: 'prefer' },
        },
      ],
    }),
    {
      apiKey: 'test-key',
      onPayload: (payload, model) => {
        captured = normalizeProviderToolSampling(model.api, payload)
        throw new Error('request captured before network')
      },
    },
  )
  await stream.result()
  expect(captured).toMatchObject({
    config: {
      tools: [{ functionDeclarations: [{ name: 'read', parametersJsonSchema: parameters }] }],
      toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
    },
  })
})

test.each(['AUTO', 'ANY', 'NONE'])('preserves explicit %s tool selection', (mode) => {
  const payload = { config: { toolConfig: { functionCallingConfig: { mode } } } }
  expect(normalizeProviderToolSampling('google-generative-ai', payload)).toBe(payload)
})

test('preserves other APIs and does not mutate shared provider payloads', () => {
  const payload = {
    config: { tools: [], toolConfig: { functionCallingConfig: { mode: 'VALIDATED', allowedFunctionNames: ['read'] } } },
  }
  expect(normalizeProviderToolSampling('openai-responses', payload)).toBe(payload)
  expect(normalizeProviderToolSampling('google-generative-ai', payload)).toMatchObject({
    config: {
      tools: [],
      toolConfig: { functionCallingConfig: { mode: 'AUTO', allowedFunctionNames: ['read'] } },
    },
  })
  expect(payload.config.toolConfig.functionCallingConfig.mode).toBe('VALIDATED')
})
