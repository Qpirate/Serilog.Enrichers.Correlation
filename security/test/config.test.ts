import { expect, test } from "bun:test";
import { validateShape } from "../src/config";

const valid = await Bun.file(new URL("../harness.config.json", import.meta.url)).json();

test("shipped config passes shape validation", () => {
  expect(() => validateShape(valid)).not.toThrow();
});

test("names every bad field", () => {
  const broken = { ...valid, failOn: 3, rules: { ...valid.rules, paths: "src" } };
  expect(() => validateShape(broken)).toThrow(/'failOn' must be string; 'rules.paths' must be string\[\]/);
});

test("missing section is reported, not a TypeError", () => {
  const { secrets: _, ...noSecrets } = valid;
  expect(() => validateShape(noSecrets)).toThrow(/'secrets.enabled' must be boolean/);
});
