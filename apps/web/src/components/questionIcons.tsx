import type { ReactNode } from "react";
import type { QuestionType } from "../types";

type IconProps = { size?: number };

function Svg({ size = 18, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function ShortTextIcon(p: IconProps) {
  return <Svg {...p}><path d="M4 8h16M4 16h10" /></Svg>;
}
export function ParagraphIcon(p: IconProps) {
  return <Svg {...p}><path d="M4 6h16M4 11h16M4 16h16M4 21h9" /></Svg>;
}
export function EmailIcon(p: IconProps) {
  return <Svg {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></Svg>;
}
export function NumberIcon(p: IconProps) {
  return <Svg {...p}><path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16" /></Svg>;
}
export function DateIcon(p: IconProps) {
  return <Svg {...p}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></Svg>;
}
export function RadioIcon(p: IconProps) {
  return <Svg {...p}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4" fill="currentColor" /></Svg>;
}
export function CheckboxIcon(p: IconProps) {
  return <Svg {...p}><rect x="4" y="4" width="16" height="16" rx="3" /><path d="m8 12 3 3 5-6" /></Svg>;
}
export function DropdownIcon(p: IconProps) {
  return <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="m8.5 10.5 3.5 3.5 3.5-3.5" /></Svg>;
}
export function RatingIcon(p: IconProps) {
  return <Svg {...p}><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" /></Svg>;
}
export function YesNoIcon(p: IconProps) {
  return <Svg {...p}><path d="m5 12 4 4 10-10" /></Svg>;
}
export function PhoneIcon(p: IconProps) {
  return <Svg {...p}><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z" /></Svg>;
}
export function LinkIcon(p: IconProps) {
  return <Svg {...p}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" /></Svg>;
}
export function UploadIcon(p: IconProps) {
  return <Svg {...p}><path d="M12 16V4m0 0-4 4m4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></Svg>;
}
export function SignatureIcon(p: IconProps) {
  return <Svg {...p}><path d="M3 17c3 0 4-9 6-9s0 9 3 9 2-5 4-5 1 3 3 3M3 21h18" /></Svg>;
}
export function ScaleIcon(p: IconProps) {
  return <Svg {...p}><path d="M3 12h18M6 8v8M12 8v8M18 8v8" /></Svg>;
}
export function MultiEntryIcon(p: IconProps) {
  return <Svg {...p}><rect x="4" y="4" width="16" height="6" rx="1.5" /><rect x="4" y="14" width="16" height="6" rx="1.5" /></Svg>;
}
export function InviteIcon(p: IconProps) {
  return <Svg {...p}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6" /></Svg>;
}
export function UndoIcon(p: IconProps) {
  return <Svg {...p}><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></Svg>;
}
export function RedoIcon(p: IconProps) {
  return <Svg {...p}><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></Svg>;
}
export function EyeIcon(p: IconProps) {
  return <Svg {...p}><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></Svg>;
}
export function ClipboardCheckIcon(p: IconProps) {
  return <Svg {...p}><rect x="8" y="3" width="8" height="4" rx="1" /><path d="M16 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2" /><path d="m9 14 2 2 4-4" /></Svg>;
}
export function LockIcon(p: IconProps) {
  return <Svg {...p}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></Svg>;
}
export function UnlockIcon(p: IconProps) {
  return <Svg {...p}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 7.5-2" /></Svg>;
}
export function ClockIcon(p: IconProps) {
  return <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Svg>;
}
export function GridIcon(p: IconProps) {
  return <Svg {...p}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 12h16M12 4v16" /></Svg>;
}
export function CheckGridIcon(p: IconProps) {
  return <Svg {...p}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 12h16M12 4v16M7 8l1.5 1.5L11 6.5" /></Svg>;
}
export function TextBlockIcon(p: IconProps) {
  return <Svg {...p}><path d="M5 5h14M12 5v14M9 19h6" /></Svg>;
}
export function ImageIcon(p: IconProps) {
  return <Svg {...p}><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="m21 16-5-5-8 8" /></Svg>;
}
export function PlusIcon(p: IconProps) {
  return <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></Svg>;
}
export function SectionIcon(p: IconProps) {
  return <Svg {...p}><rect x="4" y="4" width="16" height="6" rx="1.5" /><rect x="4" y="14" width="16" height="6" rx="1.5" /></Svg>;
}
export function DuplicateIcon(p: IconProps) {
  return <Svg {...p}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></Svg>;
}
export function TrashIcon(p: IconProps) {
  return <Svg {...p}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" /></Svg>;
}
export function HomeIcon(p: IconProps) {
  return <Svg {...p}><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10v9a1 1 0 0 0 1 1H10v-5h4v5h3.5a1 1 0 0 0 1-1v-9" /></Svg>;
}
export function SaveIcon(p: IconProps) {
  return <Svg {...p}><path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" /><path d="M8 4v5h7V4M8 20v-6h8v6" /></Svg>;
}
/** Image outline with a small plus (add / change cover image). */
export function ImagePlusIcon(p: IconProps) {
  return <Svg {...p}><path d="M13 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7" /><path d="m4 17 4.5-4.5a1.5 1.5 0 0 1 2.1 0L16 18" /><circle cx="9" cy="8.5" r="1.5" /><path d="M18 3v6M15 6h6" /></Svg>;
}
export function BoldIcon(p: IconProps) {
  return <Svg {...p}><path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z" /></Svg>;
}
export function ItalicIcon(p: IconProps) {
  return <Svg {...p}><path d="M10 5h8M6 19h8M14.5 5 9.5 19" /></Svg>;
}
export function UnderlineIcon(p: IconProps) {
  return <Svg {...p}><path d="M7 4v7a5 5 0 0 0 10 0V4M5 20h14" /></Svg>;
}
/** "T" with a slash: remove formatting. */
export function ClearFormatIcon(p: IconProps) {
  return <Svg {...p}><path d="M5 5h13M11.5 5 9 19M4 20 20 4" /></Svg>;
}
export function KebabIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="5" r="1.6" fill="currentColor" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
      <circle cx="12" cy="19" r="1.6" fill="currentColor" />
    </Svg>
  );
}
export function CaretIcon(p: IconProps) {
  return <Svg {...p}><path d="m6 9 6 6 6-6" /></Svg>;
}
/** Six-dot vertical grip (2 columns, 3 rows). `size` is the height. */
export function GripIcon({ size = 20 }: IconProps) {
  return (
    <svg width={Math.round((size * 12) / 20)} height={size} viewBox="0 0 12 20" aria-hidden="true" focusable="false">
      <g fill="currentColor">
        <circle cx="3" cy="3" r="1.6" /><circle cx="9" cy="3" r="1.6" />
        <circle cx="3" cy="10" r="1.6" /><circle cx="9" cy="10" r="1.6" />
        <circle cx="3" cy="17" r="1.6" /><circle cx="9" cy="17" r="1.6" />
      </g>
    </svg>
  );
}

export function QuestionTypeIcon({ type, size }: { type: QuestionType; size?: number }) {
  switch (type) {
    case "SHORT_TEXT": return <ShortTextIcon size={size} />;
    case "LONG_TEXT": return <ParagraphIcon size={size} />;
    case "EMAIL": return <EmailIcon size={size} />;
    case "NUMBER": return <NumberIcon size={size} />;
    case "DATE": return <DateIcon size={size} />;
    case "SINGLE_CHOICE": return <RadioIcon size={size} />;
    case "MULTIPLE_CHOICE": return <CheckboxIcon size={size} />;
    case "DROPDOWN": return <DropdownIcon size={size} />;
    case "RATING": return <RatingIcon size={size} />;
    case "YES_NO": return <YesNoIcon size={size} />;
    case "PHONE": return <PhoneIcon size={size} />;
    case "URL": return <LinkIcon size={size} />;
    case "FILE_UPLOAD": return <UploadIcon size={size} />;
    case "SIGNATURE": return <SignatureIcon size={size} />;
    case "LINEAR_SCALE": return <ScaleIcon size={size} />;
    case "MULTI_ENTRY": return <MultiEntryIcon size={size} />;
    case "TIME": return <ClockIcon size={size} />;
    case "MULTIPLE_CHOICE_GRID": return <GridIcon size={size} />;
    case "CHECKBOX_GRID": return <CheckGridIcon size={size} />;
    case "TEXT_BLOCK": return <TextBlockIcon size={size} />;
    case "IMAGE_BLOCK": return <ImageIcon size={size} />;
  }
}

export function NumberedListIcon(p: IconProps) {
  return <Svg {...p}><path d="M10 6h10M10 12h10M10 18h10M4 5l1.5-1v4M3.8 13.5a1.2 1.2 0 1 1 2.2.7L3.8 17H6.3" /></Svg>;
}
export function BulletListIcon(p: IconProps) {
  return <Svg {...p}><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" /></Svg>;
}
export function AlignLeftIcon(p: IconProps) {
  return <Svg {...p}><path d="M4 6h16M4 10h10M4 14h16M4 18h10" /></Svg>;
}
export function AlignCenterIcon(p: IconProps) {
  return <Svg {...p}><path d="M4 6h16M7 10h10M4 14h16M7 18h10" /></Svg>;
}
export function AlignRightIcon(p: IconProps) {
  return <Svg {...p}><path d="M4 6h16M10 10h10M4 14h16M10 18h10" /></Svg>;
}
