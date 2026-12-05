export function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

// Desikan-Killiany atlas labels are concatenated lowercase (e.g. "caudalmiddlefrontal").
const DK_REGION_NAMES = {
  accumbensarea: 'Nucleus accumbens',
  amygdala: 'Amygdala',
  bankssts: 'Banks of superior temporal sulcus',
  brainstem: 'Brainstem',
  caudalanteriorcingulate: 'Caudal anterior cingulate',
  caudalmiddlefrontal: 'Caudal middle frontal',
  caudate: 'Caudate',
  cuneus: 'Cuneus',
  entorhinal: 'Entorhinal',
  frontalpole: 'Frontal pole',
  fusiform: 'Fusiform',
  hippocampus: 'Hippocampus',
  inferiorparietal: 'Inferior parietal',
  inferiortemporal: 'Inferior temporal',
  insula: 'Insula',
  isthmuscingulate: 'Isthmus cingulate',
  lateraloccipital: 'Lateral occipital',
  lateralorbitofrontal: 'Lateral orbitofrontal',
  lingual: 'Lingual',
  medialorbitofrontal: 'Medial orbitofrontal',
  middletemporal: 'Middle temporal',
  pallidum: 'Pallidum',
  paracentral: 'Paracentral',
  parahippocampal: 'Parahippocampal',
  parsopercularis: 'Pars opercularis',
  parsorbitalis: 'Pars orbitalis',
  parstriangularis: 'Pars triangularis',
  pericalcarine: 'Pericalcarine',
  postcentral: 'Postcentral',
  posteriorcingulate: 'Posterior cingulate',
  precentral: 'Precentral',
  precuneus: 'Precuneus',
  putamen: 'Putamen',
  rostralanteriorcingulate: 'Rostral anterior cingulate',
  rostralmiddlefrontal: 'Rostral middle frontal',
  superiorfrontal: 'Superior frontal',
  superiorparietal: 'Superior parietal',
  superiortemporal: 'Superior temporal',
  supramarginal: 'Supramarginal',
  temporalpole: 'Temporal pole',
  thalamusproper: 'Thalamus',
  transversetemporal: 'Transverse temporal',
};

export function formatRegionName(name = '') {
  const key = String(name);
  return DK_REGION_NAMES[key] || key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function getDisplayDimensions(shape = [], orientation = 'axial') {
  if (orientation === 'coronal') return [shape[0] || 1, shape[2] || 1];
  if (orientation === 'sagittal') return [shape[1] || 1, shape[2] || 1];
  return [shape[0] || 1, shape[1] || 1];
}

export function getPlaneSize(shape = [], orientation = 'axial', maxSpan = 10.8) {
  const [width, height] = getDisplayDimensions(shape, orientation);
  const longest = Math.max(width, height, 1);
  return [(width / longest) * maxSpan, (height / longest) * maxSpan];
}

export function mniToVoxel(inverseAffine = [], coordinates = [0, 0, 0]) {
  const xyz = [...coordinates, 1];
  // Only the 3 spatial rows; the homogeneous 4th row would break callers that check voxel bounds.
  return inverseAffine
    .slice(0, 3)
    .map((row) => row.reduce((sum, value, index) => sum + value * xyz[index], 0))
    .map((value) => Math.round(value));
}

export function displayPointForVoxel(voxel = [0, 0, 0], shape = [], orientation = 'axial') {
  const [vx, vy, vz] = voxel.map((value) => Number(value));
  if (orientation === 'coronal') return [vx, (shape[2] || 1) - 1 - vz];
  if (orientation === 'sagittal') return [vy, (shape[2] || 1) - 1 - vz];
  return [vx, (shape[1] || 1) - 1 - vy];
}

export function normalizeScore(score, minScore, maxScore) {
  const span = Math.max(maxScore - minScore, 0.001);
  return clamp((score - minScore) / span, 0, 1);
}

export function getSliceTolerance(templateId = '') {
  return templateId.includes('2mm') ? 1.5 : 3;
}

export function buildVisibleSliceMarkers({
  rows = [],
  template,
  orientation = 'axial',
  sliceIndex = 0,
  threshold = 0,
}) {
  if (!template?.inverse_affine || !template?.shape?.length) return [];

  const shape = template.shape;
  const [planeWidth, planeHeight] = getPlaneSize(shape, orientation);
  const [displayWidth, displayHeight] = getDisplayDimensions(shape, orientation);
  const axis = template.slices?.[orientation]?.axis || '';
  const axisIndex = axis === 'X' ? 0 : axis === 'Y' ? 1 : 2;
  const tolerance = getSliceTolerance(template.id || '');

  return rows
    .filter((row) => Number(row.z_score) >= threshold)
    .map((row) => {
      const voxel = mniToVoxel(template.inverse_affine, [Number(row.x), Number(row.y), Number(row.z)]);
      if (voxel.some((value, index) => value < 0 || value >= (shape[index] || 0))) {
        return null;
      }
      if (Math.abs(voxel[axisIndex] - sliceIndex) > tolerance) {
        return null;
      }

      const [displayX, displayY] = displayPointForVoxel(voxel, shape, orientation);
      const normalizedX = displayX / Math.max(displayWidth - 1, 1);
      const normalizedY = displayY / Math.max(displayHeight - 1, 1);
      const x = (normalizedX - 0.5) * planeWidth;
      const y = (0.5 - normalizedY) * planeHeight;

      return {
        ...row,
        score: Number(row.z_score) || 0,
        normalizedX,
        normalizedY,
        voxel,
        position: [x, y, 0.08],
      };
    })
    .filter(Boolean)
    .sort((left, right) => right.score - left.score);
}
