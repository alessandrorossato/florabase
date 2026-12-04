import { describe, expect, test } from "vitest";
import {
  acquisitionPayload,
  answerForSource,
  blankAccession,
  cuttingSource,
  isWildOther,
  plantDirectOrigin,
  provenanceAnswers,
  revealedFields,
  seedLotSource,
  suggestedProvenanceType,
  type ProvenanceAnswer,
} from "./provenance";

const answers: ProvenanceAnswer[] = [
  "bought",
  "gift",
  "own",
  "wild",
  "unknown",
  "other",
];

describe("ACQUISITION-001 provenance mapping", () => {
  test("offers five answers plus Something else", () => {
    expect(provenanceAnswers.map((item) => item.label)).toEqual([
      "Bought",
      "Gift or swap",
      "My own seed or cutting",
      "Collected in the wild",
      "Unknown",
    ]);
  });

  test("each answer maps to an origin kind every record already has", () => {
    expect(answers.map(plantDirectOrigin)).toEqual([
      "purchased",
      "gift_exchange",
      "collection_produced",
      "other",
      "unknown",
      "other",
    ]);
    expect(answers.map((answer) => seedLotSource(answer))).toEqual([
      "purchased",
      "gift_exchange",
      "collection_produced",
      "self_collected",
      "unknown",
      "other",
    ]);
    expect(seedLotSource("bought", { fruit: true })).toBe("purchased_fruit");
    expect(seedLotSource("own", { collectedElsewhere: true })).toBe(
      "self_collected",
    );
    expect(answers.map(cuttingSource)).toEqual([
      "purchased",
      "gift_exchange",
      "collection_produced",
      "self_collected",
      "unknown",
      "other",
    ]);
  });

  test("an existing source picks the matching answer", () => {
    expect(answerForSource("purchased_fruit")).toBe("bought");
    expect(answerForSource("self_collected")).toBe("own");
    expect(answerForSource("gift_exchange")).toBe("gift");
    expect(answerForSource("unknown")).toBe("unknown");
  });

  test("a self-collected record with its own W acquisition reads as wild", () => {
    const wild = { provenance_type: "W", inherited: false };
    expect(answerForSource("self_collected", wild)).toBe("wild");
    expect(
      answerForSource("self_collected", { ...wild, inherited: true }),
    ).toBe("own");
    expect(
      answerForSource("self_collected", { ...wild, provenance_type: "G" }),
    ).toBe("own");
    expect(answerForSource("purchased", wild)).toBe("bought");
  });

  test("answers reveal only their fields", () => {
    expect(revealedFields("bought")).toEqual({
      supplier: true,
      order: true,
      place: true,
      own: false,
      detail: false,
      wild: false,
    });
    expect(revealedFields("own")).toMatchObject({
      own: true,
      supplier: false,
      place: false,
    });
    expect(revealedFields("unknown")).toEqual({
      supplier: false,
      order: false,
      place: false,
      own: false,
      detail: false,
      wild: false,
    });
    expect(revealedFields("wild")).toMatchObject({ wild: true, place: true });
  });

  test("only wild or a given number or type records an acquisition", () => {
    for (const answer of answers.filter((item) => item !== "wild"))
      expect(acquisitionPayload(answer, blankAccession())).toBeNull();
    expect(acquisitionPayload("wild", blankAccession())).toEqual({
      accession_number: null,
      provenance_type: "W",
      collector: null,
      collector_number: null,
      permit_reference: null,
    });
    expect(
      acquisitionPayload("own", {
        ...blankAccession(),
        accessionNumber: " 2026-0009 ",
      }),
    ).toEqual({ accession_number: "2026-0009", provenance_type: "G" });
    expect(
      acquisitionPayload("bought", {
        ...blankAccession(),
        provenanceType: "Z",
      }),
    ).toEqual({ accession_number: null, provenance_type: "Z" });
    expect(suggestedProvenanceType("gift")).toBe("U");
  });

  test("a wild plant reads as wild only with its own W acquisition", () => {
    const own = { provenance_type: "W", inherited: false };
    expect(isWildOther("other", null, own)).toBe(true);
    expect(isWildOther("other", "Market", own)).toBe(false);
    expect(isWildOther("other", null, { ...own, inherited: true })).toBe(false);
    expect(isWildOther("other", null, { ...own, provenance_type: "U" })).toBe(
      false,
    );
    expect(isWildOther("purchased", null, own)).toBe(false);
  });
});
