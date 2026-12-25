/**
 * Inline icons.
 *
 * A single 24×24 grid, one path per icon, so the set stays visually consistent
 * and ships as ~2 KB of markup rather than a font or a dependency.
 */

export interface IconProps {
  size?: number;
  className?: string;
}

const S = ({ size = 18, className }: IconProps) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  className,
  "aria-hidden": true,
  focusable: false,
});

export const IconHome = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M4 11l8-7 8 7" />
    <path d="M6 10v10h12V10" />
    <path d="M10 20v-6h4v6" />
  </svg>
);

export const IconFile = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5" />
  </svg>
);

export const IconOpen = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    <path d="M12 11v5m0-5-2 2m2-2 2 2" />
  </svg>
);

export const IconSave = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M5 4h11l3 3v13H5z" />
    <path d="M8 4v5h7M8 20v-6h8v6" />
  </svg>
);

export const IconUndo = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M9 10H4V5" />
    <path d="M4 10a8 8 0 1 1 2 6" />
  </svg>
);

export const IconRedo = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M15 10h5V5" />
    <path d="M20 10a8 8 0 1 0-2 6" />
  </svg>
);

export const IconClose = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const IconSearch = (p: IconProps) => (
  <svg {...S(p)}>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </svg>
);

export const IconChevronLeft = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M15 5l-7 7 7 7" />
  </svg>
);

export const IconChevronRight = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M9 5l7 7-7 7" />
  </svg>
);

export const IconZoomIn = (p: IconProps) => (
  <svg {...S(p)}>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5M11 8v6M8 11h6" />
  </svg>
);

export const IconZoomOut = (p: IconProps) => (
  <svg {...S(p)}>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5M8 11h6" />
  </svg>
);

export const IconSelect = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M5 3l14 8-6 1.5L11 19z" />
  </svg>
);

export const IconPan = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M12 3v18M3 12h18" />
    <path d="M8 7l4-4 4 4M8 17l4 4 4-4M7 8l-4 4 4 4M17 8l4 4-4 4" />
  </svg>
);

export const IconTextEdit = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M4 6h9M4 11h6M4 16h8" />
    <path d="M16 12l5 5-2.2.8L18 20z" />
  </svg>
);

export const IconText = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M5 6h14M12 6v13M9 19h6" />
  </svg>
);

export const IconHighlight = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M4 20h16" />
    <path d="M7 16l3-9 5 3-3 9z" />
    <path d="M14 6l3 3" />
  </svg>
);

export const IconUnderline = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M7 4v7a5 5 0 0 0 10 0V4" />
    <path d="M5 20h14" />
  </svg>
);

export const IconStrikeout = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M5 12h14" />
    <path d="M7 8c0-2.2 2.2-4 5-4s5 1.8 5 4M7 16c0 2.2 2.2 4 5 4s5-1.8 5-4" />
  </svg>
);

export const IconSquare = (p: IconProps) => (
  <svg {...S(p)}>
    <rect x="4" y="6" width="16" height="12" rx="1" />
  </svg>
);

export const IconCircle = (p: IconProps) => (
  <svg {...S(p)}>
    <circle cx="12" cy="12" r="8" />
  </svg>
);

export const IconLine = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M5 19L19 5" />
    <circle cx="5" cy="19" r="1.6" />
    <circle cx="19" cy="5" r="1.6" />
  </svg>
);

export const IconInk = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M4 16c3-8 5 4 8-2s3 6 8 1" />
  </svg>
);

export const IconStamp = (p: IconProps) => (
  <svg {...S(p)}>
    <rect x="4" y="4" width="16" height="12" rx="1" />
    <path d="M8 20h8" />
  </svg>
);

export const IconSignature = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M4 17c4 0 5-9 9-9 3 0 3 5 7 5" />
    <path d="M4 20h16" />
  </svg>
);

export const IconRedact = (p: IconProps) => (
  <svg {...S(p)}>
    <rect x="4" y="6" width="16" height="12" rx="1" />
    <path d="M7 12h10" />
  </svg>
);

export const IconPages = (p: IconProps) => (
  <svg {...S(p)}>
    <rect x="4" y="4" width="7" height="10" rx="1" />
    <rect x="13" y="10" width="7" height="10" rx="1" />
  </svg>
);

export const IconOrganize = (p: IconProps) => (
  <svg {...S(p)}>
    <rect x="3" y="4" width="5" height="7" rx="1" />
    <rect x="9.5" y="4" width="5" height="7" rx="1" />
    <rect x="16" y="4" width="5" height="7" rx="1" />
    <rect x="3" y="13" width="5" height="7" rx="1" />
    <rect x="9.5" y="13" width="5" height="7" rx="1" />
    <rect x="16" y="13" width="5" height="7" rx="1" />
  </svg>
);

export const IconAnnotate = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M4 5h16v11H8l-4 4z" />
    <path d="M8 9h8M8 12h5" />
  </svg>
);

export const IconForm = (p: IconProps) => (
  <svg {...S(p)}>
    <rect x="4" y="4" width="16" height="16" rx="1" />
    <path d="M8 9h8M8 13h8M8 17h4" />
  </svg>
);

export const IconInfo = (p: IconProps) => (
  <svg {...S(p)}>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 11v5M12 8h.01" />
  </svg>
);

export const IconWarning = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M12 4l9 16H3z" />
    <path d="M12 10v4M12 17h.01" />
  </svg>
);

export const IconKeyboard = (p: IconProps) => (
  <svg {...S(p)}>
    <rect x="3" y="7" width="18" height="11" rx="2" />
    <path d="M7 11h.01M11 11h.01M15 11h.01M7 14h10" />
  </svg>
);

export const IconRotate = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M4 12a8 8 0 1 1 2 6" />
    <path d="M4 12V7m0 5h5" />
  </svg>
);

export const IconTrash = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13" />
  </svg>
);

export const IconCopy = (p: IconProps) => (
  <svg {...S(p)}>
    <rect x="8" y="8" width="12" height="12" rx="1" />
    <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
  </svg>
);

export const IconPlus = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const IconCheck = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M5 13l4 4L19 7" />
  </svg>
);

export const IconMenu = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </svg>
);

export const IconChevron = (p: IconProps) => (
  <svg {...S(p)}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);

export const ICONS = {
  home: IconHome,
  file: IconFile,
  open: IconOpen,
  save: IconSave,
  undo: IconUndo,
  redo: IconRedo,
  close: IconClose,
  search: IconSearch,
  left: IconChevronLeft,
  right: IconChevronRight,
  zoomIn: IconZoomIn,
  zoomOut: IconZoomOut,
  select: IconSelect,
  pan: IconPan,
  textedit: IconTextEdit,
  freetext: IconText,
  highlight: IconHighlight,
  underline: IconUnderline,
  strikeout: IconStrikeout,
  square: IconSquare,
  circle: IconCircle,
  line: IconLine,
  ink: IconInk,
  stamp: IconStamp,
  signature: IconSignature,
  redact: IconRedact,
  pages: IconPages,
  organize: IconOrganize,
  annotate: IconAnnotate,
  form: IconForm,
  info: IconInfo,
  warning: IconWarning,
  keyboard: IconKeyboard,
  rotate: IconRotate,
  trash: IconTrash,
  copy: IconCopy,
  plus: IconPlus,
  check: IconCheck,
  menu: IconMenu,
  chevron: IconChevron,
};
