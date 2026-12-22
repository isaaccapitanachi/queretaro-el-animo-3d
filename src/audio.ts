export class AnimoAudio {
  private ctx: AudioContext | null = null
  private engineOsc: OscillatorNode | null = null
  private engineSub: OscillatorNode | null = null
  private engineGain: GainNode | null = null
  private muted = false
  private started = false

  public unlock() {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume()
      }
      return
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return

    this.ctx = new AudioCtx()
    this.started = true

    // Gentle vintage 4-cylinder pickup engine purr
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 180

    const gain = this.ctx.createGain()
    gain.gain.value = this.muted ? 0 : 0.032

    const osc1 = this.ctx.createOscillator()
    osc1.type = 'sawtooth'
    osc1.frequency.value = 46

    const osc2 = this.ctx.createOscillator()
    osc2.type = 'triangle'
    osc2.frequency.value = 92

    osc1.connect(filter)
    osc2.connect(filter)
    filter.connect(gain)
    gain.connect(this.ctx.destination)

    osc1.start()
    osc2.start()

    this.engineOsc = osc1
    this.engineSub = osc2
    this.engineGain = gain
  }

  public setMuted(m: boolean) {
    this.muted = m
    if (this.engineGain && this.ctx) {
      this.engineGain.gain.setTargetAtTime(m ? 0 : 0.032, this.ctx.currentTime, 0.06)
    }
  }

  public isMuted(): boolean {
    return this.muted
  }

  public updateEngine(speedAbs: number, throttling: boolean) {
    if (!this.ctx || !this.engineOsc || !this.engineSub || !this.engineGain || this.muted) return
    const now = this.ctx.currentTime
    const rpmFactor = Math.min(1, speedAbs / 24)
    const baseFreq = 44 + rpmFactor * 64 + (throttling ? 10 : 0)
    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.08)
    this.engineSub.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.08)
    const vol = 0.024 + rpmFactor * 0.025 + (throttling ? 0.01 : 0)
    this.engineGain.gain.setTargetAtTime(vol, now, 0.08)
  }

  public playHorn() {
    this.unlock()
    if (!this.ctx || this.muted) return
    const now = this.ctx.currentTime

    // Classic cheerful Mexican pickup double-honk ("¡pi-piii!")
    const notes: [number, number][] = [
      [0, 0.14],
      [0.19, 0.34]
    ]

    for (const [offset, dur] of notes) {
      const start = now + offset
      const end = start + dur

      const filter = this.ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = 920
      filter.Q.value = 1.6

      const gain = this.ctx.createGain()
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.11, start + 0.02)
      gain.gain.setValueAtTime(0.1, end - 0.04)
      gain.gain.exponentialRampToValueAtTime(0.0001, end)

      // Classic dual-horn interval (F4 + A4 vintage Klaxon)
      const o1 = this.ctx.createOscillator()
      const o2 = this.ctx.createOscillator()
      o1.type = 'sawtooth'
      o2.type = 'sawtooth'
      o1.frequency.setValueAtTime(349.2, start)
      o2.frequency.setValueAtTime(440.0, start)

      o1.connect(filter)
      o2.connect(filter)
      filter.connect(gain)
      gain.connect(this.ctx.destination)

      o1.start(start)
      o2.start(start)
      o1.stop(end + 0.02)
      o2.stop(end + 0.02)
    }
  }
}
