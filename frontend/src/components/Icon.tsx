import type { ReactNode, SVGProps } from "react";

const shapes = {
  person: (
    <>
      <circle cx="12" cy="7" r="4" />
      <path d="M4 21v-2a8 8 0 0 1 16 0v2" />
    </>
  ),
  eye: (
    <>
      <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  "eye-off": (
    <path d="M10.6 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a18 18 0 0 1-2.4 3.2M6.6 6.6C3.7 8.5 2 12 2 12s4 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18" />
  ),
  document: (
    <>
      <path d="M5 3h10l4 4v14H5ZM14 3v5h5M8 12h8M8 16h6" />
    </>
  ),
  overview: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  seed: (
    <>
      <rect x="5" y="2" width="14" height="20" rx="1" />
      <path d="M5 6h14M9 16c-3-4 3-8 6-5 3 4-3 8-6 5Zm0 0 6-5" />
    </>
  ),
  sprout: (
    <>
      <path d="M12 21V11M12 15C5 15 3 11 3 5c6 0 9 3 9 10ZM12 11c0-5 3-8 9-8 0 6-3 9-9 8Z" />
    </>
  ),
  cutting: <path d="M7 21l5-8V4m0 8c5 0 8-3 8-7-5 0-8 3-8 7ZM4 15l6 3" />,
  plant: (
    <>
      <path d="M19 3C6 2 2 10 7 17c8 5 14-4 12-14ZM4 21 15 8" />
    </>
  ),
  harvest: (
    <>
      <path d="M3 10h18l-3 11H6ZM7 10l5-8 5 8M9 14v3m6-3v3" />
    </>
  ),
  pin: (
    <>
      <path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  drop: <path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11Z" />,
  flask: (
    <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M8 14h8" />
  ),
  pot: (
    <path d="M4 10h16v3H4ZM6 13l1 8h10l1-8M12 10V4m0 3c3 0 5-1 5-4-3 0-5 1-5 4Z" />
  ),
  scissors: (
    <>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M20 4 8.5 15.5M20 20 8.5 8.5" />
    </>
  ),
  shield: <path d="M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6ZM9 12l2 2 4-4" />,
  ruler: <path d="M3 16 16 3l5 5L8 21ZM7 12l2 2m1-5 3 3m0-6 2 2" />,
  journal: (
    <>
      <path d="M5 3h15v18H5ZM8 3v18M3 7h4M3 12h4M3 17h4M11 8h6M11 12h6" />
    </>
  ),
  history: (
    <>
      <path d="M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l4 2" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M7 2v6m10-6v6M3 11h18M7 15h2m6 0h2M7 18h2" />
    </>
  ),
  flower: (
    <>
      <path d="M12 8C5-1 1 8 8 12c-9 7 0 13 4 4 6 9 14 0 4-4 8-6 0-13-4-4Z" />
      <circle cx="12" cy="12" r="2" />
    </>
  ),
  taxonomy: (
    <>
      <rect x="9" y="2" width="6" height="5" rx="1" />
      <rect x="2" y="17" width="6" height="5" rx="1" />
      <rect x="16" y="17" width="6" height="5" rx="1" />
      <path d="M12 7v5M5 17v-5h14v5" />
    </>
  ),
  lineage: (
    <>
      <circle cx="12" cy="4" r="2" />
      <circle cx="5" cy="20" r="2" />
      <circle cx="19" cy="20" r="2" />
      <path d="M12 6v6M12 12c-4 0-7 2-7 6M12 12c4 0 7 2 7 6" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="8" cy="8" r="2" />
      <path d="m3 18 6-6 4 4 4-7 4 6" />
    </>
  ),
  camera: (
    <>
      <path d="M4 7h3l2-2h6l2 2h3a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <ellipse cx="12" cy="12" rx="4" ry="9" />
      <path d="M3 12h18M5 6h14M5 18h14" />
    </>
  ),
  store: (
    <>
      <path d="M3 10h18l-2-7H5ZM5 10v11h14V10M9 21v-7h6v7M3 10c0 4 4 4 5 1 1 3 6 3 7 0 1 3 6 3 6-1" />
    </>
  ),
  coins: (
    <>
      <path d="M3 6c0-2 3-3 6-3s6 1 6 3-3 3-6 3-6-1-6-3ZM3 6v10c0 2 3 3 6 3M3 11c0 2 3 3 6 3M15 6v3M21 14c0-2-2.5-3-5-3s-5 1-5 3 2.5 3 5 3 5-1 5-3ZM11 14v4c0 2 2.5 3 5 3s5-1 5-3v-4" />
    </>
  ),
  parcel: (
    <>
      <path d="m3 6 9-4 9 4v12l-9 4-9-4ZM3 6l9 4 9-4M12 10v12M8 4l9 4v5" />
    </>
  ),
  tag: (
    <>
      <path d="M3 3h9l10 10-9 9L3 12Z" />
      <circle cx="8" cy="8" r="1.5" />
    </>
  ),
  exchange: <path d="M3 7h17l-4-4m4 4-4 4M21 17H4l4-4m-4 4 4 4" />,
  gear: (
    <>
      <path d="m9 3 1-1h4l1 3 3 1 3-1 2 4-2 2v3l2 2-2 4-3-1-3 1-1 3h-4l-1-3-3-1-3 1-2-4 2-2v-3L1 9l2-4 3 1Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  list: (
    <>
      <path d="M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1" />
    </>
  ),
  gallery: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <rect x="14" y="14" width="7" height="7" rx="1" />
    </>
  ),
  maximize: <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" />,
  "zoom-out": <path d="M5 12h14" />,
  fit: (
    <>
      <rect x="7" y="9" width="10" height="6" rx="1" />
      <path d="M3 8V5h4m10 0h4v3m0 8v3h-4M7 19H3v-3" />
    </>
  ),
  menu: <path d="M3 6h18M3 12h18M3 18h18" />,
  "panel-close": (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M9 3v18m7-13-4 4 4 4" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m16 16 5 5" />
    </>
  ),
  filter: <path d="M3 4h18l-7 8v7l-4 2v-9Z" />,
  // Viewfinder corners: scan a label's QR code (MOBILE-UX-001 phone header).
  scan: <path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 12h16" />,
  "saved-views": (
    <>
      <path d="M6 3h12v18l-6-4-6 4Z" />
      <path d="M9 7h6M9 10h6" />
    </>
  ),
  add: <path d="M12 4v16M4 12h16" />,
  edit: (
    <>
      <path d="m4 16-1 5 5-1L20 8l-4-4ZM13.5 6.5l4 4" />
      <path d="m16 4 1-1a2.8 2.8 0 0 1 4 4l-1 1" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  print: (
    <>
      <path d="M7 8V3h10v5M7 17H4V9h16v8h-3M7 14h10v7H7Z" />
      <path d="M16.5 11h.5" />
    </>
  ),
  // Three finder squares and a few modules: a stylised QR code.
  qr: (
    <>
      <path d="M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4Z" />
      <path d="M14 14h2v2M20 14v2M18 18h2v2M14 20h1" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 10a8 8 0 0 0-14-5L3 8m0-5v5h5M4 14a8 8 0 0 0 14 5l3-3m0 5v-5h-5" />
    </>
  ),
  repeat: (
    <>
      <path d="m17 2 4 4-4 4" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <path d="m7 22-4-4 4-4" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </>
  ),
  download: <path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" />,
  // Horizontal sliders distinguish Settings from the funnel used by Filters.
  settings: (
    <>
      <path d="M3 6h4m4 0h10M3 12h10m4 0h4M3 18h2m4 0h12" />
      <circle cx="9" cy="6" r="2" />
      <circle cx="15" cy="12" r="2" />
      <circle cx="7" cy="18" r="2" />
    </>
  ),
  back: <path d="m10 5-7 7 7 7M3 12h18" />,
  "clear-selection": (
    <>
      <path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M9 9l6 6m0-6-6 6" />
    </>
  ),
  layers: (
    <>
      <path d="m3 7 9-4 9 4-9 4ZM3 12l9 4 9-4M3 17l9 4 9-4" />
    </>
  ),
  "chevron-down": <path d="m6 9 6 6 6-6" />,
  "chevron-up": <path d="m6 15 6-6 6 6" />,
  "chevron-right": <path d="m9 6 6 6-6 6" />,
  check: <path d="m5 12 4 4L19 6" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  warning: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5M12 16h.01" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  offline: (
    <>
      <path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 9 6.3m3.4-.8a6 6 0 0 1 5.4 5A4 4 0 0 1 20 17.4" />
      <path d="m4 4 16 16" />
    </>
  ),
  ban: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m5.6 5.6 12.8 12.8" />
    </>
  ),
  minus: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12h8" />
    </>
  ),
  monitor: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M12 16v5M8 21h8" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
    </>
  ),
  moon: <path d="M20.9 13.1A9 9 0 0 1 10.9 3.1a9 9 0 1 0 10 10Z" />,
  // Journal actions (events/eventIcons.ts).
  fruit: (
    <>
      <circle cx="7.5" cy="16.5" r="4" />
      <circle cx="17" cy="15.5" r="3.5" />
      <path d="M8 12.5C9 8 12 4 17 3M16.8 12C16 8.5 16.3 5.5 17 3" />
    </>
  ),
  wilted: (
    <>
      <path d="M7 21h10M12 21v-9c0-7 7-7 7-1" />
      <path d="M19 11c-2.5 1.5-3 4-2 6 2.5-.5 4-3 2-6ZM12 16c-3-1.5-6-.5-7.5 3 3 .5 6-.5 7.5-3Z" />
    </>
  ),
  bin: <path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6" />,
  split: <path d="M12 21v-8M12 13 5 5M12 13l7-8M5 10V5h5M19 10V5h-5" />,
  merge: <path d="m5 3 7 8 7-8M12 11v10M8 17l4 4 4-4" />,
} satisfies Record<string, ReactNode>;
export type IconName = keyof typeof shapes;

export function Icon({
  name,
  shell = false,
  ...props
}: SVGProps<SVGSVGElement> & {
  name: IconName;
  shell?: boolean;
}) {
  return (
    <svg
      {...props}
      className={`control-icon${shell ? " control-icon--shell" : ""}`}
      data-icon={name}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {shapes[name]}
    </svg>
  );
}
