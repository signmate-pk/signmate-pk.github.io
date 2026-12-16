/**
 * Development-only Vite plugin for the dataset tool (tools/dataset-tool.html). It lets that page,
 * running in the dev server, read the training data folder and save what it extracts:
 *
 *   GET  /__datasets/file?path=<relative path>    a file from the datasets folder
 *   GET  /__datasets/list?path=<relative folder>  every file under a folder (relative paths)
 *   POST /__datasets/save?path=processed/<...>    writes the request body, only under processed/
 *
 * The datasets folder is SIGNBRIDGE_DATASETS, or "datasets" next to the project folder. Only requests
 * from this computer are served, paths must stay inside the folder, and nothing is ever deleted.
 * `apply: "serve"`: none of this exists in the built app.
 */
import { createReadStream } from "node:fs";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const MAX_BODY = 20 * 1024 * 1024;
const TYPES = { ".json": "application/json", ".mp4": "video/mp4", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".txt": "text/plain" };

/** Relative, forward slashes, no "..", no drive letters (same rule as src/datasets/downloadPlan.ts). */
export function isSafeRelativePath(relative) {
  if (typeof relative !== "string" || !relative || relative.length > 400) return false;
  if (/^[a-zA-Z]:|^[\\/]/.test(relative) || relative.includes("\\")) return false;
  return relative.split("/").every((part) => part !== "" && part !== "." && part !== ".." && /^[\w .()+-]+$/.test(part));
}

export function datasetsRoot(projectRoot) {
  return path.resolve(process.env.SIGNBRIDGE_DATASETS || path.join(projectRoot, "..", "datasets"));
}

function resolveInside(root, relative) {
  if (!isSafeRelativePath(relative)) return null;
  const resolved = path.resolve(root, ...relative.split("/"));
  return resolved.startsWith(root + path.sep) ? resolved : null;
}

const isLocal = (req) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket?.remoteAddress ?? "");

async function listFiles(folder, base, out, limit) {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (out.length >= limit) return;
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) await listFiles(full, base, out, limit);
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join("/"));
  }
}

export function datasetsDevPlugin() {
  return {
    name: "signbridge-datasets-dev",
    apply: "serve",
    configureServer(server) {
      const root = datasetsRoot(server.config.root);
      server.middlewares.use("/__datasets", async (req, res) => {
        const fail = (code, message) => {
          res.statusCode = code;
          res.setHeader("Content-Type", "text/plain");
          res.end(message);
        };
        try {
          if (!isLocal(req)) return fail(403, "Only this computer may use the dataset tool.");
          const url = new URL(req.url ?? "/", "http://localhost");
          const relative = url.searchParams.get("path") ?? "";
          const target = resolveInside(root, relative);
          if (!target) return fail(400, "Bad path.");

          if (req.method === "GET" && url.pathname === "/file") {
            const info = await stat(target).catch(() => null);
            if (!info?.isFile()) return fail(404, "No such file.");
            res.setHeader("Content-Type", TYPES[path.extname(target).toLowerCase()] ?? "application/octet-stream");
            res.setHeader("Content-Length", String(info.size));
            createReadStream(target).pipe(res);
            return;
          }
          if (req.method === "GET" && url.pathname === "/list") {
            const files = [];
            await listFiles(target, root, files, Number(url.searchParams.get("limit")) || 200000);
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(files));
            return;
          }
          if (req.method === "POST" && url.pathname === "/save") {
            if (!relative.startsWith("processed/")) return fail(403, "The tool may only write under processed/.");
            const chunks = [];
            let size = 0;
            for await (const chunk of req) {
              size += chunk.length;
              if (size > MAX_BODY) return fail(413, "Too large.");
              chunks.push(chunk);
            }
            await mkdir(path.dirname(target), { recursive: true });
            await writeFile(target, Buffer.concat(chunks));
            res.end("saved");
            return;
          }
          fail(404, "Unknown dataset tool request.");
        } catch (error) {
          fail(500, error instanceof Error ? error.message : String(error));
        }
      });
      server.config.logger.info(`  Dataset tool: datasets folder ${root}`);
    },
  };
}
