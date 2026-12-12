import type { MountainMeta } from '../components/diorama/types'

// Elevation of a dropped pin, read from the diorama bundle's height grid.
// Loaded on demand so the main bundle doesn't pull in proj4.
const cache = new Map<string, Promise<((lon: number, lat: number) => number) | null>>()

function load(slug: string) {
  let p = cache.get(slug)
  if (!p) {
    p = (async () => {
      try {
        const [{ makeXZ }, { makeSampler, sceneYToElevation }] = await Promise.all([
          import('../components/diorama/geo'),
          import('../components/diorama/terrain'),
        ])
        const meta: MountainMeta = await fetch(`/mountains/${slug}/meta.json`).then((r) => r.json())
        if (!meta.files.heights) return null
        const buf = await fetch(`/mountains/${slug}/${meta.files.heights}`).then((r) => r.arrayBuffer())
        const sample = makeSampler(meta, new Float32Array(buf))
        const xz = makeXZ(meta)
        return (lon: number, lat: number) => sceneYToElevation(meta, sample(...xz(lon, lat)))
      } catch {
        return null
      }
    })()
    cache.set(slug, p)
  }
  return p
}

/** Metres above sea level, or undefined when the mountain has no diorama bundle. */
export async function elevationAt(slug: string, lon: number, lat: number): Promise<number | undefined> {
  const f = await load(slug)
  return f ? Math.round(f(lon, lat)) : undefined
}
