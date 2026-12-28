import type { Point2D } from '../types/cmr'

/** Distance between two 2D normalized points */
export function dist2D(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/** Clamp point safely inside normalized image canvas */
function clampPt(p: Point2D): Point2D {
  return {
    x: Number(Math.max(0.02, Math.min(0.98, p.x)).toFixed(4)),
    y: Number(Math.max(0.02, Math.min(0.98, p.y)).toFixed(4)),
  }
}

/** Resample a closed polygon to `targetCount` evenly-spaced points along its perimeter */
export function resampleClosedPolygon(pts: Point2D[], targetCount = 18): Point2D[] {
  if (pts.length < 3) return pts
  const n = pts.length
  const cumLen: number[] = [0]
  let total = 0
  for (let i = 0; i < n; i++) {
    const next = pts[(i + 1) % n]
    total += dist2D(pts[i], next)
    cumLen.push(total)
  }
  if (total < 1e-5) return pts

  const out: Point2D[] = []
  let seg = 0
  for (let k = 0; k < targetCount; k++) {
    const targetDist = (k / targetCount) * total
    while (seg < n - 1 && cumLen[seg + 1] < targetDist) {
      seg++
    }
    const segStart = cumLen[seg]
    const segLen = Math.max(1e-7, cumLen[seg + 1] - segStart)
    const t = Math.max(0, Math.min(1, (targetDist - segStart) / segLen))
    const p0 = pts[seg]
    const p1 = pts[(seg + 1) % n]
    out.push(
      clampPt({
        x: p0.x + (p1.x - p0.x) * t,
        y: p0.y + (p1.y - p0.y) * t,
      })
    )
  }
  return out
}

/** Signed polygon area (Shoelace) */
export function signedPolygonArea(pts: Point2D[]): number {
  if (pts.length < 3) return 0
  let sum = 0
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length
    sum += pts[i].x * pts[j].y - pts[j].x * pts[i].y
  }
  return sum * 0.5
}

/**
 * Ensure strictly clockwise winding order (in canvas coords where +y is down) and rotate starting
 * index so vertex 0 is always closest to 12 o'clock (topmost relative to centroid).
 * Prevents contour twisting or septum overlap when interpolating ED <-> ES phases!
 */
export function normalizeContourOrientation(pts: Point2D[]): Point2D[] {
  if (pts.length < 3) return pts
  // In screen coordinates (+x right, +y down), positive shoelace area = clockwise
  const ordered = signedPolygonArea(pts) < 0 ? [...pts].reverse() : [...pts]
  let topIdx = 0
  let minY = Infinity
  for (let i = 0; i < ordered.length; i++) {
    if (ordered[i].y < minY) {
      minY = ordered[i].y
      topIdx = i
    }
  }
  if (topIdx === 0) return ordered
  return [...ordered.slice(topIdx), ...ordered.slice(0, topIdx)]
}

/**
 * Push any RV contour vertex that drifted inside LV Epicardium (e.g. from curve smoothing)
 * cleanly outward so RV contour NEVER overlaps LV myocardium!
 */
