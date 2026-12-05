/**
 * Client-side validation for the organisation registration form.
 * Mirrors the server-side schema (organisation.schemas.ts) for instant feedback.
 */

export type OrgType =
  | "COLLEGE"
  | "SCHOOL"
  | "UNIVERSITY"
  | "COMPANY"
  | "CLUB"
  | "NGO"
  | "GOVERNMENT"
  | "OTHER";

export const ORG_TYPE_LABELS: Record<OrgType, string> = {
  COLLEGE: "College",
  SCHOOL: "School",
  UNIVERSITY: "University",
  COMPANY: "Company / Business",
  CLUB: "Club / Society",
  NGO: "NGO / Non-profit",
  GOVERNMENT: "Government body",
  OTHER: "Other",
};

export interface OrgFormValues {
  name: string;
  type: OrgType | "";
  officialEmail: string;
  website: string;
  phone: string;
  city: string;
  state: string;
  country: string;
  contactPersonName: string;
  designation: string;
  description: string;
  formIdsToMove: string[];
  consent: boolean;
}

export interface OrgFormErrors {
  name?: string;
  type?: string;
  officialEmail?: string;
  website?: string;
  phone?: string;
  city?: string;
  state?: string;
  contactPersonName?: string;
  description?: string;
  consent?: string;
}

export function validateOrgForm(values: OrgFormValues): OrgFormErrors {
  const errors: OrgFormErrors = {};

  if (!values.name.trim() || values.name.trim().length < 3) {
    errors.name = "Institution name must be at least 3 characters.";
  } else if (values.name.length > 120) {
    errors.name = "Name is too long (max 120 characters).";
  }

  if (!values.type) {
    errors.type = "Please select the type of institution.";
  }

  if (!values.officialEmail.trim()) {
    errors.officialEmail = "Official email is required.";
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.officialEmail.trim())) {
    errors.officialEmail = "Enter a valid email address.";
  }

  if (values.website && values.website.trim()) {
    try {
      const url = new URL(values.website.trim());
      if (!url.hostname.includes(".")) {
        errors.website = "Enter a valid website URL.";
      }
    } catch {
      errors.website = "Enter a valid website URL.";
    }
  }

  if (!values.phone.trim() || values.phone.trim().length < 7) {
    errors.phone = "Phone number is required (at least 7 digits).";
  } else if (!/^[0-9+\-() ]+$/.test(values.phone.trim())) {
    errors.phone = "Phone may only contain digits, spaces, +, - and parentheses.";
  }

  if (!values.city.trim() || values.city.trim().length < 2) {
    errors.city = "City is required.";
  }

  if (!values.state.trim() || values.state.trim().length < 2) {
    errors.state = "State is required.";
  }

  if (!values.contactPersonName.trim() || values.contactPersonName.trim().length < 2) {
    errors.contactPersonName = "Contact person name is required.";
  }

  if (!values.description.trim() || values.description.trim().length < 20) {
    errors.description = "Description must be at least 20 characters.";
  } else if (values.description.length > 500) {
    errors.description = "Description is too long (max 500 characters).";
  }

  if (!values.consent) {
    errors.consent = "You must accept the terms to apply.";
  }

  return errors;
}

export function hasErrors(errors: OrgFormErrors): boolean {
  return Object.keys(errors).length > 0;
}
