---
'@tickback/sim': minor
---

`AabbGrid`: a uniform grid over static boxes, built once, for maps with many walls. `query(x0, y0, x1, y1)` returns the indices of the boxes that may touch an area, in ascending order and each once, so walking the candidates visits walls in the same order as a loop over all of them. `querySegment(ox, oy, dx, dy)` returns the candidates for `segmentAabb`, grown by the rounding of its Q16.16 entry time, so the earliest hit matches a check against every box. Integer math only, allocation-free when an output array is passed.
