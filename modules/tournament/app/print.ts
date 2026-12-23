// The tournament on paper: schedule with space for results and the teams with their people, A4, made on the device.
import { t } from "@lingui/core/macro";
import condensed from "@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff?url";
import condensedExt from "@fontsource/barlow-condensed/files/barlow-condensed-latin-ext-700-normal.woff?url";
import regular from "@fontsource/barlow/files/barlow-latin-400-normal.woff?url";
import regularExt from "@fontsource/barlow/files/barlow-latin-ext-400-normal.woff?url";
import bold from "@fontsource/barlow/files/barlow-latin-600-normal.woff?url";
import boldExt from "@fontsource/barlow/files/barlow-latin-ext-600-normal.woff?url";
import { clubName } from "../../../src/club";
import { fullDate, joinNames, time } from "../../../src/format";
import { handOver } from "../../../src/hand-over";
import { A4, fitText, type Font, loadFont, Pdf, textWidth } from "../../../src/pdf";
import type { TournamentView } from "../types";
import { FORMAT, teamsOfGroup } from "../shared/plan";
import { sideName, type Standing } from "./games";
import { differenceWord, formatHint, formatName, groupName, rulesLine, stageName } from "./words";

const MARGIN = 42;
const WIDTH = A4.width - 2 * MARGIN;
/** Last line above the page number */
const BOTTOM = A4.height - 52;
const GREY = 0.42;
const RULE = 0.8;

interface Fonts {
  title: Font;
  text: Font;
  bold: Font;
}

/** Top of a page; answers where the content starts. */
function header(pdf: Pdf, f: Fonts, view: TournamentView, title: string): number {
  pdf.addPage();
  const line = [fullDate(view.startsAt), view.rehearsal ? t`Trial run` : null].filter(Boolean).join(" · ");
  pdf.text(MARGIN, 58, clubName(), { font: f.bold, size: 10, colour: GREY, width: WIDTH });
  pdf.text(MARGIN, 88, view.title, { font: f.title, size: 28, min: 17, width: WIDTH - 100 });
  pdf.text(A4.width - MARGIN, 88, title, { font: f.title, size: 20, colour: GREY, align: "right" });
  pdf.text(MARGIN, 106, `${line} · ${formatName(view.plan!.format)}`, { font: f.text, size: 11, colour: GREY, width: WIDTH });
  pdf.line(MARGIN, 118, A4.width - MARGIN, 118, 1.5);
  return 118;
}

const inOrder = (view: TournamentView) => [...view.games!].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.no - b.no);

function schedule(pdf: Pdf, f: Fonts, view: TournamentView, s: Standing): void {
  const format = view.plan!.format;
  const games = inOrder(view);
  const several = view.setup.fields > 1;
  const stages = games.map((g) => stageName(g, format));
  const col = { time: MARGIN + 4, field: MARGIN + 52, stage: MARGIN + (several ? 92 : 52), result: A4.width - MARGIN - 78 };
  const staged = stages.some(Boolean);
  const left = staged ? col.stage + 76 : col.stage;
  const middle = (left + col.result) / 2 - 4;
  const side = middle - left - 8;
  const start = () => {
    const y = header(pdf, f, view, t`Schedule`) + 20;
    const head = { font: f.bold, size: 9, colour: GREY } as const;
    pdf.text(col.time, y, t`Time`, head);
    if (several) pdf.text(col.field, y, t({ message: "Field", context: "tournament" }), head);
    if (staged) pdf.text(col.stage, y, t`Round`, head);
    pdf.text(middle, y, t({ message: "Game", context: "tournament" }), { ...head, align: "center" });
    pdf.text(col.result + 37, y, t`Result`, { ...head, align: "center" });
    return y + 8;
  };
  let y = start();
  // One page if it can be, but never too small to write a result into it; few games large, for the wall
  const row = Math.max(19, Math.min(36, (BOTTOM - 22 - y) / games.length));
  const large = Math.max(11.5, Math.min(14.5, row * 0.42));
  games.forEach((g, i) => {
    if (y + row > BOTTOM - 14) y = start();
    const base = y + row / 2 + 4;
    if (i % 2 === 0) pdf.box(MARGIN, y, WIDTH, row, { fill: 0.955 });
    pdf.text(col.time, base, time(g.startsAt), { font: f.bold, size: large });
    if (several) pdf.text(col.field, base, String(g.field), { font: f.text, size: large });
    if (stages[i]) pdf.text(col.stage, base, stages[i]!, { font: f.text, size: 10, colour: GREY, min: 8, width: 74 });
    const who = s.who.get(g.no);
    const name = (which: "home" | "guest") => {
      const certain = who?.[which] != null;
      return [sideName(view, s, g, which), { font: certain ? f.bold : f.text, size: certain ? large : 9.5, colour: certain ? 0 : GREY, min: 8, width: side }] as const;
    };
    const [home, homeStyle] = name("home");
    const [guest, guestStyle] = name("guest");
    pdf.text(middle - 8, base, home, { ...homeStyle, align: "right" });
    pdf.text(middle, base, "–", { font: f.text, size: large, align: "center" });
    pdf.text(middle + 8, base, guest, guestStyle);
    pdf.text(col.result + 37, base, ":", { font: f.bold, size: large, align: "center" });
    [0, 1].forEach((k) => {
      const x = col.result + k * 42;
      pdf.box(x, y + 2.5, 32, row - 5, { fill: 1, stroke: 0.6 });
      if (g.score) pdf.text(x + 16, base, String(g.score[k]), { font: f.bold, size: large, align: "center" });
    });
    y += row;
  });
  pdf.text(MARGIN, y + 16, rulesLine(view.setup.rules, view.sport), { font: f.text, size: 9, min: 7, colour: GREY, width: WIDTH });
}