export function enforceOutsidePolygon(
  rvPts: Point2D[],
  lvEpiPts: Point2D[],
  minGapNorm = 0.005
): Point2D[] {
  if (rvPts.length < 3 || lvEpiPts.length < 3) return rvPts
  const lvCx = lvEpiPts.reduce((a, p) => a + p.x, 0) / lvEpiPts.length
  const lvCy = lvEpiPts.reduce((a, p) => a + p.y, 0) / lvEpiPts.length

  // Precompute angular radius profile of LV Epi (72 bins = 5 deg resolution)
  const bins = 72
  const lvMaxR = new Float32Array(bins)
  for (const p of lvEpiPts) {
    const ang = ((Math.atan2(p.y - lvCy, p.x - lvCx) * 180) / Math.PI + 360) % 360
    const b = Math.floor((ang / 360) * bins) % bins
    const r = Math.hypot(p.x - lvCx, p.y - lvCy)
    if (r > lvMaxR[b]) lvMaxR[b] = r
  }
  // Fill any empty angular bins by linear interpolation from neighbors
  for (let b = 0; b < bins; b++) {
    if (lvMaxR[b] === 0) {
      let prev = b
      let next = b
      for (let k = 1; k < bins; k++) {
        if (lvMaxR[(b - k + bins) % bins] > 0) {
          prev = (b - k + bins) % bins
          break
        }
      }
      for (let k = 1; k < bins; k++) {
        if (lvMaxR[(b + k) % bins] > 0) {
          next = (b + k) % bins
          break
        }
      }
      lvMaxR[b] = 0.5 * (lvMaxR[prev] + lvMaxR[next])
    }
  }

  return rvPts.map((p) => {
    const dx = p.x - lvCx
    const dy = p.y - lvCy
    const r = Math.hypot(dx, dy)
    if (r < 1e-6) return p
    const ang = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360
    const b = Math.floor((ang / 360) * bins) % bins
    const minAllowedR = lvMaxR[b] + minGapNorm
    if (r < minAllowedR || isPointInPolygon(p, lvEpiPts)) {
      const targetR = Math.max(r, minAllowedR)
      return clampPt({
        x: lvCx + (dx / r) * targetR,
        y: lvCy + (dy / r) * targetR,
      })
    }
    return p
  })
}

/** Smooth a closed polygon with gentle area preservation (silky cvi42 curves without shrinking) */
export function smoothClosedPolygon(pts: Point2D[], iterations = 2): Point2D[] {
  if (pts.length < 4) return pts
  const origArea = Math.abs(signedPolygonArea(pts))
  let curr = pts.map((p) => ({ ...p }))

  for (let iter = 0; iter < iterations; iter++) {
    const n = curr.length
    const next: Point2D[] = new Array(n)
    for (let i = 0; i < n; i++) {
      const prev = curr[(i - 1 + n) % n]
      const c = curr[i]
      const nxt = curr[(i + 1) % n]
      next[i] = {
        x: 0.22 * prev.x + 0.56 * c.x + 0.22 * nxt.x,
        y: 0.22 * prev.y + 0.56 * c.y + 0.22 * nxt.y,
      }
    }
    curr = next
  }

  // Compensate tiny shrinkage so repeated smoothing keeps exact ventricular volume
  const newArea = Math.abs(signedPolygonArea(curr))
  if (origArea > 1e-6 && newArea > 1e-6) {
    const scale = Math.min(1.06, Math.max(0.96, Math.sqrt(origArea / newArea)))
    const cx = curr.reduce((a, p) => a + p.x, 0) / curr.length
    const cy = curr.reduce((a, p) => a + p.y, 0) / curr.length
    curr = curr.map((p) =>
      clampPt({
        x: cx + (p.x - cx) * scale,
        y: cy + (p.y - cy) * scale,
      })
    )
  } else {
    curr = curr.map(clampPt)
  }
  return normalizeContourOrientation(curr)
}

/**
 * Smart Point Drag with optional soft neighbor feathering so dragging 1 node never makes jagged spikes.
 */
export function dragContourNodeSmooth(
  pts: Point2D[],
  pointIdx: number,
  newPt: Point2D,
  softNeighbors = true
): Point2D[] {
  if (pointIdx < 0 || pointIdx >= pts.length) return pts
  const n = pts.length
  const old = pts[pointIdx]
  const dx = newPt.x - old.x
  const dy = newPt.y - old.y
  return pts.map((p, idx) => {
    if (idx === pointIdx) return clampPt(newPt)
    if (!softNeighbors || n < 6) return p
    const cyclicDist = Math.min((idx - pointIdx + n) % n, (pointIdx - idx + n) % n)
    if (cyclicDist === 1) {
      return clampPt({ x: p.x + dx * 0.34, y: p.y + dy * 0.34 })
    }
    if (cyclicDist === 2) {
      return clampPt({ x: p.x + dx * 0.1, y: p.y + dy * 0.1 })
    }
    return p
  })
}

