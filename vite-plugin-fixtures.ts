/**
 * A dev/preview server plugin that serves the generated test fixtures.
 *
 * Browser tests need the same bytes the Node tests use, and the application is
 * not allowed to upload them anywhere: serving them from the same origin keeps
 * the tests local. It is only wired into `vp dev` and `vp preview`, never into
 * a production build.
 */

import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { Connect, Plugin } from "vite";

const PREFIX = "/e2e-fixtures/";

const handler: Connect.NextHandleFunction = (req, res, next) => {
  const url = req.url ?? "";
  if (!url.startsWith(PREFIX)) {
    next();
    return;
  }
  const name = url.slice(PREFIX.length).split("?")[0];
  if (name === "" || !/^[a-z0-9-]+\.pdf$/.test(name)) {
    res.statusCode = 400;
    res.end("bad fixture name");
    return;
  }
  const file = join(process.cwd(), "test", "fixtures", name);
  void readFile(file)
    .then((bytes) => {
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Cache-Control", "no-store");
      res.end(bytes);
    })
    .catch(() => {
      res.statusCode = 404;
      res.end("fixture not found");
    });
};

export function serveTestFixtures(): Plugin {
  return {
    name: "pdfeditor-serve-test-fixtures",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}
