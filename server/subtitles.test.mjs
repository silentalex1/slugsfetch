import { test } from "node:test";
import assert from "node:assert/strict";
import { vttToSrt, subtitlesToText } from "./ytdlp.js";

const VTT = `WEBVTT
Kind: captions
Language: en

00:00:01.200 --> 00:00:03.360 align:start position:0%
hello <c>there</c>

00:00:03.360 --> 00:00:05.000
hello there
general kenobi
`;

test("vttToSrt numbers cues and uses comma milliseconds", () => {
  const srt = vttToSrt(VTT);
  assert.match(srt, /^1\n00:00:01,200 --> 00:00:03,360\nhello there/);
  assert.match(srt, /\n2\n00:00:03,360 --> 00:00:05,000\n/);
  assert.doesNotMatch(srt, /align:|<c>/);
});

test("subtitlesToText strips timestamps, numbers, tags and repeats", () => {
  const text = subtitlesToText(vttToSrt(VTT));
  assert.equal(text, "hello there\ngeneral kenobi");
});

test("vttToSrt pads short mm:ss timestamps", () => {
  const srt = vttToSrt("WEBVTT\n\n01:02.500 --> 01:04.000\nshort\n");
  assert.match(srt, /00:01:02,500 --> 00:01:04,000/);
});
