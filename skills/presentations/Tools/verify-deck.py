#!/usr/bin/env python3
"""Screenshot and check a local presentation, including backups, with no network.

The static pass runs every viewport with reduced motion, so each screenshot is a slide's final frame.
The motion pass replays every slide at the first viewport with motion on, waits for one-time builds,
then checks runtime errors, geometry and text that motion left hidden."""
import argparse
import json
import hashlib
import html
import os
import uuid
from datetime import datetime, timezone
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
  const target = e => {
    const parts = [];
    for (let n = e; n && n !== slide; n = n.parentElement) {
      if (n.id) return '#' + n.id + (parts.length ? '>' + parts.join('>') : '');
      const siblings = n.parentElement ? [...n.parentElement.children].filter(s => s.tagName === n.tagName) : [n];
      parts.unshift(n.tagName.toLowerCase() + ':nth-of-type(' + (siblings.indexOf(n) + 1) + ')');
    }
    return parts.join('>') || ':slide';
  };
  const outside = (r, b) => r.left < b.left - 1 || r.top < b.top - 1 || r.right > b.right + 1 || r.bottom > b.bottom + 1;
  const visible = e => !e.closest('aside, defs') && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
  const sr = stage.getBoundingClientRect();
  const targetScale = Math.min(innerWidth / 1600, innerHeight / 900);
  if (outside(sr, {left:0, top:0, right:innerWidth, bottom:innerHeight}) ||
      Math.abs(sr.width - 1600 * targetScale) > 1 || Math.abs(sr.height - 900 * targetScale) > 1 ||
      Math.abs(sr.left + sr.width / 2 - innerWidth / 2) > 1 || Math.abs(sr.top + sr.height / 2 - innerHeight / 2) > 1) {
    failures.push({kind:'stage-clipping', target:'#stage', rect:bounds(sr)});
  }
  const br = slide.getBoundingClientRect();
  for (const e of slide.querySelectorAll('*')) {
    if (!visible(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.width && r.height && outside(r, br)) failures.push({kind:'slide-overflow', target:target(e), element:e.tagName, text:e.textContent.trim().slice(0,80), rect:bounds(r)});
  }
  const walker = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const n = walker.currentNode;
    if (!n.textContent.trim() || !visible(n.parentElement) || n.parentElement.closest('svg')) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) if (outside(r, br)) failures.push({kind:'slide-overflow', target:target(n.parentElement), text:n.textContent.trim().slice(0,80), rect:bounds(r)});
  }
  for (const t of slide.querySelectorAll('svg text')) {
    if (!visible(t)) continue;
    const r = t.getBoundingClientRect();
    const svg = t.ownerSVGElement;
    if (outside(r, svg.getBoundingClientRect())) failures.push({kind:'svg-text-overflow', target:target(t), text:t.textContent, container:'svg'});
    // A label's nearest ancestor group with a direct rect is its node box.
    let group = t.parentElement;
    while (group && group !== svg) {
      const box = group.querySelector(':scope > rect');
      if (box) {
        if (outside(r, box.getBoundingClientRect())) failures.push({kind:'svg-text-overflow', target:target(t), text:t.textContent, container:'node'});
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
    errors, failures, count, complete = [], [], 0, False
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
        complete = True
    except (PlaywrightError, ValueError) as error:
        errors.append(str(error))
    finally:
        context.close()
    result = {"viewport": name, "slides": count, "complete": complete, "errors": errors, "failures": failures}
    print(f"{'FAIL' if errors or failures else 'PASS'} {name}: slides={count} page-errors={len(errors)} geometry-failures={len(failures)}")
    for failure in failures:
        print(json.dumps(failure, ensure_ascii=True))
    for error in errors:
        print("page-error: " + error)
    return result


def finding_id(viewport_name, issue):
    """Geometry is evidence, not identity: moving the same broken target must recur."""
    identity = [viewport_name, issue["slide"], issue["kind"],
                issue.get("target", issue.get("text", "")), issue.get("container", "")]
    return hashlib.sha256(json.dumps(identity).encode()).hexdigest()[:16]


def update_findings(previous, report, check_id, deck_sha, checked_at, queued=()):
    """Advisory only. A partial/error/different-viewport pass never resolves an old finding."""
    findings = {entry["id"]: dict(entry) for entry in previous.get("findings", [])}
    for key in queued:
        if key not in findings or findings[key]["state"] == "resolved":
            raise ValueError("Cannot queue unknown or resolved finding: " + key)
        findings[key]["state"] = "queued"
    for result in report:
        current = {}
        for issue in result["failures"]:
            key = finding_id(result["viewport"], issue)
            old = findings.get(key)
            state = "recurring" if old and old["state"] in ("queued", "resolved", "recurring") else "open"
            current[key] = {"id": key, "viewport": result["viewport"], "issue": issue, "state": state,
                            "firstSeen": old["firstSeen"] if old else checked_at, "lastSeen": checked_at,
                            "lastSeenCheck": check_id, "export": deck_sha}
        # Full means every slide (including backups) checked and the pass finished without errors.
        if result.get("complete") is True and not result["errors"]:
            for key, old in findings.items():
                if old["viewport"] == result["viewport"] and key not in current and old["lastSeenCheck"] != check_id:
                    old["state"] = "resolved"
                    old["resolvedAt"] = checked_at
                    old["resolvedCheck"] = check_id
        findings.update(current)
    return {"schema": "layout-findings/1", "check": check_id, "export": deck_sha,
            "checkedAt": checked_at, "findings": list(findings.values())}


def declared_changes(registry, deck_sha, count):
    if registry is None:
        return None
    if (not isinstance(registry, dict) or registry.get("export") != deck_sha or
            not isinstance(registry.get("previousExport"), str) or
            not re.fullmatch(r"[a-f0-9]{64}", registry["previousExport"]) or
            registry["previousExport"] == deck_sha or not isinstance(registry.get("changes"), list)):
        raise ValueError("review-changes.json requires this export, a different previousExport SHA-256 and changes[]")
    seen = set()
    for entry in registry["changes"]:
        if (not isinstance(entry, dict) or type(entry.get("slide")) is not int or not 1 <= entry["slide"] <= count or
                not isinstance(entry.get("summary"), str) or not entry["summary"].strip() or len(entry["summary"]) > 2000):
            raise ValueError("Each declared change requires an existing 1-based slide and nonempty summary")
        if entry["slide"] in seen:
            raise ValueError("Duplicate changed slide")
        seen.add(entry["slide"])
    return registry


def write_round_review(output, deck, registry):
    """Offline stepper outside the authored deck; no networking or approval controls."""
    changes = registry["changes"] if registry else []
    rows = [{"slide": entry["slide"], "summary": entry["summary"]} for entry in changes]
    payload = json.dumps(rows).replace("<", "\\u003c")
    source = ("Explicit review-changes.json registry since export " + registry["previousExport"][:12] +
              ". Author-declared, not a computed or rendered diff.") if registry else "No author registry supplied. Changes are unknown, not unchanged."
    output.write_text(f'''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Round review</title><style>body{{font:16px/1.5 system-ui;margin:1rem}}button{{font:inherit;padding:.5rem}}iframe{{width:100%;height:75vh;border:1px solid #888}}</style>
<h1>Author-declared slide changes</h1><p>{html.escape(source)}</p>
<button type="button" id="previous">Previous change</button> <button type="button" id="next">Next change</button>
<p id="current" role="status"></p><iframe title="Changed slide" id="deck" src="{html.escape(deck.resolve().as_uri())}#1"></iframe>
<script>const changes={payload};let index=-1;
function step(d){{if(!changes.length)return;index=(index+d+changes.length)%changes.length;const c=changes[index];
document.getElementById("current").textContent=(index+1)+"/"+changes.length+" · slide "+c.slide+": "+c.summary;
document.getElementById("deck").src={json.dumps(deck.resolve().as_uri()).replace("<", "\\u003c")}+"#"+c.slide;}}
document.getElementById("previous").disabled=document.getElementById("next").disabled=!changes.length;
document.getElementById("previous").onclick=()=>step(-1);document.getElementById("next").onclick=()=>step(1);step(1);
</script></html>''')


def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        temporary.write_text(json.dumps(value, indent=2) + "\n")
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)

def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("deck", type=Path, help="built single-file HTML deck")
    parser.add_argument("--output", type=Path, required=True, help="directory for PNGs and report.json")
    parser.add_argument("--viewports", nargs="+", type=viewport, default=[viewport(v) for v in DEFAULT_VIEWPORTS], help="WIDTHxHEIGHT list; default: all four desktop sizes")
    parser.add_argument("--motion-wait", type=float, default=5.0, help="seconds each slide's one-time builds get before the motion pass checks it; 0 skips the motion pass (default 5)")
    parser.add_argument("--changes", type=Path, help="explicit author registry; defaults to review-changes.json beside the deck")
    parser.add_argument("--queue", action="append", default=[], metavar="FINDING_ID", help="mark an existing layout finding queued before rechecking (repeatable; advisory only)")
    args = parser.parse_args()
    if not args.deck.is_file():
        parser.error("deck file does not exist")
    if args.motion_wait < 0:
        parser.error("--motion-wait must be 0 or more")
    deck_sha = hashlib.sha256(args.deck.read_bytes()).hexdigest()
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
    if hashlib.sha256(args.deck.read_bytes()).hexdigest() != deck_sha:
        print("FAIL: deck changed during verification; rerun against stable bytes")
        for result in report:
            result["errors"].append("Deck changed during verification; rerun against stable bytes")
            result["complete"] = False
    (args.output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    registry_path = args.changes or args.deck.parent / "review-changes.json"
    state_path = args.deck.parent / ".review" / ("layout-" + args.deck.name + ".json")
    try:
        registry = declared_changes(json.loads(registry_path.read_text()) if registry_path.exists() else None,
                                    deck_sha, report[0]["slides"])
        if args.changes and not registry_path.exists():
            raise ValueError("Author registry does not exist")
        previous = json.loads(state_path.read_text()) if state_path.exists() else {}
        state = update_findings(previous, report, str(uuid.uuid4()), deck_sha,
                                datetime.now(timezone.utc).isoformat(), args.queue)
        atomic_json(state_path, state)
        write_round_review(args.output / "review.html", args.deck, registry)
        atomic_json(args.output / "round-changes.json", registry)
        for entry in state["findings"]:
            print(f"layout {entry['id']} {entry['state']} {entry['viewport']} slide {entry['issue']['slide']} {entry['issue']['kind']}")
        if registry:
            for entry in registry["changes"]:
                print(f"author-declared change: slide {entry['slide']}: {entry['summary']}")
        print("Round stepper: " + str((args.output / "review.html").resolve()))
    except (ValueError, KeyError, TypeError) as error:
        parser.error(str(error))
    return 1 if any(result["errors"] or result["failures"] for result in report) else 0


if __name__ == "__main__":
    raise SystemExit(main())
