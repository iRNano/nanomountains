import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Timeline clock. `speed` = track seconds per real second (e.g. 600 => 10 min/s).
 */
export function usePlayback(duration: number, initialSpeed = 600) {
  const [time, setTimeState] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(initialSpeed)
  const timeRef = useRef(0)

  const setTime = useCallback(
    (t: number) => {
      const v = Math.min(Math.max(t, 0), duration)
      timeRef.current = v
      setTimeState(v)
    },
    [duration],
  )

  useEffect(() => {
    if (!playing) return
    let raf = 0
    let last: number | null = null
    const tick = (now: number) => {
      // rAF timestamps can precede the effect start; never step backwards
      const dt = last == null ? 0 : Math.max(0, (now - last) / 1000)
      last = now
      const next = timeRef.current + dt * speed
      if (next >= duration) {
        setTime(duration)
        setPlaying(false)
        return
      }
      setTime(next)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed, duration, setTime])

  const toggle = useCallback(() => {
    if (!playing && timeRef.current >= duration) setTime(0) // replay from start
    setPlaying(!playing)
  }, [playing, duration, setTime])

  return { time, setTime, playing, setPlaying, toggle, speed, setSpeed }
}
