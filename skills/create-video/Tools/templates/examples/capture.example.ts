// Copy to <project>/capture.ts. Set video.json privacy to {"mode":"synthetic"}.
// This local page contains invented data only. No external requests or writes.
import { capture } from "./kit/capture.ts";

const server = Bun.serve({
  hostname: "127.0.0.1", port: 0,
  fetch: () => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Invented review</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f5f8;color:#192333;font:24px system-ui;padding:52px 90px}
main{max-width:1050px;margin:auto;background:white;border:1px solid #dce2eb;border-radius:20px;padding:36px 48px}
h1{font-size:38px;margin:0 0 12px}p{color:#536176;margin:0 0 26px}label{display:block;margin:22px 0 8px}
button,input,select{font:24px system-ui;border-radius:9px;padding:12px 18px}button{background:#1358c8;border:0;color:white}
input,select{width:100%;border:1px solid #bcc7d6;background:white}output{display:block;margin:20px 0 0;color:#246c40}
</style><main><h1>Review the invented answer</h1><p>Demo item: a fictional courtyard repair.</p>
<button id="use" type="button">Use Codex</button><output id="result" aria-live="polite">Ready to review</output>
<label for="reason">Rationale</label><input id="reason" autocomplete="off">
<label for="kind">Answer kind</label><select id="kind"><option value="unreviewed">Unreviewed</option><option value="covered_by_charge">Covered by charge</option></select>
</main><script>document.querySelector('#use').onclick=()=>{document.querySelector('#result').textContent='Codex answer selected'};</script></html>`, { headers: { "content-type": "text/html; charset=utf-8" } }),
});
try {
  await capture({
    origin: server.url.origin,
    viewport: { width: 1920, height: 784 }, zoom: 1.25,
    states: [{
      id: "demo", path: "/",
      prepare: async h => { await h.page.getByRole("heading", { name: "Review the invented answer" }).waitFor(); },
      act: async h => {
        await h.pause(600);
        await h.click(h.page.getByRole("button", { name: "Use Codex" }), { mark: "use-codex", says: "Codex" });
        await h.type(h.page.getByRole("textbox", { name: "Rationale" }), "Invented repair", { mark: "rationale", says: "Rationale" });
        await h.select(h.page.getByRole("combobox", { name: "Answer kind" }), "covered_by_charge", { mark: "kind", says: "Answer kind" });
      },
    }],
  });
} finally { await server.stop(true); }
