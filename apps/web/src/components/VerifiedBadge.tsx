/** Small Verified badge shown next to institution workspace names. */
export default function VerifiedBadge({ title = "Verified institution" }: { title?: string }) {
  return (
    <span className="verified-badge" title={title} aria-label={title}>
      ✓
    </span>
  );
}
