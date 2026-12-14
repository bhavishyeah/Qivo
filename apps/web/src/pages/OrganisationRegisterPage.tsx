/**
 * Organisation registration page at /organisations/register.
 * Auth-guarded multi-field form with movable-forms checklist.
 */
import { useState, useEffect } from "react";
import Select from "../components/Select";
import { api, ApiRequestError } from "../lib/api";
import {
  validateOrgForm,
  hasErrors,
  ORG_TYPE_LABELS,
  type OrgFormValues,
  type OrgFormErrors,
  type OrgType,
} from "../lib/organisationForm";
import "../styles/org-register.css";

interface MovableForm {
  id: string;
  title: string;
  status: string;
  workspace: { name: string } | null;
}

const INITIAL_VALUES: OrgFormValues = {
  name: "",
  type: "",
  officialEmail: "",
  website: "",
  phone: "",
  city: "",
  state: "",
  country: "IN",
  contactPersonName: "",
  designation: "",
  description: "",
  formIdsToMove: [],
  consent: false,
};

export default function OrganisationRegisterPage() {
  const [values, setValues] = useState<OrgFormValues>(INITIAL_VALUES);
  const [errors, setErrors] = useState<OrgFormErrors>({});
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState("");
  const [movableForms, setMovableForms] = useState<MovableForm[]>([]);

  useEffect(() => {
    void api.get<{ forms: MovableForm[] }>("/api/organisations/movable-forms")
      .then((d) => setMovableForms(d.forms))
      .catch(() => {/* non-critical */});
  }, []);

  function field<K extends keyof OrgFormValues>(key: K) {
    return {
      value: values[key] as string,
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        setValues((v) => ({ ...v, [key]: e.target.value }));
        if (errors[key as keyof OrgFormErrors]) {
          setErrors((prev) => { const next = { ...prev }; delete next[key as keyof OrgFormErrors]; return next; });
        }
      },
      "aria-invalid": errors[key as keyof OrgFormErrors] ? (true as const) : undefined,
      "aria-describedby": errors[key as keyof OrgFormErrors] ? `${key}-error` : undefined,
    };
  }

  function toggleForm(id: string) {
    setValues((v) => ({
      ...v,
      formIdsToMove: v.formIdsToMove.includes(id)
        ? v.formIdsToMove.filter((f) => f !== id)
        : [...v.formIdsToMove, id],
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const errs = validateOrgForm(values);
    setErrors(errs);
    if (hasErrors(errs)) {
      // Focus first invalid field.
      const firstKey = Object.keys(errs)[0];
      if (firstKey) {
        const el = document.getElementById(firstKey);
        if (el) el.focus();
      }
      return;
    }
    setSubmitting(true);
    setServerError("");
    try {
      await api.post("/api/organisations", {
        name: values.name.trim(),
        type: values.type,
        officialEmail: values.officialEmail.trim().toLowerCase(),
        website: values.website.trim() || undefined,
        phone: values.phone.trim(),
        city: values.city.trim(),
        state: values.state.trim(),
        country: values.country,
        contactPersonName: values.contactPersonName.trim(),
        designation: values.designation.trim() || undefined,
        description: values.description.trim(),
        ...(values.formIdsToMove.length ? { formIdsToMove: values.formIdsToMove } : {}),
        consent: true,
      });
      setSubmitted(true);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.code === "ORG_APPLICATION_PENDING") {
          setServerError("You already have an application under review.");
        } else if (err.code === "ORG_ALREADY_EXISTS") {
          setServerError("Your account already has an institution workspace.");
        } else if (err.code === "ORG_APPLICATION_RATE_LIMITED") {
          setServerError("You can send up to 3 applications per day. Please wait before applying again.");
        } else {
          setServerError(err.message);
        }
      } else {
        setServerError("Something went wrong. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <main className="org-register-page">
        <div className="status-card" style={{ textAlign: "center" }}>
          <div style={{ fontSize: "2rem", marginBottom: "0.5rem" }}>✅</div>
          <h1 style={{ fontSize: "1.25rem", fontWeight: 700, marginBottom: "0.5rem" }}>Application submitted</h1>
          <p style={{ color: "var(--color-text-muted)" }}>
            We review applications by hand, usually within 2 working days.
            You will get an in-app notification when it's decided.
          </p>
          <a href="/organisations/mine" className="btn btn-accent" style={{ marginTop: "1.25rem", display: "inline-block" }}>
            View your applications
          </a>
        </div>
      </main>
    );
  }

  return (
    <main className="org-register-page">
      <h1 className="org-register-title">Register as an institution</h1>
      <p className="org-register-subtitle">
        Colleges, schools, NGOs and organisations get a verified institution workspace.
        Registration is free for now — billing opens later at ₹99/month.
        We review every application by hand, usually within 2 working days.
      </p>

      {serverError && (
        <div role="alert" style={{ color: "var(--color-danger-text)", marginBottom: "1rem", padding: "0.75rem", background: "var(--color-danger-tint)", borderRadius: "7px", fontSize: "0.9rem" }}>
          {serverError}
        </div>
      )}

      <form className="org-register-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
        <div className="form-field">
          <label htmlFor="name">Institution / organisation name *</label>
          <input id="name" type="text" placeholder="e.g. Sunrise University" maxLength={120} {...field("name")} />
          {errors.name && <span id="name-error" className="form-field-error">{errors.name}</span>}
        </div>

        <div className="form-field">
          <label htmlFor="type">Type *</label>
          <Select
            id="type"
            value={values.type}
            onChange={(v) => { setValues((cur) => ({ ...cur, type: v as OrgType })); }}
            placeholder={"Select type\u2026"}
            required
            aria-invalid={errors.type ? true : undefined}
            aria-describedby={errors.type ? "type-error" : undefined}
            name="type"
            options={(Object.entries(ORG_TYPE_LABELS) as [OrgType, string][]).map(([k, label]) => ({ value: k, label }))}
          />
          {errors.type && <span id="type-error" className="form-field-error">{errors.type}</span>}
        </div>

        <div className="org-field-row">
          <div className="form-field">
            <label htmlFor="officialEmail">Official email *</label>
            <input id="officialEmail" type="email" placeholder="admin@institution.edu" {...field("officialEmail")} />
            {errors.officialEmail && <span id="officialEmail-error" className="form-field-error">{errors.officialEmail}</span>}
          </div>
          <div className="form-field">
            <label htmlFor="website">Website</label>
            <input id="website" type="url" placeholder="https://institution.edu" {...field("website")} />
            {errors.website && <span id="website-error" className="form-field-error">{errors.website}</span>}
          </div>
        </div>

        <div className="form-field">
          <label htmlFor="phone">Phone number *</label>
          <input id="phone" type="tel" placeholder="+91 9876543210" {...field("phone")} />
          {errors.phone && <span id="phone-error" className="form-field-error">{errors.phone}</span>}
        </div>

        <div className="org-field-row">
          <div className="form-field">
            <label htmlFor="city">City *</label>
            <input id="city" type="text" {...field("city")} />
            {errors.city && <span id="city-error" className="form-field-error">{errors.city}</span>}
          </div>
          <div className="form-field">
            <label htmlFor="state">State *</label>
            <input id="state" type="text" {...field("state")} />
            {errors.state && <span id="state-error" className="form-field-error">{errors.state}</span>}
          </div>
        </div>

        <div className="org-field-row">
          <div className="form-field">
            <label htmlFor="contactPersonName">Contact person name *</label>
            <input id="contactPersonName" type="text" {...field("contactPersonName")} />
            {errors.contactPersonName && <span id="contactPersonName-error" className="form-field-error">{errors.contactPersonName}</span>}
          </div>
          <div className="form-field">
            <label htmlFor="designation">Designation</label>
            <input id="designation" type="text" placeholder="e.g. Registrar" {...field("designation")} />
          </div>
        </div>

        <div className="form-field">
          <label htmlFor="description">About your institution *</label>
          <textarea
            id="description"
            placeholder="Briefly describe your institution, its purpose and how you plan to use Qivo (20–500 characters)."
            maxLength={500}
            value={values.description}
            onChange={(e) => { setValues((v) => ({ ...v, description: e.target.value })); if (errors.description) { setErrors((p) => { const n = { ...p }; delete n.description; return n; }); } }}
            aria-invalid={errors.description ? true : undefined}
            aria-describedby={errors.description ? "description-error" : undefined}
          />
          {errors.description && <span id="description-error" className="form-field-error">{errors.description}</span>}
        </div>

        {movableForms.length > 0 && (
          <div className="org-movable-forms">
            <div className="org-movable-forms-title">Move existing forms into the institution workspace</div>
            <p className="org-movable-forms-note">
              Optional. Only your own forms in your personal workspace will be moved.
              Forms from shared workspaces are not eligible. If approved, the selected
              forms will move automatically — their responses and webhooks stay intact.
            </p>
            <div className="org-movable-forms-list" role="group" aria-label="Select forms to move">
              {movableForms.map((form) => (
                <label key={form.id} className="org-movable-form-item">
                  <input
                    type="checkbox"
                    checked={values.formIdsToMove.includes(form.id)}
                    onChange={() => toggleForm(form.id)}
                  />
                  <span>
                    {form.title}
                    <span style={{ color: "var(--color-text-muted)", fontSize: "0.8em", marginLeft: "0.4em" }}>
                      ({form.status.toLowerCase()})
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}

        <label className="org-consent-row">
          <input
            type="checkbox"
            checked={values.consent}
            onChange={(e) => { setValues((v) => ({ ...v, consent: e.target.checked })); if (errors.consent) setErrors((p) => { const n = { ...p }; delete n.consent; return n; }); }}
            aria-invalid={errors.consent ? true : undefined}
            aria-describedby={errors.consent ? "consent-error" : undefined}
          />
          <span>
            I agree to the{" "}
            <a href="/terms" target="_blank" rel="noopener noreferrer">terms of service</a>{" "}
            and{" "}
            <a href="/privacy" target="_blank" rel="noopener noreferrer">privacy policy</a>,
            and confirm that the information above is accurate. *
          </span>
        </label>
        {errors.consent && <span id="consent-error" className="form-field-error">{errors.consent}</span>}

        <button
          type="submit"
          className="btn btn-accent org-register-submit"
          disabled={submitting}
        >
          {submitting ? "Submitting…" : "Submit application"}
        </button>
      </form>
    </main>
  );
}
