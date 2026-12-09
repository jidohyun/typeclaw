import type { Socket } from 'node:net'

import { createCloseFrameFilter } from './ws-tap'

// A close frame with status 1000 (normal closure), unmasked as a server sends it.
const CLOSE_REPLY = Buffer.from([0x88, 0x02, 0x03, 0xe8])
// Bytes a held connection may queue before the relay stops reading it, which also stops it seeing that
// connection's close until the hold ends.
const MAX_HELD_BYTES = 4 * 1024 * 1024

export type SessionFrames = {
  fromClient: (chunk: Buffer) => void
  hold: () => void
  release: () => void
}

// Carries a session connection's frames to Chrome, except its close frame. Chrome detaches the session from its
// tabs when that frame reaches it, which would cut off a tab creation it still owes a reply and clear a held
// tab's authenticators. So the relay answers the close itself: the driver's disconnect completes at once, and
// Chrome's side ends only when the relay's own teardown destroys it. While held, frames wait here.
export function forwardSessionFrames(client: Socket, upstream: Socket): SessionFrames {
  let held = false
  let queued: Buffer[] = []
  let queuedBytes = 0
  let draining = false
  const flowControl = (written: boolean): void => {
    if (written || draining) return
    draining = true
    client.pause()
    upstream.once('drain', () => {
      draining = false
      if (!held || queuedBytes <= MAX_HELD_BYTES) client.resume()
    })
  }
  const pass = (bytes: Buffer): void => {
    if (!held) return flowControl(upstream.write(bytes))
    queued.push(bytes)
    queuedBytes += bytes.length
    if (queuedBytes > MAX_HELD_BYTES) client.pause()
  }
  const answerClose = (): void => {
    // Chrome's frames stop at the relay, which keeps reading them for the tab taps.
    upstream.unpipe(client)
    upstream.resume()
    client.end(CLOSE_REPLY)
  }
  return {
    fromClient: createCloseFrameFilter(pass, answerClose),
    hold: () => {
      held = true
    },
    release: () => {
      held = false
      const waiting = queued
      queued = []
      queuedBytes = 0
      let written = true
      for (const bytes of waiting) written = upstream.write(bytes)
      flowControl(written)
      if (written && !draining) client.resume()
    },
  }
}
