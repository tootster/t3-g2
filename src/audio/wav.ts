/** The Even SDK records 16 kHz mono signed 16-bit little-endian PCM. */
const SAMPLE_RATE = 16_000
export const BYTES_PER_SECOND = SAMPLE_RATE * 2

export const durationMs = (pcm: Uint8Array) => Math.round((pcm.byteLength / BYTES_PER_SECOND) * 1000)

/** Peak amplitude, 0..32768. Used to refuse sending a recording of silence. */
export function peak(pcm: Uint8Array): number {
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength - (pcm.byteLength % 2))
  let max = 0
  for (let i = 0; i < view.byteLength; i += 2) max = Math.max(max, Math.abs(view.getInt16(i, true)))
  return max
}

export const MIN_SPEECH_MS = 500
/** Below this peak (of 32768) a recording is treated as silence: mic noise floor, not speech. */
export const SILENCE_PEAK = 250

export type AudioProblem = 'empty' | 'short' | 'silent'

/** Why a recording must not be sent, or null if it can be. */
export function audioProblem(pcm: Uint8Array): AudioProblem | null {
  if (pcm.byteLength < 2) return 'empty'
  if (durationMs(pcm) < MIN_SPEECH_MS) return 'short'
  if (peak(pcm) < SILENCE_PEAK) return 'silent'
  return null
}

export const AUDIO_PROBLEM_TEXT: Record<AudioProblem, string> = {
  empty: 'No audio captured. Try again.',
  short: 'Too short. Hold while you speak.',
  silent: "Didn't hear anything. Try again.",
}
