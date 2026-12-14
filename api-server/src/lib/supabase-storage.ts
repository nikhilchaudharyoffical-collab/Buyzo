type SupabaseStorageConfig = {
  baseUrl: string;
  storageUrl: string;
  serviceRoleKey: string;
  bucket: string;
};

const getConfig = (): SupabaseStorageConfig => {
  const rawUrl = process.env.SUPABASE_URL?.trim() ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  const bucket = process.env.SUPABASE_STORAGE_BUCKET?.trim() || "digital-products";
  if (!rawUrl || !serviceRoleKey) {
    throw new Error("Supabase Storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the API server.");
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("SUPABASE_URL must be a valid http(s) URL");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("SUPABASE_URL must be a valid http(s) URL");
  }

  const baseUrl = url.origin;
  return { baseUrl, storageUrl: `${baseUrl}/storage/v1`, serviceRoleKey, bucket };
};

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

const storageUrlFromResponse = (value: string, baseUrl: string, storageUrl: string) => {
  const url = value.startsWith("/object/")
    ? new URL(`${storageUrl}${value}`)
    : new URL(value, `${storageUrl}/`);
  if (url.origin !== baseUrl) {
    throw new Error("Supabase Storage returned an invalid signed URL");
  }
  return url;
};

const postStorage = async <T>(config: SupabaseStorageConfig, path: string, body: Record<string, unknown>) => {
  const response = await fetch(`${config.storageUrl}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.serviceRoleKey}`,
      apikey: config.serviceRoleKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`Supabase Storage request failed (HTTP ${response.status})`);
  }
  return { config, result: await response.json() as T };
};

export const supabaseSignedUploadUrl = async (key: string) => {
  const config = getConfig();
  const { result } = await postStorage<{ url?: string }>(
    config,
    `/object/upload/sign/${encodeURIComponent(config.bucket)}/${encodePath(key)}`,
    {},
  );
  if (!result.url) {
    throw new Error("Supabase Storage did not return a signed upload URL");
  }
  return storageUrlFromResponse(result.url, config.baseUrl, config.storageUrl).toString();
};

export const supabaseSignedDownloadUrl = async (key: string, expiresIn = 3600, download = true) => {
  const config = getConfig();
  const { result } = await postStorage<{ signedURL?: string; signedUrl?: string }>(
    config,
    `/object/sign/${encodeURIComponent(config.bucket)}/${encodePath(key)}`,
    { expiresIn },
  );
  const signedUrl = result.signedURL ?? result.signedUrl;
  if (!signedUrl) {
    throw new Error("Supabase Storage did not return a signed download URL");
  }
  const url = storageUrlFromResponse(signedUrl, config.baseUrl, config.storageUrl);
  if (download) url.searchParams.set("download", "");
  return url.toString();
};
