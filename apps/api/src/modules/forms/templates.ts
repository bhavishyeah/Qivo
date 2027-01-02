// Built-in form templates: full FormSchema snapshots (sections, questions,
// settings and share-poster details). Copying one into a workspace goes through
// createFormFromBuiltInTemplate in form.service.ts, which gives every section
// and question a fresh id and applies the workspace's plan entitlements.
import type { FormSchema } from "./form.service.js";
export type BuiltInTemplate = {
  id: string;
  name: string;
  description: string;
  category: string;
  /** True when the schema carries an enabled fixed-fee payment config. */
  hasPayment: boolean;
  /** Plain-language note about the fee, shown in the preview. */
  paymentNote?: string;
  schema: FormSchema;
};
const baseSettings = {
  collectEmail: false,
  allowMultipleResponses: true,
  allowPartialSave: false,
  responseNotification: "off" as const,
  sendConfirmationEmail: false,
  responseEditing: "disabled" as const,
  responseEditMinutes: 15,
};
export const TEMPLATES: BuiltInTemplate[] = [
  {
    id: "hackathon-registration",
    name: "Hackathon Registration",
    description: "Register teams for a hackathon with team details, skills and a registration fee.",
    category: "Events",
    hasPayment: true,
    paymentNote: "Registration fee of Rs 200 per team. Change the amount before you publish.",
    schema: {
      version: 1,
      sections: [
        {
          id: "hack_s1",
          title: "Team details",
          questions: [
            { id: "hack_q1", label: "Team name", type: "SHORT_TEXT", required: true },
            { id: "hack_q2", label: "Team leader name", type: "SHORT_TEXT", required: true },
            { id: "hack_q3", label: "Leader email", type: "EMAIL", required: true },
            { id: "hack_q4", label: "Leader phone number", type: "PHONE", required: true },
            {
              id: "hack_q5",
              label: "Team size",
              type: "SINGLE_CHOICE",
              required: true,
              options: [
                { value: "2", label: "2 members" },
                { value: "3", label: "3 members" },
                { value: "4", label: "4 members" },
              ],
            },
            {
              id: "hack_q6",
              label: "Other team members",
              description: "Write one name per line with their college and year.",
              type: "LONG_TEXT",
              required: true,
            },
          ],
        },
        {
          id: "hack_s2",
          title: "Skills and idea",
          questions: [
            {
              id: "hack_q7",
              label: "Skills in your team",
              type: "MULTIPLE_CHOICE",
              required: true,
              options: [
                { value: "frontend", label: "Frontend" },
                { value: "backend", label: "Backend" },
                { value: "mobile", label: "Mobile apps" },
                { value: "ml", label: "AI / ML" },
                { value: "hardware", label: "Hardware / IoT" },
                { value: "design", label: "UI / UX design" },
              ],
            },
            {
              id: "hack_q8",
              label: "Have you joined a hackathon before?",
              type: "YES_NO",
              required: true,
            },
            {
              id: "hack_q9",
              label: "Problem or idea you want to work on",
              type: "LONG_TEXT",
              required: false,
            },
          ],
        },
      ],
      settings: {
        ...baseSettings,
        payment: {
          enabled: true,
          mode: "fixed",
          amount: 20000,
          description: "Team registration fee",
        },
        poster: {
          tagline: "Build something great",
          subheading: "24-hour hackathon",
          venue: "Main auditorium",
          layout: "indigo",
        },
      },
    },
  },
  {
    id: "workshop-registration",
    name: "Workshop Registration",
    description: "Sign up participants for a paid technical or creative workshop.",
    category: "Events",
    hasPayment: true,
    paymentNote: "Workshop fee of Rs 100 per person. Change the amount before you publish.",
    schema: {
      version: 1,
      sections: [
        {
          id: "wsreg_s1",
          title: "Your details",
          questions: [
            { id: "wsreg_q1", label: "Full name", type: "SHORT_TEXT", required: true },
            { id: "wsreg_q2", label: "Email", type: "EMAIL", required: true },
            { id: "wsreg_q3", label: "Phone number", type: "PHONE", required: true },
            { id: "wsreg_q4", label: "College and department", type: "SHORT_TEXT", required: true },
            {
              id: "wsreg_q5",
              label: "Experience level",
              type: "SINGLE_CHOICE",
              required: true,
              options: [
                { value: "beginner", label: "Beginner" },
                { value: "intermediate", label: "Intermediate" },
                { value: "advanced", label: "Advanced" },
              ],
            },
            {
              id: "wsreg_q6",
              label: "Will you bring a laptop?",
              type: "YES_NO",
              required: true,
            },
            {
              id: "wsreg_q7",
              label: "What do you hope to learn?",
              type: "LONG_TEXT",
              required: false,
            },
          ],
        },
      ],
      settings: {
        ...baseSettings,
        payment: {
          enabled: true,
          mode: "fixed",
          amount: 10000,
          description: "Workshop fee",
        },
        poster: {
          tagline: "Learn by doing",
          subheading: "Hands-on workshop",
          venue: "Seminar hall",
          layout: "forest",
        },
      },
    },
  },
  {
    id: "workshop-feedback",
    name: "Workshop Feedback",
    description: "Collect ratings and comments after a workshop or session.",
    category: "Feedback",
    hasPayment: false,
    schema: {
      version: 1,
      sections: [
        {
          id: "wsfb_s1",
          title: "Your feedback",
          questions: [
            {
              id: "wsfb_q1",
              label: "Overall experience",
              type: "RATING",
              required: true,
              settings: { min: 1, max: 5 },
            },
            {
              id: "wsfb_q2",
              label: "Content and explanations",
              type: "RATING",
              required: true,
              settings: { min: 1, max: 5 },
            },
            {
              id: "wsfb_q3",
              label: "Speaker and delivery",
              type: "RATING",
              required: true,
              settings: { min: 1, max: 5 },
            },
            {
              id: "wsfb_q4",
              label: "Would you recommend this workshop to a friend?",
              type: "YES_NO",
              required: true,
            },
            {
              id: "wsfb_q5",
              label: "What did you like most?",
              type: "LONG_TEXT",
              required: false,
            },
            {
              id: "wsfb_q6",
              label: "What could be better?",
              type: "LONG_TEXT",
              required: false,
            },
          ],
        },
      ],
      settings: {
        ...baseSettings,
        poster: {
          tagline: "Tell us how it went",
          subheading: "Workshop feedback",
          layout: "plum",
        },
      },
    },
  },
  {
    id: "event-attendance",
    name: "Event Attendance",
    description: "Quick attendance check-in with a roll number, for classes or events.",
    category: "Education",
    hasPayment: false,
    schema: {
      version: 1,
      sections: [
        {
          id: "att_s1",
          title: "Attendance",
          questions: [
            { id: "att_q1", label: "Full name", type: "SHORT_TEXT", required: true },
            { id: "att_q2", label: "Roll number", type: "SHORT_TEXT", required: true },
            { id: "att_q3", label: "Department and year", type: "SHORT_TEXT", required: true },
            { id: "att_q4", label: "Date", type: "DATE", required: true },
          ],
        },
      ],
      settings: {
        ...baseSettings,
        poster: {
          tagline: "Mark your presence",
          subheading: "Attendance check-in",
          layout: "accent",
        },
      },
    },
  },
  {
    id: "club-recruitment",
    name: "Club Recruitment",
    description: "Recruit new members for a college club with interests and availability.",
    category: "Community",
    hasPayment: false,
    schema: {
      version: 1,
      sections: [
        {
          id: "club_s1",
          title: "About you",
          questions: [
            { id: "club_q1", label: "Full name", type: "SHORT_TEXT", required: true },
            { id: "club_q2", label: "Email", type: "EMAIL", required: true },
            { id: "club_q3", label: "Phone number", type: "PHONE", required: true },
            { id: "club_q4", label: "Department and year", type: "SHORT_TEXT", required: true },
          ],
        },
        {
          id: "club_s2",
          title: "Your interests",
          questions: [
            {
              id: "club_q5",
              label: "Which team do you want to join?",
              type: "SINGLE_CHOICE",
              required: true,
              options: [
                { value: "tech", label: "Technical" },
                { value: "design", label: "Design" },
                { value: "content", label: "Content and social media" },
                { value: "events", label: "Events and logistics" },
              ],
            },
            {
              id: "club_q6",
              label: "Why do you want to join?",
              type: "LONG_TEXT",
              required: true,
            },
            {
              id: "club_q7",
              label: "Hours you can give each week",
              type: "SINGLE_CHOICE",
              required: true,
              options: [
                { value: "1-3", label: "1 to 3 hours" },
                { value: "4-6", label: "4 to 6 hours" },
                { value: "7+", label: "7 hours or more" },
              ],
            },
            {
              id: "club_q8",
              label: "Link to your portfolio or profile",
              type: "URL",
              required: false,
            },
          ],
        },
      ],
      settings: {
        ...baseSettings,
        poster: {
          tagline: "Join the club",
          subheading: "Recruitment open",
          layout: "cherry",
        },
      },
    },
  },
  {
    id: "fest-rsvp",
    name: "Fest RSVP",
    description: "Let guests confirm they are coming to your college fest.",
    category: "Events",
    hasPayment: false,
    schema: {
      version: 1,
      sections: [
        {
          id: "fest_s1",
          title: "RSVP",
          questions: [
            { id: "fest_q1", label: "Full name", type: "SHORT_TEXT", required: true },
            { id: "fest_q2", label: "Email", type: "EMAIL", required: true },
            {
              id: "fest_q3",
              label: "Will you attend?",
              type: "SINGLE_CHOICE",
              required: true,
              options: [
                { value: "yes", label: "Yes, I will be there" },
                { value: "maybe", label: "Maybe" },
                { value: "no", label: "No, I cannot make it" },
              ],
            },
            {
              id: "fest_q4",
              label: "Number of guests with you",
              type: "NUMBER",
              required: false,
            },
            {
              id: "fest_q5",
              label: "Events you want to attend",
              type: "MULTIPLE_CHOICE",
              required: false,
              options: [
                { value: "music", label: "Music night" },
                { value: "dance", label: "Dance" },
                { value: "tech", label: "Tech events" },
                { value: "food", label: "Food stalls" },
              ],
            },
            {
              id: "fest_q6",
              label: "Anything we should know (food or access needs)?",
              type: "LONG_TEXT",
              required: false,
            },
          ],
        },
      ],
      settings: {
        ...baseSettings,
        poster: {
          tagline: "You are invited",
          subheading: "Annual college fest",
          venue: "College campus",
          layout: "wine",
        },
      },
    },
  },
];
// Read-only preview shape shared by built-in and workspace templates. It never
// carries internal section or question ids.
export type TemplatePreview = {
  id: string;
  name: string;
  description: string | null;
  category: string;
  custom: boolean;
  hasPayment: boolean;
  paymentNote: string | null;
  poster: {
    tagline: string | null;
    subheading: string | null;
    venue: string | null;
    layout: string | null;
  };
  questionCount: number;
  sections: Array<{
    title: string;
    questions: Array<{
      label: string;
      description: string | null;
      type: string;
      required: boolean;
      options: string[];
      scale: { min: number; max: number } | null;
    }>;
  }>;
};
export function buildTemplatePreview(input: {
  id: string;
  name: string;
  description: string | null;
  category: string;
  custom: boolean;
  paymentNote?: string | undefined;
  schema: FormSchema;
}): TemplatePreview {
  const { schema } = input;
  const poster = schema.settings.poster;
  const sections = schema.sections.map((section) => ({
    title: section.title,
    questions: section.questions.map((q) => {
      const min = q.settings?.min;
      const max = q.settings?.max;
      return {
        label: q.label,
        description: typeof q.description === "string" && q.description !== "" ? q.description : null,
        type: q.type,
        required: q.required,
        options: (q.options ?? []).map((o) => o.label),
        scale:
          (q.type === "RATING" || q.type === "LINEAR_SCALE") &&
          typeof min === "number" &&
          typeof max === "number"
            ? { min, max }
            : null,
      };
    }),
  }));
  const questionCount = sections.reduce(
    (sum, s) =>
      sum + s.questions.filter((q) => q.type !== "TEXT_BLOCK" && q.type !== "IMAGE_BLOCK").length,
    0,
  );
  return {
    id: input.id,
    name: input.name,
    description: input.description,
    category: input.category,
    custom: input.custom,
    hasPayment: schema.settings.payment?.enabled === true,
    paymentNote: input.paymentNote ?? null,
    poster: {
      tagline: poster?.tagline ?? null,
      subheading: poster?.subheading ?? null,
      venue: poster?.venue ?? null,
      layout: poster?.layout ?? null,
    },
    questionCount,
    sections,
  };
}
export function getBuiltInTemplate(id: string): BuiltInTemplate | undefined {
  return TEMPLATES.find((t) => t.id === id);
}
