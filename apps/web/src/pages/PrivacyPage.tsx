import LegalLayout, { type LegalSection } from "../components/LegalLayout";
import { COMPANY_NAME, CONTACT_EMAIL, GRIEVANCE_OFFICER } from "../lib/legal";
import { CONSENT_SENTENCE } from "../lib/consentCopy";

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
        <li>
          When you sign in to submit a form: your name, your email, a password hash or your Google account identifier, the
          time and version of your consent, and the response linked to your account.
        </li>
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
        abuse, and fix problems. When you sign in to submit a form we also use your details to sign you in again, to show
        your responses in My registrations and to give your identity to the form's organiser. We do not sell your data and
        we do not show advertising.
      </p>
    ),
  },
  {
    id: "form-owners-and-respondents",
    title: "Form owners and respondents",
    body: (
      <>
        <p>
          The person who creates a form decides what to ask and what to do with the answers. For responses, the form owner
          is responsible for how the data is used, and {COMPANY_NAME} stores it on the owner's behalf.
        </p>
        <p>
          When a form asks respondents to sign in, the organiser sees your name and your email next to your response, in
          the response list, the response details and the exports. Emails that were typed at sign-up and not confirmed are
          marked "Unverified", and organisers must not treat an unverified email as proof of who you are. {COMPANY_NAME}{" "}
          never shows anyone your password. If you delete your account, your identity is unlinked from your responses and
          the key that stops a second response is cleared, but the organiser keeps your answers.
        </p>
        <p>
          Your account data export also lists the time and version of your consent and where your account was created
          from.
        </p>
      </>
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
      <>
        <p>
          {COMPANY_NAME} does not set cookies. It keeps the following in your browser's local storage, or in session
          storage or memory if local storage is blocked:
        </p>
        <ul>
          <li>qivo_token: your sign-in token.</li>
          <li>qivo-color-scheme and the plan banner dismiss keys: your display preferences and closed notices.</li>
          <li>qivo_pending_submit_v1: answers you have not submitted yet, for up to 6 hours, so a form survives sign-in.</li>
          <li>qivo_oauth_v1: the one-time state for a Google sign-in redirect, for up to 10 minutes.</li>
          <li>qivo_consent_v1: your choice, only if you reject saving your name and email.</li>
          <li>qivo_storage_notice_v1: that you closed the storage notice.</li>
          <li>qivo:shuffle-seed:(form id): a random number that keeps a form's question order stable for you.</li>
          <li>qivo:editor-draft:v1: safety copies of a form you are editing (form owners only).</li>
          <li>qivo_consent_reload_v1 (session storage): stops a page from reloading more than once after an update.</li>
          <li>The qivo-shell-v1 cache: the app's own files, so pages load faster.</li>
        </ul>
        <p>
          Google sign-in, Razorpay and Cloudflare Turnstile may set their own cookies, and error reports may be sent to our
          monitoring service. We do not use advertising cookies. Anonymous counts such as form views, form starts and
          sign-in prompts run before you make a choice and stop after you reject; they carry nothing that identifies you.
        </p>
      </>
    ),
  },
  {
    id: "respondent-accounts",
    title: "Accounts created from forms",
    body: (
      <>
        <p>
          When you press Submit on a form that asks you to sign in, you can create a Qivo account or use Google. You see
          this before anything is created: "{CONSENT_SENTENCE}". The account is created only after you accept.
        </p>
        <p>
          It is a lighter account with no workspace until you create a form. On that device you stay signed in for up to
          365 days, renewed each time you use it. You can log out at any time, delete the account from Settings and export
          your data from Settings.
        </p>
      </>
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
      <>
        <p>
          You can edit your profile, delete responses and forms, and ask us to delete your account. Contact us at{" "}
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
        </p>
        <p>
          You can reject saving your name and email. Your answers stay on the page, but when the organiser requires
          sign-in you cannot submit that form through {COMPANY_NAME} without accepting.
        </p>
      </>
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
