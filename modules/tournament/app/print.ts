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
import { sideName, type Standing } from "./games";
import { formatName, rulesLine, stageName } from "./words";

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

function schedule(pdf: Pdf, f: Fonts, view: TournamentView, s: Standing): void {
  const format = view.plan!.format;
  const games = [...view.games!].sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.no - b.no);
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

function teams(pdf: Pdf, f: Fonts, view: TournamentView): void {
  const names = view.plan!.names;
  const columns = names.length > 4 ? 3 : 2;
  const gap = 12;
  const width = (WIDTH - gap * (columns - 1)) / columns;
  const lists = names.map((name, no) => {
    const all = view.entries.filter((e) => e.team === no);
    return { name, coaches: all.filter((e) => e.coach), players: all.filter((e) => !e.coach) };
  });
  const rows = Array.from({ length: Math.ceil(lists.length / columns) }, (_, i) => lists.slice(i * columns, (i + 1) * columns));
  const title = t({ message: "Teams", context: "tournament" });
  let y = header(pdf, f, view, title) + 16;
  const top = view.setup.coaches ? 48 : 32;
  const tall = (row: typeof lists, k: number) => (top + Math.max(1, ...row.map((l) => l.players.length)) * 14.5 + 4) * k;
  // As large as one page allows, for the wall; if not even small print fits, a second page
  const room = BOTTOM - y;
  const k = [1.4, 1.3, 1.2, 1.1, 1, 0.9].find((x) => rows.reduce((n, row) => n + tall(row, x) + gap, -gap) <= room) ?? 1;
  for (const row of rows) {
    const height = tall(row, k);
    if (y + height > BOTTOM) y = header(pdf, f, view, title) + 16;
    row.forEach((list, i) => {
      const x = MARGIN + i * (width + gap);
      const pad = 10;
      const inner = width - 2 * pad;
      const right = x + width - pad;
      pdf.box(x, y, width, height, { stroke: 0.6, line: 0.75 });
      pdf.box(x, y, width, 24 * k, { fill: 0.1 });
      pdf.text(x + pad, y + 17 * k, list.name, { font: f.title, size: 14 * k, colour: 1, min: 9, width: inner - 20 * k });
      pdf.text(right, y + 16.5 * k, String(list.players.length), { font: f.text, size: 11 * k, colour: 1, align: "right" });
      if (view.setup.coaches) {
        const coach = joinNames(list.coaches.map((e) => e.name));
        pdf.text(x + pad, y + 38 * k, `${t({ message: "Coach", context: "tournament" })}: ${coach || "____________"}`, { font: f.bold, size: 10.5 * k, min: 7.5, width: inner });
        pdf.line(x + pad, y + 44 * k, right, y + 44 * k, 0.5, RULE);
      }
      list.players.forEach((e, n) => {
        const base = y + (top + n * 14.5 + 8) * k;
        const from = e.from ? fitText(f.text, e.from, 8.5 * k, inner * 0.42) : "";
        pdf.text(right, base, from, { font: f.text, size: 8.5 * k, colour: GREY, align: "right" });
        pdf.text(x + pad, base, e.name, { font: f.text, size: 11 * k, min: 8, width: inner - (from ? textWidth(f.text, from, 8.5 * k) + 6 : 0) });
      });
    });
    y += height + gap;
  }
}

export async function tournamentPdf(view: TournamentView, s: Standing, lang: string): Promise<Uint8Array> {
  const [title, text, strong] = await Promise.all([loadFont(condensed, condensedExt), loadFont(regular, regularExt), loadFont(bold, boldExt)]);
  const f: Fonts = { title, text, bold: strong };
  const pdf = new Pdf();
  schedule(pdf, f, view, s);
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
