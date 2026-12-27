import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const pkg = JSON.parse(read("package.json"));
const vercel = JSON.parse(read("vercel.json"));
const [path, ...lines] = read("public/_headers").trim().split(/\r?\n/);
const headers = Object.fromEntries(lines.map((line) => line.trim().split(": ")));

test("Local development and preview use the Vite loopback default", () => {
  assert.equal(pkg.scripts.dev, "vite");
  assert.equal(pkg.scripts.preview, "vite preview");
  assert.doesNotMatch(read("vite.config.ts"), /\bhost\s*:/);
});

test("Build environment and lockfile are consistent", () => {
  const lock = JSON.parse(read("package-lock.json")).packages;
  assert.equal(read(".nvmrc").trim(), "24");
  assert.equal(pkg.engines.node, "24.x");
  assert.equal(lock[""].engines.node, pkg.engines.node);
  assert.equal(lock["node_modules/recharts"], undefined);
  assert.equal(lock["node_modules/react-router"].version, lock["node_modules/react-router-dom"].version);
});

test("Static hosts agree on the all-route header policy and SPA rewrites", () => {
  assert.equal(path, "/*");
  assert.equal(vercel.headers[0].source, "/(.*)");
  const vercelHeaders = Object.fromEntries(vercel.headers[0].headers.map(({key, value}) => [key, value]));
  assert.deepEqual(headers, vercelHeaders);
  assert.match(read("public/_redirects").trim(), /^\/\*\s+\/index\.html\s+200$/);
  assert.deepEqual(vercel.rewrites, [{source: "/(.*)", destination: "/index.html"}]);
  assert.equal(headers["X-Frame-Options"], "DENY");
  assert.equal(headers["X-Content-Type-Options"], "nosniff");
  assert.equal(headers["Referrer-Policy"], "no-referrer");
  assert.equal(headers["Cache-Control"], "private, no-store");
  assert.equal(headers["Cross-Origin-Opener-Policy"], "same-origin");
  assert.equal(headers["Cross-Origin-Resource-Policy"], "same-origin");
  for (const feature of ["microphone", "camera", "geolocation"]) {
    assert.ok(headers["Permissions-Policy"].includes(feature + "=()"));
  }
});

test("CSP limits scripts, framing and connections while retaining fonts and Realtime", () => {
  const policy = Object.fromEntries(headers["Content-Security-Policy"].split(";").map((part) => {
    const [key, ...values] = part.trim().split(/\s+/);
    return [key, values];
  }));
  for (const rule of ["default-src", "frame-ancestors", "object-src", "base-uri"]) {
    assert.deepEqual(policy[rule], ["'none'"]);
  }
  assert.deepEqual(policy["script-src"], ["'self'"]);
  assert.deepEqual(policy["style-src-attr"], ["'none'"]);
  assert.deepEqual(policy["form-action"], ["'self'"]);
  assert.deepEqual(policy["img-src"], ["'self'"]);
  assert.deepEqual(policy["style-src"], ["'self'", "https://fonts.googleapis.com"]);
  assert.deepEqual(policy["font-src"], ["'self'", "https://fonts.gstatic.com"]);
  const sources = policy["connect-src"];
  assert.ok(sources.some((s) => s.startsWith("https://")));
  assert.ok(sources.some((s) => s.startsWith("wss://")));
  for (const source of sources) {
    assert.match(source, /^(?:'self'|(?:https|wss):\/\/(?:\*|[a-z0-9-]+)\.supabase\.co)$/);
  }
});
