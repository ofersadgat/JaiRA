/**
 * Metro's production bundle as Hermes bytecode (`metro.config.js` puts this in front of Metro): what a
 * window started by `npm run dev:native -- --prod-js` runs: a production build's JavaScript, without the build.
 *
 * Hermes runs a bundle it is handed as source without optimizing it, keeps the source, and compiles each
 * function the first time it is called. The same bundle compiled ahead by `hermesc -O`, as a release's
 * is, ran the app's own code about half again as fast and held some 500 MB less (2026-12-01: a
 * conversation opened in 1.1 s where the source took 1.6 s; 880 MB where it held 1,370). So a request
 * for a production bundle (`dev=false`) is answered with its bytecode: the source is asked of Metro
 * itself, compiled, and kept by its hash — a reload with nothing changed compiles nothing. The compiler
 * takes about half a minute over the whole app.
 *
 * `JAIRA_BYTECODE=0` serves the source as Metro made it. The compiler is the one of the Hermes the app
 * is built with (react-native-windows' `PropertySheets/JSEngine.props`), from the NuGet cache; where it
 * is not found the source is served, with a line saying so.
 */
const { execFile } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

/** `hermesc.exe` of the Hermes this app runs, or `undefined`. */
function compilerOf(rnwPath) {
  try {
    const props = fs.readFileSync(path.join(rnwPath, "PropertySheets", "JSEngine.props"), "utf8");
    const version = /<HermesVersion[^>]*>([^<]+)<\/HermesVersion>/.exec(props)?.[1];
    if (version === undefined) return undefined;
    const packages = process.env.NUGET_PACKAGES ?? path.join(os.homedir(), ".nuget", "packages");
    const arch = process.arch === "arm64" ? "arm64" : "x64";
    for (const dir of [arch, "x64", "x86"]) {
      const exe = path.join(packages, "microsoft.javascript.hermes", version, "tools", "native", "release", dir, "hermesc.exe");
      if (fs.existsSync(exe)) return exe;
    }
  } catch {
    // No compiler: the source is served.
  }
  return undefined;
}

/** In front of Metro's own middleware: a production bundle is answered as bytecode. */
function bytecodeMiddleware(metro, rnwPath) {
  if (process.env.JAIRA_BYTECODE === "0") return metro;
  const compiler = compilerOf(rnwPath);
  if (compiler === undefined) {
    console.warn("dev:native: no hermesc for this Hermes in the NuGet cache; production bundles are served as source");
    return metro;
  }
  const cache = path.join(os.tmpdir(), "jaira-hermes-bytecode");
  fs.mkdirSync(cache, { recursive: true });
  /** A compile under way, by the hash of what it compiles: asked twice, done once. */
  const compiling = new Map();
  const compiled = (source) => {
    const key = createHash("sha256").update(compiler).update(source).digest("hex").slice(0, 32);
    const out = path.join(cache, `${key}.hbc`);
    if (fs.existsSync(out)) return Promise.resolve(fs.readFileSync(out));
    let job = compiling.get(key);
    if (job === undefined) {
      const input = path.join(cache, `${key}.js`);
      const started = Date.now();
      console.log("dev:native: compiling the bundle to Hermes bytecode…");
      job = new Promise((resolve, reject) => {
        fs.writeFileSync(input, source);
        // Written beside, then named: a window never reads half of one.
        execFile(compiler, ["-O", "-emit-binary", "-out", `${out}.part`, input], { maxBuffer: 64 * 1024 * 1024 }, (error, _stdout, stderr) => {
          fs.rmSync(input, { force: true });
          if (error) return reject(new Error(`hermesc: ${String(stderr || error.message).slice(-2000)}`));
          fs.renameSync(`${out}.part`, out);
          console.log(`dev:native: compiled in ${Math.round((Date.now() - started) / 1000)} s`);
          resolve(fs.readFileSync(out));
        });
      }).finally(() => compiling.delete(key));
      compiling.set(key, job);
    }
    return job;
  };
  return (req, res, next) => {
    const url = req.url ?? "";
    if (req.method !== "GET" || !/\.bundle\?/.test(url) || !/[?&]dev=false\b/.test(url) || /[?&]jairaSource=1\b/.test(url)) return metro(req, res, next);
    const port = req.socket.localPort;
    fetch(`http://localhost:${port}${url}&jairaSource=1`)
      .then(async (answer) => {
        const source = Buffer.from(await answer.arrayBuffer());
        // Metro's own word that it could not build (a syntax error): handed on as it is.
        if (!answer.ok) {
          res.statusCode = answer.status;
          res.setHeader("Content-Type", answer.headers.get("content-type") ?? "application/json");
          return void res.end(source);
        }
        const body = await compiled(source);
        res.setHeader("Content-Type", "application/javascript");
        res.setHeader("Content-Length", body.length);
        res.end(body);
      })
      .catch((error) => {
        console.error(`dev:native: ${error instanceof Error ? error.message : String(error)}`);
        res.statusCode = 500;
        res.end(String(error));
      });
  };
}

module.exports = { bytecodeMiddleware };
