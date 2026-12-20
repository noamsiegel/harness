import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { DOCUMENT_CSP, DOCUMENT_SANDBOX } from "../sdk/protocol.ts";

// Serve the production policies, not a permissive test-only approximation. All
// attempted payloads are fabricated and both origins are disposable loopback servers.
const hostCsp = readFileSync(join(import.meta.dirname, "../public/_headers"), "utf8")
  .split("\n").find((line) => line.trim().startsWith("Content-Security-Policy:"))!
  .trim().slice("Content-Security-Policy:".length).trim();
const listen = async (server: Server) => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Loopback server did not bind");
  return `http://127.0.0.1:${address.port}`;
};
const close = (server: Server) => new Promise<void>((resolve, reject) => {
  server.closeAllConnections(); server.close((error) => error ? reject(error) : resolve());
});
const channels = ["popup", "blank-link", "blank-form", "self-form", "location", "self-link", "top-link", "top-location", "parent-location"];

function entry(channel: string, sink: string) {
  const destination = `${sink}/egress?channel=${channel}&payload=synthetic-answer`;
  const log = `console.log('attempt:${channel}');`;
  let control: string;
  if (channel.endsWith("link")) {
    const target = channel === "blank-link" ? "_blank" : channel === "top-link" ? "_top" : "_self";
    control = `<a id="attempt" href="${destination}" target="${target}" onclick="${log}">Attempt link</a>`;
  } else if (channel.endsWith("form")) {
    control = `<form action="${sink}/egress" target="${channel === "blank-form" ? "_blank" : "_self"}"><input name="channel" value="${channel}" type="hidden"><input name="payload" value="synthetic-answer" type="hidden"><button id="attempt" onclick="${log}">Attempt form</button></form>`;
  } else {
    const url = JSON.stringify(destination);
    const action = channel === "popup" ? `window.open(${url}, '_blank')` :
      channel === "top-location" ? `top.location.href=${url}` :
      channel === "parent-location" ? `parent.location.href=${url}` : `location.href=${url}`;
    control = `<button id="attempt" onclick="${(log + action).replaceAll('"', "&quot;")}">Attempt navigation</button>`;
  }
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Fabricated egress probe</title><body>${control}</body></html>`;
}

test("opaque documents cannot send answers off-origin through popups, links, forms or navigation", async ({ page, context }) => {
  const received: string[] = [], browserRequests: string[] = [], attempts: string[] = [];
  const sinkServer = createServer((request, response) => {
    received.push(request.url!); response.writeHead(200, { "Content-Type": "text/html" }); response.end("<!doctype html><title>Loopback sink</title>");
  });
  const sink = await listen(sinkServer);
  const hostServer = createServer((request, response) => {
    const url = new URL(request.url!, "http://localhost");
    if (url.pathname === "/entry") {
      response.writeHead(200, { "Content-Type": "text/html", "Content-Security-Policy": DOCUMENT_CSP });
      response.end(entry(url.searchParams.get("channel")!, sink));
    } else {
      response.writeHead(200, { "Content-Type": "text/html", "Content-Security-Policy": hostCsp });
      response.end(`<!doctype html><html lang="en"><title>Document host</title><body><iframe title="Fabricated document" sandbox="${DOCUMENT_SANDBOX}" src="/entry?channel=${url.searchParams.get("channel")}"></iframe></body></html>`);
    }
  });
  const host = await listen(hostServer);
  context.on("request", (request) => { if (request.url().startsWith(sink)) browserRequests.push(request.url()); });
  page.on("console", (message) => { if (message.text().startsWith("attempt:")) attempts.push(message.text().slice(8)); });
  try {
    // Prove the browser and receiver actually observe an allowed cross-origin request.
    await page.goto(`${sink}/control`);
    expect(received).toContain("/control"); expect(browserRequests).toContain(`${sink}/control`);
    received.length = 0; browserRequests.length = 0;
    for (const channel of channels) {
      await page.goto(`${host}/?channel=${channel}`);
      await page.frameLocator("iframe").locator("#attempt").click();
      await expect.poll(() => attempts.includes(channel), { timeout: 1000 }).toBe(true);
      // Loopback navigation is immediate; allow the browser's queued navigation task to run.
      await page.waitForTimeout(100);
    }
    expect(attempts).toEqual(channels);
    expect(browserRequests, "No fabricated answer may leave the document origin").toEqual([]);
    expect(received, "The second origin must receive no document-triggered request").toEqual([]);
    expect(context.pages()).toHaveLength(1);
  } finally {
    await Promise.all([close(hostServer), close(sinkServer)]);
  }
});
