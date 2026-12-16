import { describe, expect, it } from "vitest";
import { noteFilenames, safeName } from "./filename";

const name = (title: string) => safeName(title, "Untitled");

describe("safeName", () => {
  it("keeps an ordinary title as it is, accents and emoji included", () => {
    expect(name("Q3 plan (draft) — Niño 🚀")).toBe("Q3 plan (draft) — Niño 🚀");
  });

  it("replaces what a file system refuses, so a title can never name a folder", () => {
    expect(name("Plan: v1/v2?")).toBe("Plan- v1-v2-");
    expect(name("../../etc/passwd")).toBe("-..-etc-passwd");
    expect(name("a\\b\u0000c‮d")).toBe("a-b-c-d");
  });

  it("drops leading dots and trailing dots and spaces", () => {
    expect(name(".env")).toBe("env");
    expect(name("Done... ")).toBe("Done");
  });

  it("falls back when nothing is left", () => {
    expect(name("")).toBe("Untitled");
    expect(name(" .. ")).toBe("Untitled");
  });

  it("steers clear of Windows device names", () => {
    expect(name("CON")).toBe("_CON");
    expect(name("nul.txt")).toBe("_nul.txt");
    expect(name("Console")).toBe("Console");
  });

  it("cuts a long title by bytes, on a character boundary", () => {
    const cut = name("🚀".repeat(100));
    expect(cut).toBe("🚀".repeat(50));
    expect(new TextEncoder().encode(cut).length).toBeLessThanOrEqual(200);
  });
});

describe("noteFilenames", () => {
  it("names each file after its note, in order", () => {
    expect(noteFilenames(["Pricing", "Roadmap"])).toEqual(["Pricing.md", "Roadmap.md"]);
  });

  it("numbers names that only clash once cleaned, whatever their case", () => {
    expect(noteFilenames(["a/b", "A:B", "a|b"])).toEqual(["a-b.md", "A-B 2.md", "a-b 3.md"]);
  });

  it("gives a name to the note really called that, even when it comes later", () => {
    expect(noteFilenames(["a/b", "a-b", "a-b 2"])).toEqual(["a-b 3.md", "a-b.md", "a-b 2.md"]);
  });
});
