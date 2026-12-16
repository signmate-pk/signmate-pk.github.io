/**
 * Development-only Vite plugin for the live log (src/recognition/liveLog.ts). When the app runs in the
 * dev server opened with ?livelog, each two-handed sign's entry is posted here and saved outside the
 * project:
 *
 *   POST /__livelog/append    one JSON entry → one line of <folder>/live-<local date>.jsonl
 *
 * The folder is SIGNBRIDGE_LIVE_LOG, or personal/live-logs in the datasets folder (SIGNBRIDGE_DATASETS,
 * or "datasets" next to the project folder). Only requests from this computer (and from a localhost
 * page) are served; the plugin only appends, never reads or deletes. `apply: "serve"`: none of this
 * exists in the built app.
 */
import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { datasetsRoot } from "./datasets-dev-plugin.mjs";

const MAX_BODY = 2 * 1024 * 1024;

const isLocal = (req) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket?.remoteAddress ?? "");
const isLocalPage = (req) => {
  const origin = req.headers?.origin;
  return !origin || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
};

export function liveLogFolder(projectRoot) {
  return path.resolve(process.env.SIGNBRIDGE_LIVE_LOG || path.join(datasetsRoot(projectRoot), "personal", "live-logs"));
}

/** The day's file, by the computer's local date. */
export function liveLogFile(folder, date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return path.join(folder, `live-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.jsonl`);
}

export function liveLogDevPlugin() {
  return {
    name: "signbridge-live-log-dev",
    apply: "serve",
    configureServer(server) {
      const folder = liveLogFolder(server.config.root);
      server.middlewares.use("/__livelog", async (req, res) => {
        const fail = (code, message) => {
          res.statusCode = code;
          res.setHeader("Content-Type", "text/plain");
          res.end(message);
        };
        try {
          if (!isLocal(req) || !isLocalPage(req)) return fail(403, "Only this computer may write the live log.");
          const url = new URL(req.url ?? "/", "http://localhost");
          if (req.method !== "POST" || url.pathname !== "/append") return fail(404, "Unknown live log request.");
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > MAX_BODY) return fail(413, "Too large.");
            chunks.push(chunk);
          }
          let entry;
          try {
            entry = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            return fail(400, "Not JSON.");
          }
          if (!entry || typeof entry !== "object" || entry.v !== 1) return fail(400, "Not a live log entry.");
          await mkdir(folder, { recursive: true });
          const file = liveLogFile(folder);
          await appendFile(file, `${JSON.stringify(entry)}\n`, "utf8");
          res.setHeader("Content-Type", "text/plain");
          res.end(file);
        } catch (error) {
          fail(500, error instanceof Error ? error.message : String(error));
        }
      });
      server.config.logger.info(`  Live log: open the app with ?livelog (e.g. /?livelog#/translate) to save two-handed signs to ${folder}`);
    },
  };
}
