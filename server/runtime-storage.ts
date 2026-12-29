import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BUNDLE_DATA_DIR = path.resolve(process.cwd(), "data");
const TMP_DATA_DIR = path.join(os.tmpdir(), "acepredict-data");

let detectedReadOnly: boolean | null = null;

function isWriteableDir(dirPath: string): boolean {
  try {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true });
    }
    const probeFile = path.join(dirPath, `.write-probe-${process.pid}-${Date.now()}`);
    fs.writeFileSync(probeFile, "1", "utf8");
    fs.unlinkSync(probeFile);
    return true;
  } catch {
    return false;
  }
}

export function isServerlessRuntime(): boolean {
  if (
    process.env.VERCEL === "1" ||
    Boolean(process.env.VERCEL_ENV) ||
    Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME) ||
    Boolean(process.env.NETLIFY)
  ) {
    return true;
  }
  if (detectedReadOnly === null) {
    detectedReadOnly = !isWriteableDir(BUNDLE_DATA_DIR);
  }
  return detectedReadOnly;
}

export function getWritableDataDir(): string {
  return isServerlessRuntime() ? TMP_DATA_DIR : BUNDLE_DATA_DIR;
}

export function resolveDataReadPath(fileName: string): string {
  const safeName = path.basename(fileName);
  const writableCandidate = path.join(getWritableDataDir(), safeName);
  if (fs.existsSync(writableCandidate)) {
    return writableCandidate;
  }
  return path.join(BUNDLE_DATA_DIR, safeName);
}

export function resolveDataWritePath(fileName: string): string {
  const safeName = path.basename(fileName);
  return path.join(getWritableDataDir(), safeName);
}

export function readDataFileTextSync(fileName: string): string | null {
  try {
    const filePath = resolveDataReadPath(fileName);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    return raw.trim() ? raw : null;
  } catch {
    return null;
  }
}

export function writeDataAtomicSync(fileName: string, content: string): boolean {
  try {
    const targetPath = resolveDataWritePath(fileName);
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function writeDataAtomicAsync(fileName: string, content: string): Promise<boolean> {
  try {
    const targetPath = resolveDataWritePath(fileName);
    const dir = path.dirname(targetPath);
    await fs.promises.mkdir(dir, { recursive: true });
    const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
    await fs.promises.writeFile(tmpPath, content, "utf8");
    await fs.promises.rename(tmpPath, targetPath);
    return true;
  } catch {
    return false;
  }
}

function getRemoteKvConfig(): { url: string; token: string } | null {
  const url = (
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL ||
    ""
  )
    .trim()
    .replace(/\/+$/, "");
  const token = (
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    ""
  ).trim();
  if (!url || !token || !/^https:\/\//i.test(url)) {
    return null;
  }
  return { url, token };
}

export function isRemoteKvConfigured(): boolean {
  return getRemoteKvConfig() !== null;
}

export async function remoteKvGetJson<T>(key: string): Promise<T | null> {
  const cfg = getRemoteKvConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(["GET", key]),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { result?: unknown };
    if (typeof payload?.result !== "string" || !payload.result.trim()) {
      return null;
    }
    return JSON.parse(payload.result) as T;
  } catch (err) {
    console.warn(`[RuntimeStorage] KV read failed for ${key}:`, err instanceof Error ? err.message : err);
    return null;
  }
}

export async function remoteKvSetJson(key: string, value: unknown): Promise<boolean> {
  const cfg = getRemoteKvConfig();
  if (!cfg) return false;
  try {
    const serialized = typeof value === "string" ? value : JSON.stringify(value);
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(["SET", key, serialized]),
      signal: AbortSignal.timeout(6_000),
    });
    return res.ok;
  } catch (err) {
    console.warn(`[RuntimeStorage] KV write failed for ${key}:`, err instanceof Error ? err.message : err);
    return false;
  }
}

export function getRuntimeStorageDiagnostics(): {
  isServerless: boolean;
  remoteKvConfigured: boolean;
  storageMode: "upstash-redis" | "local-disk" | "ephemeral-tmp";
} {
  const serverless = isServerlessRuntime();
  const kv = isRemoteKvConfigured();
  return {
    isServerless: serverless,
    remoteKvConfigured: kv,
    storageMode: kv ? "upstash-redis" : serverless ? "ephemeral-tmp" : "local-disk",
  };
}
