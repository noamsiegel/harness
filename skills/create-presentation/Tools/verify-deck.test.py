"""Consumer-visible failure mutations. Run with the verifier's uvx environment."""
import importlib.util
import inspect
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

from playwright.sync_api import sync_playwright

BASE = """<!doctype html><style>
body {margin:0} #stage {position:absolute;left:50%;top:50%;width:1600px;height:900px;
transform:translate(-50%,-50%);transform-origin:center}
.slide {position:absolute;inset:0;padding:100px;box-sizing:border-box}
aside,#notes {display:none} #notes.open {display:block;position:fixed;bottom:0}
</style><div id="stage"><section class="slide active" data-budget="30">
<h1>A valid slide</h1>CONTENT<aside>Notes</aside></section></div><div id="notes">Notes</div>
<script>addEventListener('keydown',e=>{if(e.key==='n')document.querySelector('#notes').classList.toggle('open')});</script>"""


def lifecycle_checks(update):
    issue = {"slide": 1, "kind": "slide-overflow", "target": "#heading", "rect": {"left": -1}}
    bad = {"viewport": "1600x900", "complete": True, "errors": [], "failures": [issue]}
    clean = {**bad, "failures": []}
    first = update({}, [bad], "one", "a", "2026-01-01")
    key = first["findings"][0]["id"]
    assert first["findings"][0]["state"] == "open"
    # Queue persists when the matching viewport has not been checked.
    queued = update(first, [{**clean, "viewport": "1024x768"}], "two", "b", "2026-01-02", [key])
    assert queued["findings"][0]["state"] == "queued", "different viewport resolved finding"
    recurring = update(queued, [bad], "three", "c", "2026-01-03")
    assert recurring["findings"][0]["state"] == "recurring"
    partial = update(recurring, [{**clean, "complete": False}], "four", "d", "2026-01-04")
    assert partial["findings"][0]["state"] == "recurring", "partial pass resolved finding"
    errors = update(recurring, [{**clean, "errors": ["runtime error"]}], "four", "d", "2026-01-04")
    assert errors["findings"][0]["state"] == "recurring", "errored pass resolved finding"
    same = update(recurring, [clean], "three", "c", "2026-01-03")
    assert same["findings"][0]["state"] == "recurring", "same check resolved finding"
    resolved = update(recurring, [clean], "five", "e", "2026-01-05")
    assert resolved["findings"][0]["state"] == "resolved"
    returned = update(resolved, [bad], "six", "f", "2026-01-06")
    assert returned["findings"][0]["state"] == "recurring"
    motion = update(recurring, [{**clean, "viewport": "1600x900 motion"}], "four", "d", "2026-01-04")
    assert motion["findings"][0]["state"] == "recurring", "motion/static pass identity mixed"


