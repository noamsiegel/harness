#!/usr/bin/env python3
"""Screenshot and check a local presentation, including backups, with no network.

The static pass runs every viewport with reduced motion, so each screenshot is a slide's final frame.
The motion pass replays every slide at the first viewport with motion on, waits for one-time builds,
then checks runtime errors, geometry and text that motion left hidden."""
import argparse
import json
import re
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

DEFAULT_VIEWPORTS = ["1600x900", "1440x900", "1024x768", "1920x1200"]


def viewport(value):
    if not re.fullmatch(r"[1-9]\d*x[1-9]\d*", value):
        raise argparse.ArgumentTypeError("viewport must be WIDTHxHEIGHT, both positive")
    width, height = map(int, value.split("x"))
    return {"width": width, "height": height}


# Text ranges catch glyphs escaping an element whose own box still fits the slide.
GEOMETRY = r"""() => {
  const slide = document.querySelector('.slide.active');
  const stage = document.querySelector('#stage');
  const failures = [];
  const bounds = r => ({left:r.left, top:r.top, right:r.right, bottom:r.bottom});
  const outside = (r, b) => r.left < b.left - 1 || r.top < b.top - 1 || r.right > b.right + 1 || r.bottom > b.bottom + 1;
  const visible = e => !e.closest('aside, defs') && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
  const sr = stage.getBoundingClientRect();
  const targetScale = Math.min(innerWidth / 1600, innerHeight / 900);
  if (outside(sr, {left:0, top:0, right:innerWidth, bottom:innerHeight}) ||
      Math.abs(sr.width - 1600 * targetScale) > 1 || Math.abs(sr.height - 900 * targetScale) > 1 ||
      Math.abs(sr.left + sr.width / 2 - innerWidth / 2) > 1 || Math.abs(sr.top + sr.height / 2 - innerHeight / 2) > 1) {
    failures.push({kind:'stage-clipping', rect:bounds(sr)});
  }
  const br = slide.getBoundingClientRect();
  for (const e of slide.querySelectorAll('*')) {
    if (!visible(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.width && r.height && outside(r, br)) failures.push({kind:'slide-overflow', element:e.tagName, text:e.textContent.trim().slice(0,80), rect:bounds(r)});
  }
  const walker = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const n = walker.currentNode;
    if (!n.textContent.trim() || !visible(n.parentElement) || n.parentElement.closest('svg')) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) if (outside(r, br)) failures.push({kind:'slide-overflow', text:n.textContent.trim().slice(0,80), rect:bounds(r)});
  }
  for (const t of slide.querySelectorAll('svg text')) {
    if (!visible(t)) continue;
    const r = t.getBoundingClientRect();
    const svg = t.ownerSVGElement;
    if (outside(r, svg.getBoundingClientRect())) failures.push({kind:'svg-text-overflow', text:t.textContent, container:'svg'});
    // A label's nearest ancestor group with a direct rect is its node box.
    let group = t.parentElement;
    while (group && group !== svg) {
      const box = group.querySelector(':scope > rect');
      if (box) {
        if (outside(r, box.getBoundingClientRect())) failures.push({kind:'svg-text-overflow', text:t.textContent, container:'node'});
        break;
      }
      group = group.parentElement;
    }
  }
  return failures;
}"""

# Text visible in the reduced-motion frame but transparent once builds should have finished.
HIDDEN = r"""() => {
  const slide = document.querySelector('.slide.active');
  const opacity = e => { let o = 1; for (let n = e; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; };
  const hidden = new Set();
  const walker = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const n = walker.currentNode, e = n.parentElement;
    if (n.textContent.trim() && !e.closest('aside, defs') && opacity(e) < 0.05) hidden.add(n.textContent.trim().slice(0, 80));
  }
  return [...hidden];
}"""


def settle(page):
    page.evaluate("""async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      for (const animation of document.getAnimations()) {
        if (Number.isFinite(animation.effect.getComputedTiming().endTime)) animation.finish();
      }
    }""")


