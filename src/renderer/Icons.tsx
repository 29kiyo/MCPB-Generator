import type { SVGProps } from 'react';

/** 線の太さ・端の形を揃えた小さなアイコンセット (24x24 の線画) */
const PATHS = {
  plus: 'M12 5v14M5 12h14',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  folderPlus: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M12 10v5M9.5 12.5h5',
  file: 'M7 3h7l5 5v13H7z M14 3v5h5',
  filePlus: 'M7 3h7l5 5v13H7z M14 3v5h5 M13 12v6M10 15h6',
  manifest: 'M6 3h9l4 4v14H6z M15 3v4h4 M9 12h7M9 15.5h7M9 19h4',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9 M15 4.5v5 M9 14.5v5',
  code: 'M9 8l-4 4 4 4M15 8l4 4-4 4',
  flask: 'M9.5 3h5 M10 3v6l-5.2 9A2 2 0 0 0 6.5 21h11a2 2 0 0 0 1.7-3L14 9V3',
  box: 'M3 8l9-5 9 5v8l-9 5-9-5z M3 8l9 5 9-5 M12 13v8',
  layers: 'M12 3l9 5-9 5-9-5z M3 12.5l9 5 9-5 M3 16.5l9 5 9-5',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M9.6 9.6a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2 1-1.2 1.8 M12 17h.01',
  check: 'M5 12.5l4.5 4.5L19 7',
  alert: 'M12 4l9.5 16.5h-19z M12 10v4M12 17h.01',
  x: 'M6 6l12 12M18 6L6 18',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7 M20 5v6h-6',
  trash: 'M5 7h14 M10 7V4h4v3 M7 7l1 13h8l1-13',
  pencil: 'M4 20l1-4L16 5l3 3L8 19z M14 7l3 3',
  play: 'M8 5l11 7-11 7z',
  chevronRight: 'M9 6l6 6-6 6',
  chevronDown: 'M6 9l6 6 6-6',
  external: 'M14 4h6v6 M20 4l-9 9 M18 14v5H5V6h5',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3 M5 11h14v10H5z',
  save: 'M5 4h11l3 3v13H5z M8 4v5h7V4 M8 20v-6h8v6',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4 6.5 6.5 0 0 0 20 14.5z',
  monitor: 'M3 5h18v12H3z M8 21h8 M12 17v4',
  image: 'M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M9 9.5h.01',
  stop: 'M6 6h12v12H6z',
  copy: 'M9 9h11v11H9z M5 15V4h11',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, strokeWidth = 1.6, ...rest }: { name: IconName; size?: number; strokeWidth?: number } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...rest}>
      <path d={PATHS[name]} />
    </svg>
  );
}
