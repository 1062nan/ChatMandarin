// A hold owns startup only until its matching release, cancellation, or unmount.
type HoldInput = number | 'space' | 'toggle'
type HoldPhase = 'starting' | 'recording'
type Hold = { input: HoldInput; phase: HoldPhase }

export class MicHold {
  private current: Hold | null = null

  get busy(): boolean { return this.current !== null }

  begin(input: HoldInput): Hold | null {
    if (this.current) return null
    const attempt: Hold = { input, phase: 'starting' }
    this.current = attempt
    return attempt
  }

  owns(input: HoldInput): boolean {
    return this.current?.input === input
  }

  isActive(attempt: Hold): boolean {
    return this.current === attempt
  }

  ready(attempt: Hold): boolean {
    if (!this.isActive(attempt)) return false
    attempt.phase = 'recording'
    return true
  }

  release(input: HoldInput): HoldPhase | null {
    if (!this.current || this.current.input !== input) return null
    const phase = this.current.phase
    this.current = null
    return phase
  }

  cancel(): boolean {
    const hadHold = this.busy
    this.current = null
    return hadHold
  }
}