interface Box {
  title: string;
  right: string;
  /** Coach; undefined: the boxes have no such line */
  sub?: string;
  lines: [text: string, right: string][];
}

/**
 * Boxes side by side, by group. As many columns and as large as one page allows, for the wall; if not even small print
 * fits, further pages.
 */
function boxes(pdf: Pdf, f: Fonts, view: TournamentView, title: string, sections: { title: string | null; boxes: Box[] }[]): void {
  const gap = 12;
  const heading = 24;
  const top = sections.some((x) => x.boxes.some((b) => b.sub != null)) ? 48 : 32;
  const start = () => header(pdf, f, view, title) + 16;
  let y = start();
  const most = Math.max(...sections.map((x) => x.boxes.length));
  const rowsOf = (list: Box[], columns: number) => Array.from({ length: Math.ceil(list.length / columns) }, (_, i) => list.slice(i * columns, (i + 1) * columns));
  const tall = (row: Box[], k: number) => (top + Math.max(1, ...row.map((b) => b.lines.length)) * 14.5 + 4) * k;
  const widthOf = (columns: number) => (WIDTH - gap * (columns - 1)) / columns;
  const total = (columns: number, k: number) =>
    sections.reduce((n, x) => n + (x.title ? heading : 0) + rowsOf(x.boxes, columns).reduce((m, row) => m + tall(row, k) + gap, 0), -gap);
  const choices = [2, 3, 4]
    .filter((c) => c === 2 || c <= most)
    .flatMap((columns) => [1.4, 1.3, 1.2, 1.1, 1, 0.9].filter((k) => widthOf(columns) / k >= 130).map((k) => ({ columns, k })))
    .sort((a, b) => b.k - a.k || a.columns - b.columns);
  const { columns, k } = choices.find((c) => total(c.columns, c.k) <= BOTTOM - y) ?? { columns: most > 2 ? 3 : 2, k: 1 };
  const width = widthOf(columns);
  for (const section of sections) {
    rowsOf(section.boxes, columns).forEach((row, first) => {
      const height = tall(row, k);
      const head = section.title && first === 0 ? heading : 0;
      if (y + head + height > BOTTOM) y = start();
      if (head) {
        pdf.text(MARGIN, y + 13, section.title!, { font: f.title, size: 16 });
        y += head;
      }
      row.forEach((b, i) => {
        const x = MARGIN + i * (width + gap);
        const pad = 10;
        const inner = width - 2 * pad;
        const right = x + width - pad;
        pdf.box(x, y, width, height, { stroke: 0.6, line: 0.75 });
        pdf.box(x, y, width, 24 * k, { fill: 0.1 });
        const side = textWidth(f.text, b.right, 11 * k);
        pdf.text(x + pad, y + 17 * k, b.title, { font: f.title, size: 14 * k, colour: 1, min: 9, width: inner - side - 8 });
        pdf.text(right, y + 16.5 * k, b.right, { font: f.text, size: 11 * k, colour: 1, align: "right" });
        if (b.sub != null) {
          pdf.text(x + pad, y + 38 * k, b.sub, { font: f.bold, size: 10.5 * k, min: 7.5, width: inner });
          pdf.line(x + pad, y + 44 * k, right, y + 44 * k, 0.5, RULE);
        }
        b.lines.forEach(([text, note], n) => {
          const base = y + (top + n * 14.5 + 8) * k;
          const small = note ? fitText(f.text, note, 8.5 * k, inner * 0.42) : "";
          pdf.text(right, base, small, { font: f.text, size: 8.5 * k, colour: GREY, align: "right" });
          pdf.text(x + pad, base, text, { font: f.text, size: 11 * k, min: 8, width: inner - (small ? textWidth(f.text, small, 8.5 * k) + 6 : 0) });
        });
      });
      y += height + gap;
    });
  }
}

/** Team numbers by group, with the heading of the group if there are several. */
function byGroup(view: TournamentView): { title: string | null; teams: number[] }[] {
  const { format, names } = view.plan!;
  const { groups } = FORMAT[format];
  return Array.from({ length: groups }, (_, g) => ({ title: groups > 1 ? groupName(g) : null, teams: teamsOfGroup(format, names.length, g) }));
}

