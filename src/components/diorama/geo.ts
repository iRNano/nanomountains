import proj4 from 'proj4'
import type { MountainMeta, Vec3 } from './types'

function utmDef(meta: MountainMeta) {
  const zone = Number(meta.crs.split(':')[1])
  const south = zone > 32700
  return `+proj=utm +zone=${zone % 100} ${south ? '+south ' : ''}+datum=WGS84 +units=m +no_defs`
}

/** lon/lat -> scene x/z (metres from the bundle origin). */
export function makeXZ(meta: MountainMeta) {
  const toUtm = proj4('EPSG:4326', utmDef(meta))
  return (lon: number, lat: number): [number, number] => {
    const [e, n] = toUtm.forward([lon, lat])
    return [e - meta.origin.easting, -(n - meta.origin.northing)]
  }
}

/** scene x/z -> lon/lat */
export function makeLonLat(meta: MountainMeta) {
  const toUtm = proj4('EPSG:4326', utmDef(meta))
  return (x: number, z: number): [number, number] =>
    toUtm.inverse([x + meta.origin.easting, -z + meta.origin.northing]) as [number, number]
}

/**
 * lon/lat/elevation -> scene coordinates using the GPX elevation.
 * Prefer buildTrack() (drapes on the terrain) for display.
 */
export function makeProjector(meta: MountainMeta) {
  const xz = makeXZ(meta)
  return (lon: number, lat: number, ele: number, liftM = 8): Vec3 => {
    const [x, z] = xz(lon, lat)
    return [x, (ele - meta.elevation.base_offset) * meta.vertical_exaggeration + liftM, z]
  }
}
