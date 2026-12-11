import { useEffect, useState } from 'react'
import type { MountainMeta } from './types'

/** Returns scene-Y of the terrain surface at scene (x, z). Bilinear. */
export type HeightSampler = (x: number, z: number) => number

export function makeSampler(meta: MountainMeta, data: Float32Array): HeightSampler {
  const { rows, cols } = meta.grid
  const cell = meta.cell_size_m
  const hw = meta.size_m.width / 2
  const hd = meta.size_m.depth / 2
  return (x, z) => {
    const c = Math.min(Math.max((x + hw) / cell, 0), cols - 1.001)
    const r = Math.min(Math.max((z + hd) / cell, 0), rows - 1.001)
    const c0 = Math.floor(c)
    const r0 = Math.floor(r)
    const fc = c - c0
    const fr = r - r0
    const i = r0 * cols + c0
    return (
      data[i] * (1 - fc) * (1 - fr) +
      data[i + 1] * fc * (1 - fr) +
      data[i + cols] * (1 - fc) * fr +
      data[i + cols + 1] * fc * fr
    )
  }
}

/** Scene-Y back to metres above sea level. */
export const sceneYToElevation = (meta: MountainMeta, y: number) =>
  y / meta.vertical_exaggeration + meta.elevation.base_offset

export function useHeights(meta: MountainMeta | null, baseUrl: string) {
  const [sampler, setSampler] = useState<HeightSampler | null>(null)
  useEffect(() => {
    if (!meta?.files.heights) return
    let alive = true
    fetch(`${baseUrl}/${meta.slug}/${meta.files.heights}`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((buf) => alive && setSampler(() => makeSampler(meta, new Float32Array(buf))))
      .catch((e) => console.warn('[MountainDiorama] heights.bin not loaded:', e))
    return () => {
      alive = false
    }
  }, [meta, baseUrl])
  return sampler
}
