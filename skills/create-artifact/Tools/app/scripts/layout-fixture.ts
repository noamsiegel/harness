// Fabricated geometry fixture shared by Playwright tests and the agent-browser shots mutations.
export const layoutFixture = `<!doctype html><html lang="en"><head><title>Fake layout gate fixture</title><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; font: 14px/20px Arial, sans-serif; color: #111; background: #fff; }
  main { height: 100vh; display: flex; flex-direction: column; }
  form { display: flex; flex: 1; min-height: 0; flex-direction: column; }
  h1 { margin: 0; padding: 16px; font-size: 18px; line-height: 24px; }
  [data-review-fields] { flex: 1; min-height: 0; position: relative; overflow: auto; padding: 16px; }
  #word { width: 32ch; margin: 0; overflow-wrap: anywhere; }
  #escaped { position: absolute; top: 1200px; left: 16px; height: 100px; }
  [data-review-footer] { flex: none; padding: 16px; background: #fff; }
  button { min-height: 32px; padding: 4px 12px; font: inherit; }
  table { table-layout: fixed; width: 72px; border-collapse: collapse; }
  td { padding: 0; overflow-wrap: anywhere; }
</style></head><body><main>
  <h1>Fake review</h1>
  <form>
  <section data-review-fields aria-label="Review fields" tabindex="0">
    <p id="word">Readable recommendations</p>
    <div id="escaped">Fake lower scroller content</div>
  </section>
  <footer data-review-footer><button type="button">Save and next</button></footer>
  </form>
</main></body></html>`;
