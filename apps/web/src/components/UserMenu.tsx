import type { ReactNode } from "react";
import type { ThemePreference } from "../lib/colorScheme";
import PopoverMenu, { type PopoverMenuItem } from "./PopoverMenu";

type MoreLink = { id: string; label: string; href: string };

type UserMenuProps = {
  name: string;
  email: string;
  preference: ThemePreference;
  onPreferenceChange: (pref: ThemePreference) => void;
  onLogout: () => void;
  /** Custom trigger content and class (mobile bottom nav). Defaults to avatar + name. */
  trigger?: ReactNode;
  triggerClassName?: string;
  /**
   * Extra top-level navigation links shown as a "More links" group above the
   * divider before "Log out" (used by the mobile bottom-nav Profile menu, whose
   * desktop top-nav equivalents are hidden on narrow screens). Omitted/empty on
   * the desktop instance so its profile menu is unchanged.
   */
  moreLinks?: MoreLink[];
};

export default function UserMenu({
  name,
  email,
  preference,
  onPreferenceChange,
  onLogout,
  trigger,
  triggerClassName,
  moreLinks,
}: UserMenuProps) {
  const initial = (name.trim()[0] ?? "?").toUpperCase();
  const choice = (id: ThemePreference, label: string) => ({
    id,
    label,
    checked: preference === id,
    onSelect: () => onPreferenceChange(id),
  });

  const moreItems: PopoverMenuItem[] =
    moreLinks && moreLinks.length > 0
      ? [
          { id: "more-links-divider", label: "", divider: true },
          ...moreLinks.map((link) => ({ id: link.id, label: link.label, href: link.href })),
        ]
      : [];

  return (
    <PopoverMenu
      label="Profile menu"
      triggerClassName={triggerClassName ?? "user-menu-trigger"}
      trigger={
        trigger ?? (
          <>
            <span className="user-menu-avatar" aria-hidden="true">{initial}</span>
            <span className="user-menu-name">{name}</span>
          </>
        )
      }
      header={
        <div className="user-menu-header">
          <span className="user-menu-avatar user-menu-avatar-lg" aria-hidden="true">{initial}</span>
          <div className="user-menu-identity">
            <span className="user-menu-fullname">{name}</span>
            <span className="user-menu-email">{email}</span>
          </div>
        </div>
      }
      items={[
        {
          id: "appearance",
          label: "Appearance",
          segments: [choice("light", "Light"), choice("dark", "Dark"), choice("system", "System")],
        },
        { id: "registrations", label: "My registrations", href: "/me/registrations" },
        { id: "settings", label: "Account settings", href: "/settings" },
        { id: "password", label: "Change password", href: "/settings#password" },
        { id: "plans", label: "Plans", href: "/plans" },
        { id: "org-mine", label: "My institutions", href: "/organisations/mine" },
        ...moreItems,
        { id: "divider", label: "", divider: true },
        { id: "logout", label: "Log out", danger: true, onSelect: onLogout },
      ]}
    />
  );
}
