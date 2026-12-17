import { describe, expect, it, vi } from "vitest";
import { STARTER_NOTE } from "./create-note";
import { planNotes, relink, sendNotes } from "./template-notes";
import { TEMPLATES } from "./templates";

const freelancer = TEMPLATES.find((t) => t.id === "freelancer-payments")!;
const problem = "Freelancer Payments 1 · The Problem";

describe("planNotes (DOQ-95)", () => {
  it("plans one starter note, under the title the server's rule will give it", () => {
    const [note, ...rest] = planNotes(undefined, ["Plan", "untitled ", "Untitled 2"]);
    expect(rest).toEqual([]);
    expect(note).toMatchObject({ wanted: "Untitled", title: "Untitled 3", markdown: STARTER_NOTE });
    expect(note.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("plans a template's linked notes first, then the main note that links them", () => {
    const notes = planNotes(freelancer, []);
    expect(notes.map((n) => n.title)).toEqual([...freelancer.linkedNotes!.map((n) => n.title), freelancer.title]);
    expect(new Set(notes.map((n) => n.id)).size).toBe(notes.length);
    for (const note of freelancer.linkedNotes!) expect(notes[5].markdown).toContain(`[[${note.title}]]`);
  });

  it("links to the titles the copies are expected to get", () => {
    const notes = planNotes(freelancer, [problem]);
    expect(notes[0].title).toBe(`${problem} 2`);
    expect(notes[5].markdown).toContain(`[[${problem} 2]]`);
    expect(notes[5].markdown).not.toContain(`[[${problem}]]`);
    // A later linked note points back at an earlier copy's title.
    expect(notes[4].markdown).toContain(`[[${problem} 2]]`);
  });
});

describe("sendNotes", () => {
  it("sends the notes in order under their own ids, asking for the wanted titles", async () => {
    const notes = planNotes(freelancer, []);
    const create = vi.fn(async ({ title }: { title: string }) => ({ title }));
    const created = await sendNotes(notes, create);

    expect(create.mock.calls.map(([note]) => note)).toEqual(
      notes.map(({ id, wanted, markdown }) => ({ id, title: wanted, markdown })),
    );
    expect(created.get(notes[5].id)).toMatchObject({ title: freelancer.title, markdown: notes[5].markdown });
    expect(created.get(notes[5].id)!.retitled.size).toBe(0);
  });

  it("follows the titles the server gives, and says which differ from the expected ones", async () => {
    const notes = planNotes(freelancer, []);
    const created = await sendNotes(notes, async ({ title }) => ({ title: title === problem ? `${title} 2` : title }));

    const main = created.get(notes[5].id)!;
    expect(main.markdown).toContain(`[[${problem} 2]]`);
    expect([...main.retitled]).toEqual([[problem, `${problem} 2`]]);
    // The same links fixed in the text shown meanwhile, whatever was typed around it.
    expect(relink(`${notes[5].markdown}typed`, main.retitled)).toBe(`${main.markdown}typed`);
  });

  it("stops at a refusal, and sends the same ids when tried again", async () => {
    const notes = planNotes(freelancer, []);
    const ids: string[] = [];
    const create = vi.fn(async ({ id, title }: { id: string; title: string }) => {
      ids.push(id);
      if (ids.length === 2) throw new Error("no");
      return { title };
    });
    await expect(sendNotes(notes, create)).rejects.toThrow("no");
    expect(ids).toHaveLength(2);
    await sendNotes(notes, create);
    expect(ids.slice(2)).toEqual(notes.map((n) => n.id));
  });
});

describe("relink", () => {
  it("only rewrites whole wikilinks", () => {
    const out = relink("See [[A]] and [[AB]], not A.", new Map([["A", "A 2"]]));
    expect(out).toBe("See [[A 2]] and [[AB]], not A.");
  });
});
