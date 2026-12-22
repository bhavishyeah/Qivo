import type { ButtonHTMLAttributes, ReactNode, SVGProps } from "react";
import { Link, type LinkProps } from "react-router-dom";
import "../styles/page-toolbar.css";

/**
 * Header shared by the Responses and Reports pages: back link, title block and one
 * action toolbar. Every action uses the same size, border and radius. On narrow
 * screens the toolbar scrolls sideways (snapping to buttons) so nothing wraps.
 */
export function FormPageHeader({
  eyebrow,
  title,
  subtitle,
  onBack,
  children,
}: {
  eyebrow: string;
  title: string;
  subtitle: ReactNode;
  onBack: () => void;
  /** ToolbarButton / ToolbarLink items. */
  children?: ReactNode;
}) {
  return (
    <header className="fp-header">
      <button className="back-button fp-back" type="button" onClick={onBack}>
        {"\u2190"} Dashboard
      </button>
      <div className="fp-header-main">
        <div className="fp-title-block">
          <p className="eyebrow">{eyebrow}</p>
          <h1>{title}</h1>
          <p className="muted">{subtitle}</p>
        </div>
        {children ? (
          <div className="fp-toolbar" role="toolbar" aria-label={`${eyebrow} actions`}>
            {children}
          </div>
        ) : null}
      </div>
    </header>
  );
}

export function ToolbarButton({
  icon,
  children,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: ReactNode }) {
  return (
    <button type="button" {...rest} className={`fp-btn${className ? ` ${className}` : ""}`}>
      {icon}
      <span>{children}</span>
    </button>
  );
}

export function ToolbarLink({ icon, children, className, ...rest }: LinkProps & { icon?: ReactNode }) {
  return (
    <Link {...rest} className={`fp-btn${className ? ` ${className}` : ""}`}>
      {icon}
      <span>{children}</span>
    </Link>
  );
}

function Svg(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    />
  );
}

export const DownloadIcon = () => (
  <Svg>
    <path d="M12 3v12" />
    <path d="m7 10 5 5 5-5" />
    <path d="M5 21h14" />
  </Svg>
);

export const PrinterIcon = () => (
  <Svg>
    <path d="M6 9V3h12v6" />
    <path d="M6 18H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2" />
    <path d="M6 14h12v7H6z" />
  </Svg>
);

export const BarChartIcon = () => (
  <Svg>
    <path d="M4 20V10" />
    <path d="M10 20V4" />
    <path d="M16 20v-7" />
    <path d="M22 20H2" />
  </Svg>
);

export const PencilIcon = () => (
  <Svg>
    <path d="M17 3a2.8 2.8 0 0 1 4 4L8 20l-5 1 1-5Z" />
    <path d="m15 5 4 4" />
  </Svg>
);

export const ListIcon = () => (
  <Svg>
    <path d="M8 6h13" />
    <path d="M8 12h13" />
    <path d="M8 18h13" />
    <path d="M3 6h.01" />
    <path d="M3 12h.01" />
    <path d="M3 18h.01" />
  </Svg>
);

export const TrashIcon = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}>
    <path d="M3 6h18" />
    <path d="M8 6V4h8v2" />
    <path d="M19 6l-1 14H6L5 6" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
  </Svg>
);

export const ChevronRightIcon = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}>
    <path d="m9 6 6 6-6 6" />
  </Svg>
);

export const FilterIcon = () => (
  <Svg>
    <path d="M3 5h18l-7 8v6l-4 2v-8Z" />
  </Svg>
);

export const CloseIcon = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}>
    <path d="M6 6l12 12" />
    <path d="M18 6 6 18" />
  </Svg>
);

export const CheckIcon = (props: SVGProps<SVGSVGElement>) => (
  <Svg {...props}>
    <path d="m5 12 5 5 9-10" />
  </Svg>
);

export const DiceIcon = () => (
  <Svg>
    <rect x="3" y="3" width="18" height="18" rx="4" />
    <path d="M8 8h.01" />
    <path d="M16 8h.01" />
    <path d="M12 12h.01" />
    <path d="M8 16h.01" />
    <path d="M16 16h.01" />
  </Svg>
);

export const CopyIcon = () => (
  <Svg>
    <rect x="9" y="9" width="12" height="12" rx="2" />
    <path d="M5 15V5a2 2 0 0 1 2-2h10" />
  </Svg>
);