/**
 * Circle cvi42-style Clay Nudge Brush:
 * Pushes any contour vertices inside the circular brush smoothly out to the brush rim!
 * - Place brush inside chamber & push outward -> expands wall cleanly
 * - Place brush outside chamber & push inward -> indents wall cleanly
 */
export function applyBrushNudge(
  pts: Point2D[],
  cursor: Point2D,
  radiusNorm: number
): Point2D[] {
  if (pts.length < 4) return pts
  // Upsample temporarily for buttery-smooth local bending, then resample cleanly back
  const dense = resampleClosedPolygon(pts, Math.max(36, pts.length * 2))
  let touched = false

  const nudged = dense.map((p) => {
    const dx = p.x - cursor.x
    const dy = p.y - cursor.y
    const d = Math.hypot(dx, dy)
    if (d < radiusNorm && d > 1e-6) {
      touched = true
      const pushDist = radiusNorm * 1.015
      return clampPt({
        x: cursor.x + (dx / d) * pushDist,
        y: cursor.y + (dy / d) * pushDist,
      })
    }
    return p
  })

  if (!touched) return pts
  const targetN = Math.max(16, Math.min(22, pts.length))
  return smoothClosedPolygon(resampleClosedPolygon(nudged, targetN), 1)
}

/** Point-in-polygon ray-casting test */
export function isPointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  if (poly.length < 3) return false
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x
    const yi = poly[i].y
    const xj = poly[j].x
    const yj = poly[j].y
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi
    if (intersect) inside = !inside
  }
  return inside
}

/** Rasterize a normalized closed polygon (0..1) into a binary grid of size w x h */
export function rasterizePolygonToMask(poly: Point2D[], w: number, h: number): Uint8Array {
  const mask = new Uint8Array(w * h)
  if (poly.length < 3) return mask
  let minY = h - 1
  let maxY = 0
  for (const p of poly) {
    const py = Math.floor(p.y * (h - 1))
    if (py < minY) minY = py
    if (py > maxY) maxY = py
  }
  minY = Math.max(0, minY)
  maxY = Math.min(h - 1, maxY)

  const n = poly.length
  const xs: number[] = []
  for (let y = minY; y <= maxY; y++) {
    const ny = (y + 0.5) / h
    xs.length = 0
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const y1 = poly[i].y
      const y2 = poly[j].y
      if ((y1 <= ny && y2 > ny) || (y2 <= ny && y1 > ny)) {
        const x = poly[i].x + ((ny - y1) / (y2 - y1)) * (poly[j].x - poly[i].x)
        xs.push(x * w)
      }
    }
    xs.sort((a, b) => a - b)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xStart = Math.max(0, Math.floor(xs[k]))
      const xEnd = Math.min(w - 1, Math.ceil(xs[k + 1]))
      const rowOff = y * w
      for (let x = xStart; x <= xEnd; x++) {
        mask[rowOff + x] = 1
      }
    }
  }
  return mask
}

