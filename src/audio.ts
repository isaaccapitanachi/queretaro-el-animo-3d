import type { TimeOfDay, VehicleId, WeatherMode } from './types'

export class AnimoAudio {
  private ctx: AudioContext | null = null
  private engineOsc: OscillatorNode | null = null
  private engineSub: OscillatorNode | null = null
  private engineGain: GainNode | null = null
  private ambientGain: GainNode | null = null
  private ambientFilter: BiquadFilterNode | null = null
  private rainGain: GainNode | null = null
  private weather: WeatherMode = 'clear'
  private muted = false
  private started = false
  private chirpCooldown = 3.5
  private lastBumpMs = 0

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

    // --- 1. Vehicle Engine Synth ---
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 185

    const gain = this.ctx.createGain()
    gain.gain.value = this.muted ? 0 : 0.028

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

    // --- 2. Natural Querétaro City Ambient Soundscape (distant avenue traffic + breeze) ---
    const sr = this.ctx.sampleRate
    const bufLen = sr * 4
    const noiseBuf = this.ctx.createBuffer(1, bufLen, sr)
    const ch = noiseBuf.getChannelData(0)
    let b0 = 0, b1 = 0, b2 = 0
    for (let i = 0; i < bufLen; i++) {
      const white = Math.random() * 2 - 1
      b0 = 0.997 * b0 + white * 0.029
      b1 = 0.985 * b1 + white * 0.032
      b2 = 0.95 * b2 + white * 0.048
      ch[i] = (b0 + b1 + b2 + white * 0.012) * 1.4
    }

    const noiseSrc = this.ctx.createBufferSource()
    noiseSrc.buffer = noiseBuf
    noiseSrc.loop = true

    const ambFilter = this.ctx.createBiquadFilter()
    ambFilter.type = 'bandpass'
    ambFilter.frequency.value = 340
    ambFilter.Q.value = 0.65

    const ambGain = this.ctx.createGain()
    ambGain.gain.value = this.muted ? 0 : 0.042

    noiseSrc.connect(ambFilter)
    ambFilter.connect(ambGain)
    ambGain.connect(this.ctx.destination)
    noiseSrc.start()

    this.ambientFilter = ambFilter
    this.ambientGain = ambGain

    // --- 3. Cozy Soft Sunshower Rain Bed (bandpass-filtered noise, silent when clear/muted) ---
    const rainBuf = this.ctx.createBuffer(1, sr * 3, sr)
    const rch = rainBuf.getChannelData(0)
    let rLast = 0
    for (let i = 0; i < rch.length; i++) {
      const w = Math.random() * 2 - 1
      rLast = 0.72 * rLast + w * 0.28
      const patter = Math.random() > 0.9965 ? (Math.random() * 2 - 1) * 0.85 : 0
      rch[i] = rLast * 0.9 + w * 0.22 + patter * 0.35
    }
    const rainSrc = this.ctx.createBufferSource()
    rainSrc.buffer = rainBuf
    rainSrc.loop = true

    const rainFilter = this.ctx.createBiquadFilter()
    rainFilter.type = 'bandpass'
    rainFilter.frequency.value = 1480
    rainFilter.Q.value = 0.48

    const rainGain = this.ctx.createGain()
    rainGain.gain.value = !this.muted && this.weather === 'sunshower' ? 0.032 : 0.0

    rainSrc.connect(rainFilter)
    rainFilter.connect(rainGain)
    rainGain.connect(this.ctx.destination)
    rainSrc.start()