def review_contracts(verifier):
    spec = importlib.util.spec_from_file_location("verify_deck", verifier)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    with patch.object(sys, "dont_write_bytecode", True):
        spec.loader.exec_module(module)
    lifecycle_checks(module.update_findings)
    source = inspect.getsource(module.update_findings)
    mutations = [
        ('old["viewport"] == result["viewport"]', "True"),
        ('result.get("complete") is True', "True"),
        ('and not result["errors"]', ""),
        ('and old["lastSeenCheck"] != check_id', ""),
    ]
    for before, after in mutations:
        namespace = dict(module.__dict__)
        exec(source.replace(before, after), namespace)
        try:
            lifecycle_checks(namespace["update_findings"])
        except AssertionError:
            print("PASS lifecycle mutation: " + before)
        else:
            raise AssertionError("Lifecycle mutation survived: " + before)
    registry = {"export": "b" * 64, "previousExport": "a" * 64,
                "changes": [{"slide": 2, "summary": "New diagram"}]}
    assert module.declared_changes(registry, "b" * 64, 2) == registry
    for bad in [{**registry, "export": "stale"}, {**registry, "changes": [{"slide": 3, "summary": "Missing"}]}]:
        try:
            module.declared_changes(bad, "b" * 64, 2)
        except ValueError:
            pass
        else:
            raise AssertionError("Invalid changed-slide declaration accepted")
    with tempfile.TemporaryDirectory(prefix="deck-round-") as directory:
        root = Path(directory)
        deck, review = root / "deck.html", root / "review.html"
        deck.write_text(BASE.replace("CONTENT", ""))
        registry["changes"] = [{"slide": 1, "summary": "First </script> change"}, {"slide": 2, "summary": "Second"}]
        module.write_round_review(review, deck, registry)
        assert review.read_text().count("</script>") == 1, "change summary escaped its script"
        with sync_playwright() as p:
            browser = p.chromium.launch()
            try:
                page = browser.new_page()
                page.goto(review.as_uri())
                assert "1/2" in page.locator("#current").inner_text()
                page.click("#next")
                assert "2/2" in page.locator("#current").inner_text()
                assert page.locator("#deck").get_attribute("src").endswith("#2")
                page.click("#previous")
                assert "1/2" in page.locator("#current").inner_text()
            finally:
                browser.close()
        original = module.run_pass
        def changed_during_check(*args):
            result = original(*args)
            deck.write_text(deck.read_text() + "\n<!-- changed -->")
            return result
        with patch.object(module, "run_pass", changed_during_check), patch.object(sys, "argv", [
                str(verifier), str(deck), "--output", str(root / "verification"), "--viewports", "1600x900", "--motion-wait", "0"]):
            assert module.main() == 1, "deck changes during verification did not fail the gate"
        report = json.loads((root / "verification/report.json").read_text())
        assert not report[0]["complete"] and "Deck changed" in report[0]["errors"][0]
    print("PASS author-declared slide stepper and layout lifecycle")