/** Keep only the largest 4-connected foreground component and fill all interior holes (bridges RV trabeculae!) */
export function cleanBinaryMaskLargestFilled(mask: Uint8Array, w: number, h: number): Uint8Array {
  const total = w * h
  const visited = new Uint8Array(total)
  const queue = new Int32Array(total)

  let bestStart = -1
  let bestCount = 0
  const compIds = new Int32Array(total)
  let currentComp = 0
  let bestComp = 0

  for (let i = 0; i < total; i++) {
    if (mask[i] === 0 || visited[i]) continue
    currentComp++
    let head = 0
    let tail = 0
    queue[tail++] = i
    visited[i] = 1
    compIds[i] = currentComp

    while (head < tail) {
      const idx = queue[head++]
      const x = idx % w
      const y = (idx - x) / w
      if (x > 0 && mask[idx - 1] && !visited[idx - 1]) {
        visited[idx - 1] = 1
        compIds[idx - 1] = currentComp
        queue[tail++] = idx - 1
      }
      if (x + 1 < w && mask[idx + 1] && !visited[idx + 1]) {
        visited[idx + 1] = 1
        compIds[idx + 1] = currentComp
        queue[tail++] = idx + 1
      }
      if (y > 0 && mask[idx - w] && !visited[idx - w]) {
        visited[idx - w] = 1
        compIds[idx - w] = currentComp
        queue[tail++] = idx - w
      }
      if (y + 1 < h && mask[idx + w] && !visited[idx + w]) {
        visited[idx + w] = 1
        compIds[idx + w] = currentComp
        queue[tail++] = idx + w
      }
    }

    if (tail > bestCount) {
      bestCount = tail
      bestComp = currentComp
      bestStart = i
    }
  }

  const out = new Uint8Array(total)
  if (bestStart < 0 || bestCount < 8) return out

  for (let i = 0; i < total; i++) {
    if (compIds[i] === bestComp) out[i] = 1
  }

  // Flood-fill exterior background from border -> anything unreachable is an interior hole -> fill to 1!
  const exterior = new Uint8Array(total)
  let head = 0
  let tail = 0
  const pushIfBg = (idx: number) => {
    if (out[idx] === 0 && !exterior[idx]) {
      exterior[idx] = 1
      queue[tail++] = idx
    }
  }
  for (let x = 0; x < w; x++) {
    pushIfBg(x)
    pushIfBg((h - 1) * w + x)
  }
  for (let y = 0; y < h; y++) {
    pushIfBg(y * w)
    pushIfBg(y * w + (w - 1))
  }
  while (head < tail) {
    const idx = queue[head++]
    const x = idx % w
    const y = (idx - x) / w
    if (x > 0) pushIfBg(idx - 1)
    if (x + 1 < w) pushIfBg(idx + 1)
    if (y > 0) pushIfBg(idx - w)
    if (y + 1 < h) pushIfBg(idx + w)
  }
  for (let i = 0; i < total; i++) {
    if (!exterior[i]) out[i] = 1
  }
  return out
}

/** 3x3 morphological closing (dilate -> erode) to bridge RV trabeculations & moderator bands cleanly */
export function morphCloseMask(mask: Uint8Array, w: number, h: number, radius = 1): Uint8Array {
  const dil = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let any = 0
      for (let dy = -radius; dy <= radius && !any; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        const row = yy * w
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = x + dx
          if (xx >= 0 && xx < w && mask[row + xx]) {
            any = 1
            break
          }
        }
      }
      dil[y * w + x] = any
    }
  }
  const ero = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let all = 1
      for (let dy = -radius; dy <= radius && all; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) {
          all = 0
          break
        }
        const row = yy * w
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= w || !dil[row + xx]) {
            all = 0
            break
          }
        }
      }
      ero[y * w + x] = all
    }
  }
  return ero
}

/** 3x3 morphological opening (erode -> dilate) to snip narrow leak bridges into chest wall fat */
export function morphOpenMask(mask: Uint8Array, w: number, h: number, radius = 1): Uint8Array {
  const ero = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let all = 1
      for (let dy = -radius; dy <= radius && all; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) {
          all = 0
          break
        }
        const row = yy * w
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= w || !mask[row + xx]) {
            all = 0
            break
          }
        }
      }
      ero[y * w + x] = all
    }
  }
  const dil = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let any = 0
      for (let dy = -radius; dy <= radius && !any; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        const row = yy * w
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = x + dx
          if (xx >= 0 && xx < w && ero[row + xx]) {
            any = 1
            break
          }
        }
      }
      dil[y * w + x] = any
    }
  }
  return dil
}

/**
 * Trace clean outer boundary of a binary mask via Moore-Neighbor tracing and return a smooth
 * resampled normalized contour (0..1). Used by BOTH Paint/Arsiran Brush and Smart RV Auto-Segmentation!
 */