    this.rainGain = rainGain
  }

  public setWeather(mode: WeatherMode) {
    this.weather = mode
    if (this.ctx && this.rainGain) {
      const target = !this.muted && mode === 'sunshower' ? 0.032 : 0.0
      this.rainGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.45)
    }
  }

  public setMuted(m: boolean) {
    this.muted = m
    if (this.ctx) {
      const now = this.ctx.currentTime
      if (this.engineGain) {
        this.engineGain.gain.setTargetAtTime(m ? 0 : 0.028, now, 0.06)
      }
      if (this.ambientGain) {
        this.ambientGain.gain.setTargetAtTime(m ? 0 : 0.042, now, 0.08)
      }
      if (this.rainGain) {
        this.rainGain.gain.setTargetAtTime(!m && this.weather === 'sunshower' ? 0.032 : 0.0, now, 0.14)
      }
    }
  }

  public isMuted(): boolean {
    return this.muted
  }

  private playBirdChirp() {
    if (!this.ctx || this.muted) return
    const now = this.ctx.currentTime
    const notes = Math.random() > 0.45 ? 2 : 3
    const baseHz = 2400 + Math.random() * 1100
    for (let i = 0; i < notes; i++) {
      const start = now + i * (0.11 + Math.random() * 0.05)
      const dur = 0.075
      const osc = this.ctx.createOscillator()
      const gain = this.ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(baseHz, start)
      osc.frequency.exponentialRampToValueAtTime(baseHz * (1.28 + Math.random() * 0.16), start + dur * 0.45)
      osc.frequency.exponentialRampToValueAtTime(baseHz * 0.94, start + dur)

      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(0.012, start + 0.015)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur)

      osc.connect(gain)
      gain.connect(this.ctx.destination)
      osc.start(start)
      osc.stop(start + dur + 0.02)
    }
  }

  public playBump(intensity = 0.5) {
    if (!this.ctx || this.muted) return
    const nowMs = performance.now()
    if (nowMs - this.lastBumpMs < 240) return
    this.lastBumpMs = nowMs

    const now = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    const gain = this.ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(115, now)
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.16)
    const vol = Math.min(0.16, 0.05 + intensity * 0.1)
    gain.gain.setValueAtTime(vol, now)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18)
    osc.connect(gain)
    gain.connect(this.ctx.destination)
    osc.start(now)
    osc.stop(now + 0.2)
  }

  public updateEngine(
    speedAbs: number,
    throttling: boolean,
    vehicleId: VehicleId = 'animo',
    timeOfDay: TimeOfDay = 'day',
    dt = 0.016
  ) {
    if (!this.ctx || !this.engineOsc || !this.engineSub || !this.engineGain || this.muted) return
    const now = this.ctx.currentTime
    const rpmFactor = Math.min(1, speedAbs / 44)

    let baseFreq = 44 + rpmFactor * 78 + (throttling ? 10 : 0)
    let subMult = 1.98
    let baseVol = 0.024
    if (vehicleId === 'march') {
      baseFreq = 54 + rpmFactor * 88 + (throttling ? 12 : 0)
      subMult = 2.0
      baseVol = 0.018
    } else if (vehicleId === 'qrobus') {
      // Deep low diesel bus rumble!
      baseFreq = 31 + rpmFactor * 46 + (throttling ? 8 : 0)
      subMult = 1.5
      baseVol = 0.032
    }

    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.08)
    this.engineSub.frequency.setTargetAtTime(baseFreq * subMult, now, 0.08)
    const vol = baseVol + rpmFactor * 0.024 + (throttling ? 0.009 : 0)
    this.engineGain.gain.setTargetAtTime(vol, now, 0.08)

    if (this.ambientGain && this.ambientFilter) {
      const todMult = timeOfDay === 'night' ? 0.55 : timeOfDay === 'sunset' ? 0.88 : timeOfDay === 'golden' ? 0.96 : 1.0
      const windSwirl = Math.sin(now * 0.35) * 55 + Math.sin(now * 0.13) * 35
      this.ambientFilter.frequency.setTargetAtTime(300 + speedAbs * 7.5 + windSwirl, now, 0.2)
      this.ambientGain.gain.setTargetAtTime((0.036 + rpmFactor * 0.022) * todMult, now, 0.18)
    }

    if (timeOfDay !== 'night') {
      this.chirpCooldown -= dt
      if (this.chirpCooldown <= 0) {
        this.chirpCooldown = 4.5 + Math.random() * 6.5
        if (speedAbs < 28) this.playBirdChirp()
      }
    }
  }

  public playHorn(vehicleId: VehicleId = 'animo') {
    this.unlock()
    if (!this.ctx || this.muted) return
    const now = this.ctx.currentTime

    let notes: [number, number][] = [
      [0, 0.14],
      [0.19, 0.34]
    ]
    let f1 = 349.2
    let f2 = 440.0
    let bpHz = 920

    if (vehicleId === 'march') {
      notes = [
        [0, 0.11],
        [0.16, 0.22]
      ]
      f1 = 415.3
      f2 = 523.25
      bpHz = 1150
    } else if (vehicleId === 'qrobus') {
      // Deep powerful pneumatic Qrobús air horn!
      notes = [[0, 0.55]]
      f1 = 185.0
      f2 = 233.1
      bpHz = 520
    }

    for (const [offset, dur] of notes) {
      const start = now + offset
      const end = start + dur

      const filter = this.ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = bpHz
      filter.Q.value = 1.6

      const gain = this.ctx.createGain()
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(vehicleId === 'qrobus' ? 0.14 : 0.11, start + 0.02)
      gain.gain.setValueAtTime(vehicleId === 'qrobus' ? 0.13 : 0.1, end - 0.04)
      gain.gain.exponentialRampToValueAtTime(0.0001, end)

      const o1 = this.ctx.createOscillator()
      const o2 = this.ctx.createOscillator()
      o1.type = 'sawtooth'
      o2.type = 'sawtooth'
      o1.frequency.setValueAtTime(f1, start)
      o2.frequency.setValueAtTime(f2, start)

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