const teams = (pdf: Pdf, f: Fonts, view: TournamentView) =>
  boxes(
    pdf,
    f,
    view,
    t({ message: "Teams", context: "tournament" }),
    byGroup(view).map((g) => ({
      title: g.title,
      boxes: g.teams.map((no): Box => {
        const all = view.entries.filter((e) => e.team === no);
        const players = all.filter((e) => !e.coach);
        const coach = joinNames(all.filter((e) => e.coach).map((e) => e.name));
        return {
          title: view.plan!.names[no]!,
          right: String(players.length),
          ...(view.setup.coaches ? { sub: `${t({ message: "Coach", context: "tournament" })}: ${coach || "____________"}` } : {}),
          lines: players.map((e) => [e.name, e.from ?? ""]),
        };
      }),
    })),
  );

/** For guests without the app: every team finds its own games. Later rounds are only in the schedule until they are certain. */
const gamesByTeam = (pdf: Pdf, f: Fonts, view: TournamentView, s: Standing) => {
  const games = inOrder(view);
  boxes(
    pdf,
    f,
    view,
    t`Games per team`,
    byGroup(view).map((g) => ({
      title: g.title,
      boxes: g.teams.map((no): Box => {
        const own = games.filter((x) => [s.who.get(x.no)?.home, s.who.get(x.no)?.guest].includes(no));
        return {
          title: view.plan!.names[no]!,
          right: "",
          lines: own.map((x) => {
            const field = x.field;
            return [`${time(x.startsAt)}  ${sideName(view, s, x, s.who.get(x.no)?.home === no ? "guest" : "home")}`, view.setup.fields > 1 ? t`Field ${field}` : ""];
          }),
        };
      }),
    })),
  );
};

/** Tables as they stand; before the first result with empty cells, to fill in by hand. */
function tables(pdf: Pdf, f: Fonts, view: TournamentView, s: Standing): void {
  const { format, names } = view.plan!;
  const several = FORMAT[format].groups > 1;
  const played = view.games!.some((g) => g.stage === "group" && g.score);
  const title = s.tables.length > 1 ? t`Tables` : t`Table`;
  let y = header(pdf, f, view, title) + 20;
  const lines = s.tables.reduce((n, rows) => n + rows.length, 0);
  const row = Math.max(20, Math.min(30, (BOTTOM - y - s.tables.length * 52 - 34) / lines));
  const cell = 56;
  const heads = [t`Games`, differenceWord(view.sport), t`Points`, t`Place`];
  const x0 = A4.width - MARGIN - cell * heads.length;
  s.tables.forEach((rows, g) => {
    if (y + 40 + rows.length * row > BOTTOM) y = header(pdf, f, view, title) + 20;
    pdf.text(MARGIN, y + 12, several ? groupName(g) : "", { font: f.title, size: 16 });
    heads.forEach((h, i) => pdf.text(x0 + i * cell + cell / 2, y + 12, h, { font: f.bold, size: 9, min: 6, colour: GREY, align: "center", width: cell - 4 }));
    y += 20;
    // Before there are results the teams stand as in the group, afterwards as in the table
    const order = played ? rows : [...rows].sort((a, b) => a.team - b.team);
    for (const r of order) {
      const base = y + row / 2 + 4;
      pdf.box(MARGIN, y, x0 - MARGIN, row, { stroke: 0.6 });
      pdf.text(MARGIN + 8, base, names[r.team]!, { font: f.bold, size: 12, min: 8, width: x0 - MARGIN - 16 });
      const values = played ? [r.games, r.difference > 0 ? `+${r.difference}` : r.difference, r.points, r.rank] : [];
      heads.forEach((_, i) => {
        pdf.box(x0 + i * cell, y, cell, row, { stroke: 0.6 });
        if (played) pdf.text(x0 + i * cell + cell / 2, base, String(values[i]), { font: f.text, size: 12, align: "center" });
      });
      y += row;
    }
    y += 22;
  });
  pdf.text(MARGIN, y, formatHint(format), { font: f.text, size: 10, width: WIDTH });
  pdf.text(MARGIN, y + 14, rulesLine(view.setup.rules, view.sport), { font: f.text, size: 9, min: 7, colour: GREY, width: WIDTH });
}

export async function tournamentPdf(view: TournamentView, s: Standing, lang: string): Promise<Uint8Array> {
  const [title, text, strong] = await Promise.all([loadFont(condensed, condensedExt), loadFont(regular, regularExt), loadFont(bold, boldExt)]);
  const f: Fonts = { title, text, bold: strong };
  const pdf = new Pdf();
  schedule(pdf, f, view, s);
  if (view.setup.named) {
    gamesByTeam(pdf, f, view, s);
    tables(pdf, f, view, s);
  }
  // The names are gone a week after the event
  if (view.entries.length) teams(pdf, f, view);
  const pages = pdf.pageCount;
  for (let i = 0; i < pages; i++) {
    const page = i + 1;
    pdf.text(A4.width - MARGIN, A4.height - 30, t`Page ${page} of ${pages}`, { font: f.text, size: 9, colour: GREY, align: "right" }, i);
  }
  return pdf.build({ title: view.title, lang });
}

export async function printTournament(view: TournamentView, s: Standing, lang: string): Promise<void> {
  const name = view.title.normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  await handOver(await tournamentPdf(view, s, lang), `${name || "Turnier"}-${view.startsAt.slice(0, 10)}.pdf`);
}
