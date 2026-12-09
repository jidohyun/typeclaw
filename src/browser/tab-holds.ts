import type { Socket } from 'node:net'

import type { SessionFrames } from './session-frames'

export type Piped = {
  client: Socket
  frames: Pick<SessionFrames, 'hold' | 'release'>
  targets: ReadonlySet<string>
  webAuthnOn: (targetId: string) => boolean
  resetWebAuthn: (targetId: string) => void
}

export class TabHolds {
  readonly #held = new Map<string, number>()
  readonly #tracked = new Set<Piped>()
  readonly #paused = new Set<Piped>()
  #waiting: { targets: ReadonlySet<string>; done: () => void }[] = []

  hold(targetId: string): () => void {
    this.#held.set(targetId, (this.#held.get(targetId) ?? 0) + 1)
    this.recheck()
    let released = false
    return () => {
      if (released) return
      released = true
      const left = (this.#held.get(targetId) ?? 1) - 1
      if (left > 0) this.#held.set(targetId, left)
      else this.#held.delete(targetId)
      this.#settle()
    }
  }

  resetWebAuthn(targetId: string): void {
    for (const piped of this.#tracked) piped.resetWebAuthn(targetId)
  }

  webAuthnOn(targetId: string): boolean {
    for (const piped of this.#tracked) if (piped.webAuthnOn(targetId)) return true
    return false
  }

  holdsAny(targets: ReadonlySet<string>): boolean {
    for (const target of targets) if (this.#held.has(target)) return true
    return false
  }

  track(piped: Piped): void {
    this.#tracked.add(piped)
    piped.client.once('close', () => this.#tracked.delete(piped))
    this.recheck()
  }

  // A connection can attach to a tab after the hold began; its later commands wait too.
  recheck(): void {
    for (const piped of this.#tracked) {
      if (this.#paused.has(piped) || !this.holdsAny(piped.targets)) continue
      this.#paused.add(piped)
      // Its frames now wait in the relay, and its close is answered there, so a driver that disconnects now
      // detaches from Chrome once the hold ends.
      piped.frames.hold()
    }
  }

  onReleased(targets: ReadonlySet<string>, done: () => void): void {
    if (this.holdsAny(targets)) this.#waiting.push({ targets, done })
    else done()
  }

  #settle(): void {
    for (const piped of this.#paused) {
      if (this.holdsAny(piped.targets)) continue
      this.#paused.delete(piped)
      if (piped.client.destroyed) continue
      piped.frames.release()
    }
    const waiting = this.#waiting
    this.#waiting = []
    for (const wait of waiting) this.onReleased(wait.targets, wait.done)
  }
}