def main():
    verifier = Path(__file__).with_name("verify-deck.py")
    review_contracts(verifier)
    cases = [
        ("valid", "", None),
        ("unbroken-text", '<p style="white-space:nowrap">' + "OVERFLOW" * 100 + "</p>", "slide-overflow"),
        ("left", '<div style="position:absolute;left:-20px;width:10px;height:10px">x</div>', "slide-overflow"),
        ("top", '<div style="position:absolute;top:-20px;width:10px;height:10px">x</div>', "slide-overflow"),
        ("bottom", '<div style="position:absolute;top:890px;height:80px">x</div>', "slide-overflow"),
        ("svg-node", '<svg width="600" height="200"><g><rect width="60" height="80"/><text x="10" y="40">Label is wider than its node</text></g></svg>', "svg-text-overflow"),
        ("svg-viewport", '<svg width="100" height="100"><text x="90" y="40">Outside</text></svg>', "svg-text-overflow"),
        ("stage", '<style>#stage {left:100%}</style>', "stage-clipping"),
        ("page-error", '<script>throw new Error("deliberate runtime mutation")</script>', "page-error"),
        ("network", '<script>fetch("https://example.invalid/not-offline").catch(()=>{})</script>', "page-error"),
        ("title-zero-budget", "", None),
        ("zero-budget", "", "page-error"),
        # Motion-only defects: the reduced-motion static pass cannot see them.
        ("motion-hidden", '<p class="late">Revealed late</p><script>if (!matchMedia("(prefers-reduced-motion: reduce)").matches) document.querySelector(".late").style.opacity = 0</script>', "motion-hidden"),
        ("motion-error", '<script>if (!matchMedia("(prefers-reduced-motion: reduce)").matches) setTimeout(() => { throw new Error("loop mutation") }, 300)</script>', "page-error"),
        # Text that is transparent in the authored frame too is a design choice, not a motion defect.
        ("static-hidden", '<p style="opacity:0">Hidden by design</p>', None),
    ]
    # Only a .title slide may run on a zero budget; any other untimed main slide breaks the talk clock.
    timed = 'class="slide active" data-budget="30"'
    sections = {
        "title-zero-budget": 'class="slide active title" data-budget="0"',
        "zero-budget": 'class="slide active" data-budget="0"',
    }
    with tempfile.TemporaryDirectory(prefix="create-presentation-mutations-") as directory:
        root = Path(directory)
        for name, content, expected in cases:
            deck = root / f"{name}.html"
            deck.write_text(BASE.replace("CONTENT", content).replace(timed, sections.get(name, timed)))
            output = root / name
            run = subprocess.run(
                [sys.executable, str(verifier), str(deck), "--output", str(output), "--viewports", "1600x900", "--motion-wait", "1"],
                capture_output=True, text=True, timeout=30, check=False,
            )
            if expected is None:
                assert run.returncode == 0, run.stdout + run.stderr
                print(f"PASS valid baseline {name}")
                continue
            assert run.returncode == 1, f"{name}: mutation escaped or tool crashed: {run.stdout}{run.stderr}"
            report = json.loads((output / "report.json").read_text())
            if expected == "page-error":
                assert any(entry["errors"] for entry in report), f"{name}: no page error recorded"
            else:
                assert any(issue["kind"] == expected for entry in report for issue in entry["failures"]), f"{name}: wrong failure category: {report}"
            print(f"PASS mutation {name}: verifier exit=1, detected {expected}")
    print(f"PASS {len(cases)} regression cases")
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            page = browser.new_page(viewport={"width": 1024, "height": 768})
            template = Path(__file__).parent.parent / "Templates" / "deck.src.html"
            page.goto(template.resolve().as_uri())
            main_count = page.locator(".slide:not([data-backup])").count()
            for key, expected in [("ArrowRight", 2), ("Space", 3), ("ArrowLeft", 2)]:
                page.keyboard.press(key)
                page.wait_for_function("(n) => location.hash === '#' + n", arg=expected)
            page.mouse.click(900, 300)
            page.wait_for_function("location.hash === '#3'")
            for key, expected in [("End", main_count), ("ArrowRight", main_count + 1), ("Home", 1)]:
                page.keyboard.press(key)
                page.wait_for_function("(n) => location.hash === '#' + n", arg=expected)
            page.keyboard.press("n")
            assert page.locator("#notes").is_visible(), "N did not open notes"
            bar = page.locator("#notes .bar")
            # Slide 1 is the untimed title: T there clears the clock, and neither waiting nor a
            # clamped ArrowLeft may restart it. Only moving onto a timed slide starts it.
            page.keyboard.press("t")
            page.wait_for_timeout(1300)
            assert "total 0:00 /" in bar.inner_text(), f"clock ran on the untimed title after T: {bar.inner_text()}"
            page.keyboard.press("ArrowLeft")
            page.wait_for_timeout(1300)
            assert "total 0:00 /" in bar.inner_text(), f"clamped ArrowLeft on the title started the clock: {bar.inner_text()}"
            page.keyboard.press("ArrowRight")
            page.wait_for_function("document.querySelector('#notes .bar').textContent.includes('total 0:01 /')")
            page.keyboard.press("t")
            assert "total 0:00 /" in bar.inner_text(), "T did not reset timers on a timed slide"
            page.wait_for_function("document.querySelector('#notes .bar').textContent.includes('total 0:01 /')")
            page.keyboard.press("f")
            page.wait_for_function("!!document.fullscreenElement")
            page.keyboard.press("f")
            page.wait_for_function("!document.fullscreenElement")
            # The visible button enters fullscreen without navigating, then hides.
            before = page.evaluate("location.hash")
            page.click("#fs")
            page.wait_for_function("!!document.fullscreenElement")
            assert page.evaluate("location.hash") == before, "fullscreen button click navigated"
            assert page.locator("#fs").is_hidden(), "fullscreen button stayed visible in fullscreen"
            page.keyboard.press("f")
            page.wait_for_function("!document.fullscreenElement")
            # Where fullscreen is refused the button stays visible and focused: it must say so, and the
            # next Space must only navigate (the key handler's preventDefault), not click it again.
            page.evaluate("() => { window.requests = 0; Element.prototype.requestFullscreen = () => { window.requests++; return Promise.reject(new TypeError('denied')); }; }")
            page.click("#fs")
            page.wait_for_function("document.querySelector('#fs').textContent.includes('Blocked here')")
            before = page.evaluate("location.hash")
            page.keyboard.press("Space")
            page.wait_for_function("(h) => location.hash !== h", arg=before)
            assert page.evaluate("window.requests") == 1, "Space re-clicked the focused fullscreen button"
        finally:
            browser.close()
    print("PASS template controls: arrows, space, click, Home/End, backups, N notes, T timers, F and button fullscreen")


if __name__ == "__main__":
    main()
