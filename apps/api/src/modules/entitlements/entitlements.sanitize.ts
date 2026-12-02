/**
 * Pure: returns a copy of the form settings with gated payment features turned
 * off (config kept) where the target workspace is not allowed them. Used when a
 * form is copied or restored so a copy cannot carry an enabled gated feature
 * into a workspace that may not use it. It does not touch scheduledPublishAt
 * and has no knowledge of the active-form count.
 */
export function sanitizeSettingsForEntitlements<
  T extends { manualUpi?: { enabled?: boolean } | undefined; payment?: { enabled?: boolean } | undefined },
>(settings: T, allowed: { manualUpi: boolean; razorpay: boolean }): T {
  const copy: T = { ...settings };
  if (!allowed.manualUpi && copy.manualUpi && copy.manualUpi.enabled === true) {
    copy.manualUpi = { ...copy.manualUpi, enabled: false };
  }
  if (!allowed.razorpay && copy.payment && copy.payment.enabled === true) {
    copy.payment = { ...copy.payment, enabled: false };
  }
  return copy;
}
