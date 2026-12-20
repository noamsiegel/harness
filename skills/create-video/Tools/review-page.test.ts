import { expect, test } from "bun:test";
import { clock, locate, reviewInstruction, reviewPage, type ReviewData } from "./review-page.ts";

const data: ReviewData = {
  title: "Demo", video: "demo-master.mp4", sha256: "0123456789abcdef0123", vtt: "WEBVTT\n", total: 10,
  chapters: [{ id: "core", title: "The shift", start: 0, end: 6 }, { id: "end", title: "Find the point", start: 6, end: 10 }],
  beats: [
    { id: "a01", chapter: "core", start: 0, end: 6, storyboard: "One card.", sentences: [{ text: "First idea.", start: 0.3, end: 2 }, { text: "Second idea.", start: 2.4, end: 5 }] },
    { id: "b01", chapter: "end", start: 6, end: 10, storyboard: "Close </script><b>x</b>.", sentences: [{ text: "Last </script> line.", start: 6.2, end: 9 }] },
  ],
};

test("marks resolve to the beat and authored sentence playing at that time", () => {
  expect(clock(0)).toBe("0:00.0"); expect(clock(65.44)).toBe("1:05.4"); expect(clock(59.96)).toBe("1:00.0");
  expect(locate(data.beats, 3)).toMatchObject({ beat: { id: "a01" }, sentence: 2, text: "Second idea." });
  expect(locate(data.beats, 2.2)).toMatchObject({ beat: { id: "a01" }, sentence: null });
  expect(locate(data.beats, 6)).toMatchObject({ beat: { id: "b01" }, sentence: null });
  expect(locate(data.beats, 10)).toMatchObject({ beat: { id: "b01" } });
  const text = reviewInstruction(data, [{ t: 7, note: "Say it slower " }, { t: 1, note: "" }, { t: 2.2, note: "Hold too long" }]);
  expect(text).toBe([
    "Review notes for demo-master.mp4 (sha256 0123456789ab):",
    '1. 0:01.0 - beat a01 (chapter "The shift"), sentence 1: "First idea."',
    "   Note: (no note)",
    '2. 0:02.2 - beat a01 (chapter "The shift"), hold between sentences',
    "   Note: Hold too long",
    '3. 0:07.0 - beat b01 (chapter "Find the point"), sentence 1: "Last </script> line."',
    "   Note: Say it slower",
    "Edit video.json for each note, then narrate, compose, lint, audit and export again.",
  ].join("\n"));
});

test("the page embeds producer text without letting it close the script or inject markup", () => {
  const html = reviewPage(data);
  const script = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
  expect(script).not.toContain("</script>");
  expect(html.match(/<\/script>/g)).toHaveLength(1);
  expect(html).not.toContain("<b>x</b>");
  // The browser copy of locate/reviewInstruction is the tested function, not a re-implementation.
  const embedded = new Function(`${script.slice(0, script.indexOf("const video"))}; return reviewInstruction(data, [{ t: 7, note: "n" }]);`)();
  expect(embedded).toBe(reviewInstruction(data, [{ t: 7, note: "n" }]));
});