export function extractContourFromBinaryMask(
  rawMask: Uint8Array,
  w: number,
  h: number,
  targetCount = 18
): Point2D[] {
  const mask = cleanBinaryMaskLargestFilled(rawMask, w, h)

  // Find topmost-leftmost foreground pixel
  let startX = -1
  let startY = -1
  for (let y = 1; y < h - 1 && startX < 0; y++) {
    const row = y * w
    for (let x = 1; x < w - 1; x++) {
      if (mask[row + x]) {
        startX = x
        startY = y
        break
      }
    }
  }
  if (startX < 0) return []

  // Clockwise 8-neighborhood offsets starting from West (index 0)
  const dx = [-1, -1, 0, 1, 1, 1, 0, -1]
  const dy = [0, -1, -1, -1, 0, 1, 1, 1]

  const boundary: Point2D[] = []
  let cx = startX
  let cy = startY
  let enterDir = 0 // Entered from West (background)
  const maxSteps = w * h * 2

  for (let step = 0; step < maxSteps; step++) {
    boundary.push({ x: (cx + 0.5) / w, y: (cy + 0.5) / h })
    let found = false
    for (let k = 0; k < 8; k++) {
      const dir = (enterDir + k) % 8
      const nx = cx + dx[dir]
      const ny = cy + dy[dir]
      if (nx >= 0 && nx < w && ny >= 0 && ny < h && mask[ny * w + nx]) {
        cx = nx
        cy = ny
        // Next search starts from the previous neighbor in clockwise order (backtrack 2 steps)
        enterDir = (dir + 5) % 8
        found = true
        break
      }
    }
    if (!found) break
    if (cx === startX && cy === startY && step > 2) break
  }

  if (boundary.length < 6) return []
  const resampled = resampleClosedPolygon(boundary, targetCount)
  return smoothClosedPolygon(resampled, 2)
}

/**
 * True Arsiran / Paint-to-Contour Brush (Add '+' or Erase '-'):
 * Rasterizes the existing contour, paints/erases along the user's brush stroke, and extracts a clean smooth contour!
 * Even works from an EMPTY contour (paint a brand-new RV chamber from scratch in 2 seconds!).
 */
export function applyBrushPaintMask(
  existingPts: Point2D[],
  strokePts: Point2D[],
  brushRadiusNorm: number,
  mode: 'add' | 'erase',
  targetCount = 18
): Point2D[] {
  if (strokePts.length === 0) return existingPts
  const size = 160
  const mask =
    existingPts.length >= 3
      ? rasterizePolygonToMask(existingPts, size, size)
      : new Uint8Array(size * size)

  const val = mode === 'add' ? 1 : 0
  const rPx = Math.max(2, brushRadiusNorm * size)
  const r2 = rPx * rPx

  const stampCircle = (nx: number, ny: number) => {
    const cx = nx * size
    const cy = ny * size
    const x0 = Math.max(1, Math.floor(cx - rPx))
    const x1 = Math.min(size - 2, Math.ceil(cx + rPx))
    const y0 = Math.max(1, Math.floor(cy - rPx))
    const y1 = Math.min(size - 2, Math.ceil(cy + rPx))
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy
      const row = y * size
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx
        if (dx * dx + dy * dy <= r2) {
          mask[row + x] = val
        }
      }
    }
  }

  // Interpolate smoothly between stroke samples so fast mouse drags never leave gaps
  for (let i = 0; i < strokePts.length; i++) {
    const a = strokePts[i]
    stampCircle(a.x, a.y)
    if (i + 1 < strokePts.length) {
      const b = strokePts[i + 1]
      const segDist = dist2D(a, b) * size
      const steps = Math.max(1, Math.ceil(segDist / Math.max(1.5, rPx * 0.4)))
      for (let s = 1; s < steps; s++) {
        const t = s / steps
        stampCircle(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
      }
    }
  }

  return extractContourFromBinaryMask(mask, size, size, targetCount)
}

/**
 * Circle cvi42-style Freehand Draw / Partial Redraw:
 * - Draw a closed loop (or draw when contour is empty) -> creates/replaces the whole contour cleanly.
 * - Draw a partial curve along one wall (e.g. just the RV free wall!) -> seamlessly splices into existing contour!
 */
