export type Preset = { label: string; from: string; to: string };

export const PRESETS: Preset[] = [
  { label: 'Singapore → Rotterdam', from: 'SGSIN', to: 'NLRTM' },
  { label: 'Shanghai → Rotterdam', from: 'CNSHA', to: 'NLRTM' },
  { label: 'Mumbai → Rotterdam', from: 'INBOM', to: 'NLRTM' },
  { label: 'New York → Los Angeles', from: 'USNYC', to: 'USLAX' },
  { label: 'Yokohama → Los Angeles', from: 'JPYOK', to: 'USLAX' },
  { label: 'Sydney → Vancouver', from: 'AUSYD', to: 'CAVAN' },
  { label: 'New York → Rotterdam', from: 'USNYC', to: 'NLRTM' },
];
