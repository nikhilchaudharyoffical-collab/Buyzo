import { Router, type IRouter, type Request, type Response } from "express";
import { Readable } from "node:stream";
import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { requireAdminAuth } from "./store";

const router: IRouter = Router();
export const botRegisterRouter: IRouter = Router();

/**
 * Free tunnels (Cloudflare quick tunnel) change their address whenever they restart. So the bot tells the backend
 * where it is: it posts its current address here, signed with the shared token, and we remember it in the database.
 * IG_BOT_URL, when set, always wins.
 */
let cached: { url: string; at: number } | null = null;
const botBase = async (): Promise<string> => {
  const fixed = (process.env.IG_BOT_URL ?? "").replace(/\/$/, "");
  if (fixed) return fixed;
  if (cached && Date.now() - cached.at < 30_000) return cached.url;
  try {
    const result = await db.execute(sql`SELECT value FROM store_settings WHERE key = 'ig_bot_url'`);
    const url = String((result.rows[0] as { value?: string } | undefined)?.value ?? "");
    cached = { url, at: Date.now() };
    return url;
  } catch {
    return "";
  }
};

const tokenMatches = (sent: string) => {
  const expected = process.env.IG_BOT_TOKEN ?? "";
  if (!expected || sent.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
};

botRegisterRouter.post("/", async (req: Request, res: Response) => {
  if (!tokenMatches(String(req.headers["x-bot-token"] ?? ""))) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  const url = String((req.body as { url?: string } | undefined)?.url ?? "").trim().replace(/\/$/, "");
  if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/i.test(url)) {
    res.status(400).json({ error: "url must be an https address like https://name.trycloudflare.com" });
    return;
  }
  await db.execute(sql`INSERT INTO store_settings (key, value) VALUES ('ig_bot_url', ${url}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  cached = { url, at: Date.now() };
  res.json({ ok: true });
});

/**
 * The Instagram automation runs as a separate Python service (ig-bot). The admin panel never talks to it
 * directly: requests come here, are checked against the admin session, and are forwarded with a secret token.
 */
export const forwardToBot = async (req: Request, res: Response) => {
  const base = await botBase();
  const token = process.env.IG_BOT_TOKEN ?? "";
  if (!base || !token) {
    res.status(503).json({ error: "The Instagram bot is not connected yet. Start the bot and set IG_BOT_TOKEN on the server." });
    return;
  }

  const headers: Record<string, string> = { "X-Bot-Token": token };
  const init: RequestInit & { duplex?: "half" } = { method: req.method, headers };
  const hasBody = !["GET", "HEAD", "DELETE"].includes(req.method);
  let timeoutMs = 60_000;
  if (hasBody) {
    if (req.is("application/json")) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(req.body ?? {});
    } else {
      // Video uploads are streamed straight through instead of being held in memory.
      timeoutMs = 10 * 60_000;
      if (req.headers["content-type"]) headers["Content-Type"] = String(req.headers["content-type"]);
      if (req.headers["content-length"]) headers["Content-Length"] = String(req.headers["content-length"]);
      init.body = Readable.toWeb(req) as unknown as BodyInit;
      init.duplex = "half";
    }
  }
  init.signal = AbortSignal.timeout(timeoutMs);

  try {
    const upstream = await fetch(`${base}${req.url}`, init);
    res.status(upstream.status);
    res.setHeader("Content-Type", upstream.headers.get("content-type") ?? "application/json");
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    res.status(502).json({ error: "Could not reach the Instagram bot. Check that it is running and that IG_BOT_URL is correct." });
  }
};

router.use("/", requireAdminAuth, forwardToBot);

export default router;
