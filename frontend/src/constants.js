export const API_BASE = import.meta.env.VITE_API_BASE ?? '/api';
export const DEFAULT_GENE = 'GPX4';

export const ORIENTATIONS = ['axial', 'coronal', 'sagittal'];

export const ORIENTATION_META = {
  axial: {
    label: 'Axial',
    plane: 'XY plane',
    axis: 'Z',
  },
  coronal: {
    label: 'Coronal',
    plane: 'XZ plane',
    axis: 'Y',
  },
  sagittal: {
    label: 'Sagittal',
    plane: 'YZ plane',
    axis: 'X',
  },
};

export const GENE_GROUP_ORDER = ['driver', 'suppressor', 'marker'];

export const GROUP_META = {
  driver: {
    label: 'Driver genes',
    shortLabel: 'Driver',
    color: '#ff9b84',
    tint: 'rgba(255, 155, 132, 0.16)',
    description: 'Promotes ferroptotic stress programs.',
  },
  suppressor: {
    label: 'Suppressor genes',
    shortLabel: 'Suppressor',
    color: '#6ccbb6',
    tint: 'rgba(108, 203, 182, 0.16)',
    description: 'Buffers oxidative and iron-linked damage.',
  },
  marker: {
    label: 'Marker genes',
    shortLabel: 'Marker',
    color: '#f2c879',
    tint: 'rgba(242, 200, 121, 0.18)',
    description: 'Reports ferroptosis-associated state shifts.',
  },
  combined: {
    label: 'Atlas composite',
    shortLabel: 'Composite',
    color: '#8fb3ff',
    tint: 'rgba(143, 179, 255, 0.18)',
    description: 'Atlas-wide enrichment rows outside FAIR categories.',
  },
};
