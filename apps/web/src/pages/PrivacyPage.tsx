import LegalLayout, { type LegalSection } from "../components/LegalLayout";
import { COMPANY_NAME, CONTACT_EMAIL, GRIEVANCE_OFFICER } from "../lib/legal";

const sections: LegalSection[] = [
  {
    id: "who-we-are",
    title: "Who we are",
    body: (
      <p>
        {COMPANY_NAME} is an online form builder for colleges, clubs and events in India. This policy explains what
        information we handle when you build a form or fill one in. It is a plain-English draft and not legal advice.
      </p>
    ),
  },
  {
    id: "what-we-collect",
    title: "What we collect",
    body: (
      <ul>
        <li>Account details: your name, email address and a password hash (or your Google account identifier).</li>
        <li>Form content: the forms, questions, files and settings you create.</li>
        <li>Responses: the answers, uploads and payment details that people submit to a form.</li>
        <li>Technical data: IP address, browser type and basic usage logs, used for security and abuse prevention.</li>
      </ul>
    ),
  },
  {
    id: "how-we-use-it",
    title: "How we use it",
    body: (
      <p>
        We use this information to run the service, send account and notification emails, protect against spam and
        abuse, and fix problems. We do not sell your data and we do not show advertising.
      </p>
    ),
  },
  {
    id: "form-owners-and-respondents",
    title: "Form owners and respondents",
    body: (
      <p>
        The person who creates a form decides what to ask and what to do with the answers. For responses, the form owner
        is responsible for how the data is used, and {COMPANY_NAME} stores it on the owner's behalf.
      </p>
    ),
  },
  {
    id: "respondent-requests",
    title: "Respondent requests",
    body: (
      <p>
        If you filled in someone's form and want your response removed or corrected, ask the form owner first, because
        they control that data. If you cannot reach them, write to {CONTACT_EMAIL} with the form link and we will help
        where we reasonably can. Form owners can delete individual responses from the responses page.
      </p>
    ),
  },
  {
    id: "service-providers",
    title: "Service providers",
    body: (
      <p>
        We use hosting, database, email, file storage and error-monitoring providers to run {COMPANY_NAME}. They process
        data only to provide those services to us. Payments made through UPI go directly to the form owner; we do not
        hold the money.
      </p>
    ),
  },
  {
    id: "cookies-and-storage",
    title: "Cookies and local storage",
    body: (
      <p>
        We store a sign-in token and display preferences (such as light or dark mode) in your browser. We do not use
        advertising cookies.
      </p>
    ),
  },
  {
    id: "retention-and-security",
    title: "Retention and security",
    body: (
      <p>
        We keep data while your account is active and delete it when you delete your account or the form. We use
        encrypted connections and access controls, but no system is perfectly secure.
      </p>
    ),
  },
  {
    id: "your-choices",
    title: "Your choices",
    body: (
      <p>
        You can edit your profile, delete responses and forms, and ask us to delete your account. Contact us at{" "}
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>
    ),
  },
  {
    id: "contact",
    title: "Contact and grievances",
    body: (
      <p>
        Email: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. {GRIEVANCE_OFFICER}.
      </p>
    ),
  },
];

export default function PrivacyPage() {
  return (
    <LegalLayout
      title="Privacy Policy"
      description="How Qivo handles account, form and response data."
      sections={sections}
    />
  );
}