def run_pass(browser, args, size, motion, static_hidden):
    label = f"{size['width']}x{size['height']}"
    name = f"{label} motion" if motion else label
    prefix = f"{label}-motion" if motion else label
    errors, failures, count = [], [], 0
    context = browser.new_context(viewport=size, reduced_motion="no-preference" if motion else "reduce")
    page = context.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)

    def block_network(route, _request):
        errors.append("Offline deck attempted a network request: " + route.request.url.split("?", 1)[0])
        route.abort()

    context.route(re.compile(r"^https?://"), block_network)
    try:
        page.goto(args.deck.resolve().as_uri() + "#1", wait_until="load")
        settle(page)
        structure = page.evaluate("""() => {
          const slides = [...document.querySelectorAll('.slide')];
          return slides.length > 0 && !!document.querySelector('#stage') &&
            slides.every(s => s.querySelector('aside') && (s.hasAttribute('data-backup') || Number(s.dataset.budget) > 0 ||
              (s.classList.contains('title') && s.dataset.budget === '0')));
        }""")
        if not structure:
            raise ValueError("Expected #stage, .slide elements, presenter asides and positive main-slide budgets (a .title slide may use 0)")
        count = page.locator(".slide").count()
        for index in range(count):
            # Reloading also tests #N initial deep links; no private show() API required.
            page.goto(args.deck.resolve().as_uri() + f"#{index + 1}")
            page.reload(wait_until="load")
            settle(page)
            if motion:
                page.wait_for_timeout(args.motion_wait * 1000)
            active = page.locator(".slide.active")
            if active.count() != 1 or not active.evaluate("(s, index) => [...document.querySelectorAll('.slide')].indexOf(s) === index", index):
                raise ValueError(f"Hash navigation did not activate slide {index + 1}")
            failures.extend({"slide": index + 1, **issue} for issue in page.evaluate(GEOMETRY))
            hidden = page.evaluate(HIDDEN)
            if motion:
                failures.extend({"slide": index + 1, "kind": "motion-hidden", "text": text}
                                for text in hidden if text not in static_hidden.get(index, ()))
            else:
                static_hidden[index] = set(hidden)
            page.screenshot(path=str(args.output / f"{prefix}-slide-{index + 1:02d}.png"))
        if not motion:
            page.keyboard.press("n")
            if not page.locator("#notes").is_visible():
                raise ValueError("N did not open presenter notes")
            page.screenshot(path=str(args.output / f"{label}-notes.png"))
    except (PlaywrightError, ValueError) as error:
        errors.append(str(error))
    finally:
        context.close()
    result = {"viewport": name, "slides": count, "errors": errors, "failures": failures}
    print(f"{'FAIL' if errors or failures else 'PASS'} {name}: slides={count} page-errors={len(errors)} geometry-failures={len(failures)}")
    for failure in failures:
        print(json.dumps(failure, ensure_ascii=True))
    for error in errors:
        print("page-error: " + error)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("deck", type=Path, help="built single-file HTML deck")
    parser.add_argument("--output", type=Path, required=True, help="directory for PNGs and report.json")
    parser.add_argument("--viewports", nargs="+", type=viewport, default=[viewport(v) for v in DEFAULT_VIEWPORTS], help="WIDTHxHEIGHT list; default: all four desktop sizes")
    parser.add_argument("--motion-wait", type=float, default=5.0, help="seconds each slide's one-time builds get before the motion pass checks it; 0 skips the motion pass (default 5)")
    args = parser.parse_args()
    if not args.deck.is_file():
        parser.error("deck file does not exist")
    if args.motion_wait < 0:
        parser.error("--motion-wait must be 0 or more")
    args.output.mkdir(parents=True, exist_ok=True)
    static_hidden = {}
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            report = [run_pass(browser, args, size, False, static_hidden) for size in args.viewports]
            if args.motion_wait:
                # static_hidden holds the last viewport's frames; hidden text does not depend on viewport size.
                report.append(run_pass(browser, args, args.viewports[0], True, static_hidden))
        finally:
            browser.close()
    (args.output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    return 1 if any(result["errors"] or result["failures"] for result in report) else 0


if __name__ == "__main__":
    raise SystemExit(main())
