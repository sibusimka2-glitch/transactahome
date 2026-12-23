import express, { type Express, type Request, type Response, type NextFunction } from "express";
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
app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

// In production the API serves the built web app from the same origin, so one
// hosted service runs the whole platform. WEB_DIST_DIR points at the Vite
// build output; non-/api routes fall back to index.html for the SPA router.
const webDistDir = process.env.WEB_DIST_DIR;
if (webDistDir) {
  app.use(express.static(webDistDir, { index: "index.html", maxAge: "1h" }));
  app.get(/^\/(?!api\/).*/, (_req: Request, res: Response) => {
    res.sendFile("index.html", { root: webDistDir });
  });
}

// Global error handler — catches any unhandled errors from async route handlers
// Must have 4 parameters for Express to recognise it as an error handler.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: unknown, req: Request, res: Response, _next: NextFunction): void => {
  const status = (err as any)?.status ?? (err as any)?.statusCode ?? 500;
  const message =
    process.env.NODE_ENV === "production"
      ? "An unexpected error occurred"
      : (err instanceof Error ? err.message : String(err));

  logger.error({ err, method: req.method, url: req.url }, "Unhandled error");
  res.status(status).json({ error: message });
});

export default app;
