import type { Api } from '@earendil-works/pi-ai'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Pi promotes built-in strict-sampling preferences to VALIDATED for the entire
// Google catalog. VALIDATED rejects some combined dynamic tool catalogs. AUTO
// accepts the same schemas; execution still validates arguments.
export function normalizeProviderToolSampling(api: Api, payload: unknown): unknown {
  if (api !== 'google-generative-ai' || !isRecord(payload)) return payload
  const config = payload.config
  if (!isRecord(config) || !isRecord(config.toolConfig)) return payload
  const toolConfig = config.toolConfig
  const functionCallingConfig = toolConfig.functionCallingConfig
  if (!isRecord(functionCallingConfig) || functionCallingConfig.mode !== 'VALIDATED') return payload
  return {
    ...payload,
    config: {
      ...config,
      toolConfig: {
        ...toolConfig,
        functionCallingConfig: { ...functionCallingConfig, mode: 'AUTO' },
      },
    },
  }
}
