import type { ReactNode } from 'react'

const paths = {
  move: <path d="M12 3v18M3 12h18M12 3 9 6m3-3 3 3M12 21l-3-3m3 3 3-3M3 12l3-3m-3 3 3 3M21 12l-3-3m3 3-3 3" />,
  crop: <path d="M7 2v15h15M2 7h15v15" />,
  rect: <rect x="4" y="5" width="16" height="14" strokeDasharray="3 2.6" />,
  oval: <ellipse cx="12" cy="12" rx="9" ry="7" strokeDasharray="3 2.6" />,
  lasso: <path d="M8 16c-3-1-5-3-5-6 0-4 4-6 9-6s9 2 9 6-4 6-9 6c-2 0-3-.2-4-.4M8 16a2 2 0 1 0-1 3c1 0 2 1 1 3" />,
  wand: <path d="m4 20 10-10M15 4v3M15 13v3M10 9H7M22 9h-3M19 5l-1.5 1.5M19 13l-1.5-1.5M11 5l1.5 1.5" />,
  smart: <><path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4" /><path d="M12 8c2.500 0 4 1.500 4 4s-1.500 4-4 4-4-1.500-4-4 1.500-4 4-4Z" /></>,
  brush: <path d="M20 3c-5 2-9 6-11 10l2 2c4-2 8-6 10-11ZM8 14c-3 0-3 3-3 4s-1 2-2 2c4 2 8 0 8-3" />,
  eraser: <path d="m9 20-6-6L14 3l7 7-10 10H9Zm0 0h12M8 9l7 7" />,
  heal: <path d="m5 12 7-7a4.200 4.200 0 0 1 6 0l1 1a4.200 4.200 0 0 1 0 6l-7 7a4.200 4.200 0 0 1-6 0l-1-1a4.200 4.200 0 0 1 0-6ZM12 10v4M10 12h4" />,
  clone: <path d="M12 3a3.500 3.500 0 0 0-2 6v4H5v4h14v-4h-5V9a3.500 3.500 0 0 0-2-6ZM5 21h14" />,
  fill: <path d="m11 3 8 8-7.500 7.500a2 2 0 0 1-3 0L4 14a2 2 0 0 1 0-3L11 4M4 12h14M21 15s2 2.500 2 4a2 2 0 0 1-4 0c0-1.500 2-4 2-4Z" />,
  gradient: <><rect x="3" y="5" width="18" height="14" rx="1" /><path d="M7 5v14M11 5v14M14 9v.01M14 15v.01M17 12v.01" /></>,
  text: <path d="M5 7V4h14v3M12 4v16M9 20h6" />,
  shape: <><rect x="3" y="3" width="11" height="11" rx="1" /><circle cx="15.500" cy="15.500" r="5.500" /></>,
  pick: <path d="m13 7 4 4M4 20l1-4 9-9 3 3-9 9-4 1ZM14 6l2-2a2.500 2.500 0 0 1 4 4l-2 2" />,
  hand: <path d="M8 12V6a1.500 1.500 0 0 1 3 0v5-7a1.500 1.500 0 0 1 3 0v7-5a1.500 1.500 0 0 1 3 0v7c0 5-2 8-6 8-3 0-4-1-7-7a1.600 1.600 0 0 1 2.700-1.600L8 14" />,
  undo: <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />, redo: <path d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />,
  eye: <><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>, off: <path d="M3 3l18 18M10 6c7-2 12 6 12 6l-3 3.500M6 7c-3 2-4 5-4 5s4 7 10 7c2 0 3-.5 4.500-1" />,
  plus: <path d="M12 5v14M5 12h14" />, mask: <><rect x="3" y="4" width="18" height="16" rx="1" /><circle cx="12" cy="12" r="4.500" /></>, copy: <><rect x="8" y="8" width="13" height="13" rx="1.500" /><path d="M16 8V3H3v13h5" /></>, trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6" />, merge: <path d="M12 3v11M7 10l5 5 5-5M4 20h16" />, fx: <path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 4.500v5M9 14.500v5" />,
  close: <path d="M5 5l14 14M19 5 5 19" />, down: <path d="m6 9 6 6 6-6" />, compare: <><rect x="3" y="4" width="18" height="16" rx="1" /><path d="M12 2v20M15 8h3M15 12h3M15 16h3" /></>, panels: <><rect x="3" y="4" width="18" height="16" rx="1" /><path d="M14 4v16" /></>, send: <path d="M12 20V5M6 11l6-6 6 6" />, clip: <path d="M8 4v9h11M15 9l4 4-4 4" />, swap: <path d="M7 17 3 13l4-4M3 13h12a5 5 0 0 0 5-5V4" />, more: <path d="M5 12h.01M12 12h.01M19 12h.01" />, auto: <path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6Z" />,
  left: <path d="M4 6h16M4 12h10M4 18h13" />, center: <path d="M4 6h16M7 12h10M5 18h14" />, right: <path d="M4 6h16M10 12h10M7 18h13" />, file: <path d="M4 7h16M4 12h16M4 17h16" />
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof paths
export const Icon = ({ name }: { name: IconName }) => <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">{paths[name]}</svg>

/** One continuous line that is at once an L and the corner of a canvas. */
export const Logo = () => <svg className="logo" viewBox="0 0 32 32" aria-hidden="true"><path d="M8 5v19h19" /><circle cx="19" cy="13" r="5" /></svg>
