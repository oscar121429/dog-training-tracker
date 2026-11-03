import type { ReactNode } from 'react';

// Iconos SVG propios (trazo de 24x24, heredan el color del texto). Son decorativos: llevan
// aria-hidden y el significado lo da siempre el texto que los acompaña.

const paths = {
  home: <path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  paw: (
    <>
      <circle cx="6" cy="10" r="1.8" />
      <circle cx="10" cy="5.5" r="1.8" />
      <circle cx="14.5" cy="5.5" r="1.8" />
      <circle cx="18.5" cy="10" r="1.8" />
      <path d="M12 11c-3 0-5.5 3.5-5.5 6 0 1.8 1.5 2.5 3 2.5 1 0 1.6-.4 2.5-.4s1.5.4 2.5.4c1.5 0 3-.7 3-2.5 0-2.5-2.5-6-5.5-6z" />
    </>
  ),
  dumbbell: <path d="M6 6v12M18 6v12M3 9v6M21 9v6M6 12h12" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  chart: <path d="M4 20h16M7 20v-6M12 20V6M17 20v-9" />,
  trend: <path d="M3 17l6-6 4 4 8-8M15 7h6v6" />,
  activity: <path d="M3 12h4l3-8 4 16 3-8h4" />,
  plus: <path d="M12 5v14M5 12h14" />,
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M8 3v4M16 3v4M3 10h18" />
    </>
  ),
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  arrowUp: <path d="M12 19V5M5 12l7-7 7 7" />,
  arrowDown: <path d="M12 5v14M19 12l-7 7-7-7" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  logout: <path d="M15 17l5-5-5-5M20 12H9M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof paths;

export const Icon = ({ name, className = 'size-5' }: { name: IconName; className?: string }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    className={className}
  >
    {paths[name]}
  </svg>
);
