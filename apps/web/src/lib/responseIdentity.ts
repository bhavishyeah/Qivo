import { neutralizeFormula } from "./manualUpi";
import { respondentIdentity } from "./respondent";
import type { ResponseRecord } from "../types";

/**
 * Respondent identity columns for CSV and Excel (added together so the two
 * exports cannot diverge). Present only when some response has a signed-in
 * respondent. Values go through the same formula neutralisation as the UPI
 * cells, because a name is typed by the respondent.
 */
export function identityColumns(responses: ResponseRecord[]): {
  headers: string[];
  cells: (response: ResponseRecord) => string[];
} {
  const include = responses.some((r) => respondentIdentity(r) !== null);
  if (!include) return { headers: [], cells: () => [] };
  return {
    headers: ["Respondent name", "Respondent email", "Respondent email verified"],
    cells: (response) => {
      const identity = respondentIdentity(response);
      if (!identity) return ["", "", ""];
      return [
        neutralizeFormula(identity.name),
        neutralizeFormula(identity.email),
        identity.verified ? "yes" : "no",
      ];
    },
  };
}
