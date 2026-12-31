/** Two short tones again and again, made here, so that no sound file has to be loaded. */
export function startTones(kind: "incoming" | "outgoing"): () => void {
  const audio = new AudioContext()
  const [pitches, loudness, pause] =
    kind === "incoming" ? [[660, 880], 0.18, 2_200] : [[440, 440], 0.05, 3_500]
  const play = () => {
    pitches.forEach((pitch, index) => {
      const start = audio.currentTime + index * 0.45
      const tone = audio.createOscillator()
      const volume = audio.createGain()
      tone.frequency.value = pitch
      volume.gain.setValueAtTime(0, start)
      volume.gain.linearRampToValueAtTime(loudness, start + 0.03)
      volume.gain.linearRampToValueAtTime(0, start + 0.4)
      tone.connect(volume).connect(audio.destination)
      tone.start(start)
      tone.stop(start + 0.42)
    })
  }
  play()
  const timer = setInterval(play, pause)
  return () => {
    clearInterval(timer)
    // A browser that never let it start closes it as well.
    audio.close().catch(() => {})
  }
}