export function applyFreehandRedraw(
  existingPts: Point2D[],
  strokePts: Point2D[],
  targetCount = 18
): Point2D[] {
  if (strokePts.length < 3) return existingPts

  // Compute stroke length
  let strokeLen = 0
  for (let i = 1; i < strokePts.length; i++) {
    strokeLen += dist2D(strokePts[i - 1], strokePts[i])
  }
  if (strokeLen < 0.025) return existingPts

  const endGap = dist2D(strokePts[0], strokePts[strokePts.length - 1])
  const isClosedLoop = existingPts.length < 4 || endGap < Math.max(0.045, strokeLen * 0.24)

  if (isClosedLoop) {
    return smoothClosedPolygon(resampleClosedPolygon(strokePts, targetCount), 2)
  }

  // Partial Redraw: splice strokePts into existingPts replacing the arc closest to stroke midpoint!
  const n = existingPts.length
  const findClosestIdx = (pt: Point2D): number => {
    let best = 0
    let bestD = Infinity
    for (let i = 0; i < n; i++) {
      const d = dist2D(existingPts[i], pt)
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
    return best
  }

  const iStart = findClosestIdx(strokePts[0])
  const iEnd = findClosestIdx(strokePts[strokePts.length - 1])
  if (iStart === iEnd) {
    return smoothClosedPolygon(resampleClosedPolygon(strokePts, targetCount), 2)
  }

  // Build forward arc (iStart -> ... -> iEnd) and backward arc (iStart -> ... -> iEnd going backwards)
  const fwdArc: Point2D[] = []
  for (let k = iStart; k !== iEnd; k = (k + 1) % n) {
    fwdArc.push(existingPts[k])
  }
  const bwdArc: Point2D[] = []
  for (let k = iStart; k !== iEnd; k = (k - 1 + n) % n) {
    bwdArc.push(existingPts[k])
  }

  // Replace whichever existing arc is closer to the stroke midpoint (i.e. the wall the user just redrew!)
  const midStroke = strokePts[Math.floor(strokePts.length / 2)]
  const avgDistToMid = (arc: Point2D[]) =>
    arc.length === 0
      ? Infinity
      : arc.reduce((acc, p) => acc + dist2D(p, midStroke), 0) / arc.length

  const replaceFwd = avgDistToMid(fwdArc) <= avgDistToMid(bwdArc)

  // Keep the OTHER arc and splice strokePts cleanly between iStart and iEnd
  const merged: Point2D[] = []
  if (replaceFwd) {
    // Keep backward path from iEnd -> ... -> iStart, then strokePts (iStart -> iEnd)
    for (let k = iEnd; k !== iStart; k = (k + 1) % n) {
      merged.push(existingPts[k])
    }
    for (const p of strokePts) merged.push(p)
  } else {
    // Keep forward path from iStart -> ... -> iEnd, then reversed strokePts (iEnd -> iStart)
    for (let k = iStart; k !== iEnd; k = (k + 1) % n) {
      merged.push(existingPts[k])
    }
    for (let k = strokePts.length - 1; k >= 0; k--) merged.push(strokePts[k])
  }

  return smoothClosedPolygon(resampleClosedPolygon(merged, targetCount), 2)
}

/** Find which contour (lvEndo, lvEpi, rvEndo) is closest to a click point for effortless auto-focus */
export function findNearestContourHandle(
  contours: { lvEndo: Point2D[]; lvEpi: Point2D[]; rvEndo: Point2D[] },
  pt: Point2D,
  maxDistNorm: number,
  allowedKeys: ('lvEndo' | 'lvEpi' | 'rvEndo')[]
): { contourKey: 'lvEndo' | 'lvEpi' | 'rvEndo'; pointIdx: number; dist: number } | null {
  let best: { contourKey: 'lvEndo' | 'lvEpi' | 'rvEndo'; pointIdx: number; dist: number } | null = null
  for (const key of allowedKeys) {
    const pts = contours[key]
    for (let i = 0; i < pts.length; i++) {
      const d = dist2D(pts[i], pt)
      if (d < maxDistNorm && (!best || d < best.dist)) {
        best = { contourKey: key, pointIdx: i, dist: d }
      }
    }
  }
  return best
}
