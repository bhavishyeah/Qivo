import { createHash } from "node:crypto";

/**
 * Server-side Cloudinary signing for direct browser uploads.
 *
 * The browser uploads files straight to Cloudinary (no bytes through our API);
 * we only hand it a short-lived signature. The API secret never leaves the
 * server. Uses Cloudinary's signing scheme: SHA-1 of the sorted, &-joined
 * params to sign, with the api_secret appended.
 */

export type CloudinarySignature = {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  /** Comma-separated formats Cloudinary will accept (signed); absent = any. */
  allowedFormats?: string;
};

export function isCloudinaryConfigured(): boolean {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET,
  );
}

/**
 * Build a signature for an upload into `folder`. Only the params included here
 * are signed, so the client must send exactly these (plus file + api_key +
 * timestamp + signature) to Cloudinary.
 */
export function signUpload(
  folder: string,
  opts?: { allowedFormats?: string },
): CloudinarySignature {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (!cloudName || !apiKey || !apiSecret) {
    const error = new Error("File uploads are not configured.");
    error.name = "UPLOAD_NOT_CONFIGURED";
    throw error;
  }

  const timestamp = Math.floor(Date.now() / 1000);

  // Params to sign, sorted alphabetically by key and joined with &.
  const paramsToSign: Record<string, string | number> = {
    folder,
    timestamp,
  };
  if (opts?.allowedFormats) paramsToSign["allowed_formats"] = opts.allowedFormats;
  const toSign = Object.keys(paramsToSign)
    .sort()
    .map((key) => `${key}=${paramsToSign[key]}`)
    .join("&");

  const signature = createHash("sha1")
    .update(toSign + apiSecret)
    .digest("hex");

  return {
    cloudName,
    apiKey,
    timestamp,
    signature,
    folder,
    ...(opts?.allowedFormats ? { allowedFormats: opts.allowedFormats } : {}),
  };
}

const CLOUDINARY_URL_RE =
  /https:\/\/res\.cloudinary\.com\/([^/\s"'\\]+)\/(image|video|raw)\/upload\/(?:[^/\s"'\\]*,[^/\s"'\\]*\/)?(?:v\d+\/)?([^\s"'\\?#]+)/g;

export type CloudinaryAsset = {
  resourceType: "image" | "video" | "raw";
  publicId: string;
};

/**
 * Find Cloudinary delivery URLs for our own cloud inside any JSON-ish value and
 * return the assets they point to. Other clouds' URLs are ignored.
 */
export function extractCloudinaryAssets(value: unknown): CloudinaryAsset[] {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  if (!cloudName) return [];
  const text = typeof value === "string" ? value : JSON.stringify(value ?? null);
  const seen = new Map<string, CloudinaryAsset>();
  for (const match of text.matchAll(CLOUDINARY_URL_RE)) {
    const [, cloud, type, rest] = match;
    if (cloud !== cloudName || !type || !rest) continue;
    let publicId: string;
    try {
      publicId = decodeURIComponent(rest);
    } catch {
      continue;
    }
    // Images and videos are addressed without their extension; raw files keep it.
    if (type !== "raw") publicId = publicId.replace(/\.[A-Za-z0-9]+$/, "");
    const resourceType = type as CloudinaryAsset["resourceType"];
    seen.set(`${resourceType}:${publicId}`, { resourceType, publicId });
  }
  return [...seen.values()];
}

/**
 * Best-effort deletion of uploaded assets. No-op when Cloudinary is not
 * configured. Never throws: failures are logged and skipped.
 */
export async function destroyAssets(assets: CloudinaryAsset[]): Promise<void> {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) return;

  for (const asset of assets.slice(0, 500)) {
    try {
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = createHash("sha1")
        .update(`public_id=${asset.publicId}&timestamp=${timestamp}${apiSecret}`)
        .digest("hex");
      const body = new URLSearchParams({
        public_id: asset.publicId,
        timestamp: String(timestamp),
        api_key: apiKey,
        signature,
      });
      const response = await fetch(
        `https://api.cloudinary.com/v1_1/${cloudName}/${asset.resourceType}/destroy`,
        { method: "POST", body },
      );
      if (!response.ok) {
        console.error(`Cloudinary destroy failed (${response.status}) for an asset.`);
      }
    } catch (err) {
      console.error("Cloudinary destroy error:", err);
    }
  }
}
