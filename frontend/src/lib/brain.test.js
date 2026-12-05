import { describe, expect, it } from 'vitest';
import { buildVisibleSliceMarkers, mniToVoxel } from './brain';

// Inverse of the brain_2mm affine [[-2,0,0,90],[0,2,0,-126],[0,0,2,-72],[0,0,0,1]]; shared with backend tests.
const INVERSE_2MM = [[-0.5, 0, 0, 45], [0, 0.5, 0, 63], [0, 0, 0.5, 36], [0, 0, 0, 1]];

describe('mniToVoxel', () => {
  it('maps the shared MNI test points', () => {
    expect(mniToVoxel(INVERSE_2MM, [0, 0, 0])).toEqual([45, 63, 36]);
    expect(mniToVoxel(INVERSE_2MM, [10, 12, -10])).toEqual([40, 69, 31]);
  });
});

describe('buildVisibleSliceMarkers', () => {
  const template = {
    id: 'brain_2mm',
    shape: [91, 109, 91],
    inverse_affine: INVERSE_2MM,
    slices: { axial: { axis: 'Z' } },
  };
  const rows = [
    { atlas_region: 'a', x: 0, y: 0, z: 0, z_score: 1 },
    { atlas_region: 'b', x: 10, y: 12, z: 0, z_score: 3 },
    { atlas_region: 'low', x: 0, y: 0, z: 0, z_score: 0.2 },
    { atlas_region: 'other-slice', x: 0, y: 0, z: 40, z_score: 5 },
  ];

  it('keeps rows on the slice above threshold, sorted by score', () => {
    const markers = buildVisibleSliceMarkers({ rows, template, orientation: 'axial', sliceIndex: 36, threshold: 0.5 });
    expect(markers.map((m) => m.atlas_region)).toEqual(['b', 'a']);
    expect(markers[1].voxel).toEqual([45, 63, 36]);
  });

  it('returns nothing without a usable template', () => {
    expect(buildVisibleSliceMarkers({ rows, template: null })).toEqual([]);
  });
});
