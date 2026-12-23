import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { existsSync, readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

/* Standalone case studies live in public/ as their own HTML documents rather
   than as routes in the SPA. A static host resolves "/surprise-rail/" to the
   index.html inside that folder on its own, but vite's dev server does not: its
   SPA fallback catches the directory request first and hands back the portfolio
   shell. That makes such a link work when deployed and break locally — so
   rewrite the directory form to the file before the fallback ever sees it.

   Only folders that really do hold an index.html are rewritten, so an unrelated
   404 still reads as a 404 instead of being redirected into nothing.

   That check is made PER REQUEST rather than once at boot. Scanning public/ at
   startup meant a case study added while the server was running stayed invisible
   to it: the folder existed on disk, the deployed link was fine, and localhost
   quietly served the SPA shell instead until someone thought to restart. The
   stat is one existsSync on a path that already matched the bare-directory
   shape, so it only runs on requests that could plausibly be a case study. */
function publicDirIndexes() {
  const root = resolve(__dirname, "public");

  return {
    name: "public-dir-indexes",
    configureServer(server: import("vite").ViteDevServer) {
      if (!existsSync(root)) return;
      server.middlewares.use((req, res, next) => {
        const url = req.url;
        if (url) {
          const [path, query] = url.split("?");
          /* GitHub Pages answers a bare directory (/about, /mixr) with a 301 to
             its slash; without one, dev served the app's Home instead. */
          const bare = /^\/([\w.-]+)$/.exec(path)?.[1];
          if (
            bare &&
            (existsSync(resolve(root, bare, "index.html")) || existsSync(resolve(__dirname, bare, "index.html")))
          ) {
            res.statusCode = 301;
            res.setHeader("Location", `/${bare}/${query ? `?${query}` : ""}`);
            res.end();
            return;
          }
          const name = /^\/([^/]+)\/$/.exec(path)?.[1];
          /* Segment is slash-free by construction, but ".." would still climb
             out of public/ once resolve() got hold of it. */
          if (
            name &&
            /^[\w.-]+$/.test(name) &&
            name !== "." &&
            name !== ".." &&
            existsSync(resolve(root, name, "index.html"))
          ) {
            req.url = `/${name}/index.html${query ? `?${query}` : ""}`;
          }
        }
        next();
      });
    },
  };
}

/* The static case studies wear the app's own nav and footer.

   Each holds mount points (#site-nav, #site-foot) and gets src/static-chrome.tsx,
   which renders the same NavBar and SiteFooter that Home and About do into
   them, so the pages can no longer drift from the app.

   Dev: a mounted page is served with Vite's client, React's refresh preamble
   and the entry script added, so it runs (and hot-reloads) like the app.
   Build: the entry is a second input, and its hashed script, its stylesheets
   and its chunks' preloads are written into the copied pages. The stylesheets
   go first in the document, ahead of the page's own <style>, so the page still
   wins any rule the two share. */
const CHROME_ENTRY = "src/static-chrome.tsx";
const hasChromeMount = (html: string) => /\sid="site-(nav|foot)"/.test(html);
// the pages omit <head>; this is the first line of every one of them
const afterCharset = (html: string, tags: string) =>
  html.replace(/<meta charset[^>]*>/i, (m) => `${m}\n${tags}`);

type BuiltChunk = {
  type: "chunk";
  isEntry: boolean;
  name: string;
  fileName: string;
  imports: string[];
  viteMetadata?: { importedCss: Set<string> };
};

function siteChrome(): Plugin {
  const pub = resolve(__dirname, "public");
  let base = "/";

  return {
    name: "site-chrome",
    config(_config, env) {
      if (env.command !== "build") return;
      return {
        build: {
          rollupOptions: {
            input: {
              main: resolve(__dirname, "index.html"),
              about: resolve(__dirname, "about/index.html"),
              everything: resolve(__dirname, "everything/index.html"),
              "static-chrome": resolve(__dirname, CHROME_ENTRY),
            },
          },
        },
      };
    },
    configResolved(config) {
      base = config.base;
    },
    configureServer(server) {
      // Runs after publicDirIndexes has turned /name/ into /name/index.html.
      server.middlewares.use((req, res, next) => {
        const name = /^\/([\w.-]+)\/index\.html$/.exec(req.url?.split("?")[0] ?? "")?.[1];
        const file = name && name !== ".." ? resolve(pub, name, "index.html") : "";
        if (!file || !existsSync(file)) return next();
        const html = readFileSync(file, "utf8");
        if (!hasChromeMount(html)) return next();
        const head =
          `<script type="module" src="${base}@vite/client"></script>\n` +
          `<script type="module">${react.preambleCode.replace("__BASE__", base)}</script>`;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.end(afterCharset(html, head) + `\n<script type="module" src="${base}${CHROME_ENTRY}"></script>\n`);
      });
    },
    writeBundle(options, bundle) {
      const chunks = bundle as unknown as Record<string, BuiltChunk | { type: "asset" }>;
      const entry = Object.values(chunks).find(
        (c): c is BuiltChunk => c.type === "chunk" && c.isEntry && c.name === "static-chrome"
      );
      if (!entry || !options.dir) return;

      // The entry's stylesheets and those of every chunk it imports statically.
      const css = new Set<string>();
      const preload = new Set<string>();
      const walk = (fileName: string) => {
        const c = chunks[fileName];
        if (!c || c.type !== "chunk" || preload.has(fileName)) return;
        preload.add(fileName);
        c.viteMetadata?.importedCss.forEach((f) => css.add(f));
        c.imports.forEach(walk);
      };
      walk(entry.fileName);
      preload.delete(entry.fileName);

      const head = [
        ...[...css].map((f) => `<link rel="stylesheet" href="${base}${f}">`),
        ...[...preload].map((f) => `<link rel="modulepreload" href="${base}${f}">`),
      ].join("\n");
      const script = `\n<script type="module" src="${base}${entry.fileName}"></script>\n`;

      for (const name of readdirSync(pub)) {
        const file = resolve(options.dir, name, "index.html");
        if (!existsSync(resolve(pub, name, "index.html")) || !existsSync(file)) continue;
        const html = readFileSync(file, "utf8");
        if (hasChromeMount(html)) writeFileSync(file, afterCharset(html, head) + script);
      }
    },
  };
}

/* Gallery arranging, dev only: moving or deleting a piece on localhost/gallery/
   saves straight into src/pages/gallery/layout.json, which the built page
   imports. The file is left out of the watcher so a save doesn't reload the
   page mid-arrangement; the page reads it fresh from here instead. Unwatched,
   the server would also go on importing its first copy: the cave-in on other
   pages then aimed its hole at where the bagel used to be. So that copy is
   dropped whenever the file has changed since it was read. */
const GALLERY_LAYOUT = resolve(__dirname, "src/pages/gallery/layout.json");

function galleryLayout(): Plugin {
  return {
    name: "gallery-layout",
    apply: "serve",
    config: () => ({ server: { watch: { ignored: [GALLERY_LAYOUT] } } }),
    configureServer(server) {
      let read = 0;
      server.middlewares.use("/src/pages/gallery/layout.json", (_req, _res, next) => {
        const changed = statSync(GALLERY_LAYOUT).mtimeMs;
        if (changed !== read) {
          read = changed;
          server.moduleGraph.getModulesByFile(GALLERY_LAYOUT)?.forEach((m) => server.moduleGraph.invalidateModule(m));
        }
        next();
      });
      server.middlewares.use("/__gallery/layout", (req, res) => {
        if (req.method === "POST") {
          let body = "";
          req.on("data", (c) => (body += c));
          req.on("end", () => {
            try {
              const l = JSON.parse(body);
              if (typeof l !== "object" || !l || typeof l.items !== "object" || !Array.isArray(l.deleted)) throw new Error("bad layout");
              writeFileSync(GALLERY_LAYOUT, JSON.stringify(l, null, 2) + "\n");
              res.statusCode = 204;
              res.end();
            } catch {
              res.statusCode = 400;
              res.end();
            }
          });
          return;
        }
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.end(readFileSync(GALLERY_LAYOUT, "utf8"));
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), publicDirIndexes(), siteChrome(), galleryLayout()],
});
