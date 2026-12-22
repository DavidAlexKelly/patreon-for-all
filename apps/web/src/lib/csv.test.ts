import { expect, it } from "vitest";
import { csvObjects, parseCsv, toCsv } from "./csv";

it("reads quotes, commas and line breaks inside fields", () => {
  expect(parseCsv('a,b\r\n"x, ""y""","line\nbreak"\n\n')).toEqual([["a", "b"], ['x, "y"', "line\nbreak"]]);
});
it("matches columns by name, whatever their case", () => {
  expect(csvObjects("File,Title\none.mp3,First")).toEqual([{ file: "one.mp3", title: "First" }]);
});
it("defuses formulas and survives a round trip", () => {
  expect(toCsv([["=SUM(A1)", 5]])).toBe("'=SUM(A1),5");
  expect(parseCsv(toCsv([['He said "hi", twice']]))).toEqual([['He said "hi", twice']]);
});
