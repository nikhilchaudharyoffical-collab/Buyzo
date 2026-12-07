import { Router, type IRouter, type Request, type Response } from "express";
import { Readable } from "node:stream";
import { requireAdminAuth } from "./store";

const router: IRouter = Router();

/**
 * The Instagram automation runs as a separate Python service (ig-bot). The admin panel never talks to it
 * directly: requests come here, are checked against the admin session, and are forwarded with a secret token.
 */
export const forwardToBot = async (req: Request, res: Response) => {
  const base = (process.env.IG_BOT_URL ?? "").replace(/\/$/, "");
  const token = process.env.IG_BOT_TOKEN ?? "";
  if (!base || !token) {
    res.status(503).json({ error: "The Instagram bot is not connected yet. Set IG_BOT_URL and IG_BOT_TOKEN on the server." });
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
