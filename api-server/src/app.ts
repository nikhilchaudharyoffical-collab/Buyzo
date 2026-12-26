import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
const normalizeOrigin = (origin: string) => origin.trim().replace(/\/$/, "");
const allowedOrigins = (process.env.FRONTEND_ORIGIN ?? "")
  .split(",")
  .map(normalizeOrigin)
  .filter(Boolean);
const developmentOrigins =
  process.env.NODE_ENV === "development"
    ? ["http://localhost:5173", "http://127.0.0.1:5173"]
    : [];
const allowedOriginSet = new Set([...allowedOrigins, ...developmentOrigins]);

// Block browser requests from any origin other than the configured frontend.
// Requests without an Origin header (payment webhooks, listener app, server-to-server
// calls such as the Vercel /api rewrite) cannot be origin-checked and are allowed through;
// sensitive endpoints still require their own auth.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (!origin || allowedOriginSet.has(normalizeOrigin(origin))) {
    next();
    return;
  }
  res.status(403).json({ error: "Origin not allowed" });
});

app.use(
  cors({
    credentials: true,
    origin: (origin, callback) => {
      if (!origin) {
        return callback(null, true);
      }
      return callback(null, allowedOriginSet.has(normalizeOrigin(origin)));
    },
  }),
);
// Keep the exact bytes of the body: the listener app's HMAC signature is computed over them.
app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = buf; } }));
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  logger.error({ err }, "Unhandled error");
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

export default app;
