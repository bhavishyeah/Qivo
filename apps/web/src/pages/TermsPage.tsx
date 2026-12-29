import LegalLayout, { type LegalSection } from "../components/LegalLayout";
import { COMPANY_NAME, CONTACT_EMAIL, COURTS_CITY } from "../lib/legal";

const sections: LegalSection[] = [
  {
    id: "agreement",
    title: "Agreement",
    body: (
      <p>
        By creating an account or using {COMPANY_NAME} you agree to these terms. If you do not agree, please do not use
        the service. This is a plain-English draft and not legal advice.
      </p>
    ),
  },
  {
    id: "your-account",
    title: "Your account",
    body: (
      <>
        <p>
          Give accurate details and keep your password safe. You are responsible for activity under your account. You must
          be old enough to form a binding contract where you live.
        </p>
        <p>
          An account you create while submitting a form is an ordinary {COMPANY_NAME} account. {COMPANY_NAME} may pause the
          requirement to sign in at any time. Organisers who ask respondents to sign in are responsible for using the names
          and emails they see lawfully.
        </p>
      </>
    ),
  },
  {
    id: "your-forms",
    title: "Your forms and content",
    body: (
      <p>
        You own the content you create. You are responsible for the questions you ask, for having a lawful reason to
        collect the data, and for how you use the responses.
      </p>
    ),
  },
  {
    id: "acceptable-use",
    title: "Acceptable use",
    body: (
      <ul>
        <li>No illegal, hateful, deceptive or harassing forms.</li>
        <li>No phishing or collecting data under false pretences.</li>
        <li>No attempts to break, overload or scrape the service.</li>
        <li>No collecting sensitive data (such as card numbers or passwords) through forms.</li>
      </ul>
    ),
  },
  {
    id: "plans-and-billing",
    title: "Plans and billing",
    body: (
      <>
        <p>
          Qivo Free lets you keep 1 workspace and 4 active forms, with responses and exports always
          available. Qivo Pass is a one-time lifetime payment. Institution accounts are billed
          monthly. Billing is not open yet: while it is closed, Pass and Institution features are
          granted by the Qivo team and nothing is charged.
        </p>
        <p>
          Your responses, exports and existing forms are never locked behind a plan. If an
          institution subscription lapses, a short grace period keeps everything working and your
          published forms stay live.
        </p>
      </>
    ),
  },
  {
    id: "payments",
    title: "Payments",
    body: (
      <p>
        UPI payments collected through a form go directly between the respondent and the form owner. {COMPANY_NAME} is
        not a party to those payments and does not hold funds. Any fees we charge for our own service will be shown
        before you pay.
      </p>
    ),
  },
  {
    id: "reports-and-removal",
    title: "Reports and removal",
    body: (
      <p>
        Anyone can report a form. We may remove forms or suspend accounts that break these terms or the law, and we try
        to tell the owner when we do.
      </p>
    ),
  },
  {
    id: "availability",
    title: "Availability and changes",
    body: (
      <p>
        We work to keep the service running but do not promise it will always be available or error-free. We may change
        the service or these terms, and will update the date above when we do.
      </p>
    ),
  },
  {
    id: "liability",
    title: "Liability",
    body: (
      <p>
        The service is provided as is. To the extent the law allows, {COMPANY_NAME} is not liable for indirect or
        consequential loss arising from use of the service.
      </p>
    ),
  },
  {
    id: "governing-law",
    title: "Governing law",
    body: (
      <p>
        These terms are governed by the laws of India. The courts at {COURTS_CITY} have jurisdiction, subject to any
        rights you have under law.
      </p>
    ),
  },
  {
    id: "contact",
    title: "Contact",
    body: (
      <p>
        Questions: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    ),
  },
];

export default function TermsPage() {
  return (
    <LegalLayout
      title="Terms of Service"
      description="The terms for using Qivo to build forms and collect responses."
      sections={sections}
    />
  );
}
