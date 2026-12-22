// Volleyball, as played in German associations (Deutscher Volleyball-Verband, DVV youth rules; cut-off date 1 January).
// The team provides its own referees ("Schiedsgericht": two referees, scorer, line judges) at match days where it does
// not play, at home and away, so the referee duties are the players' and coaches' own. Associations differ: Bavaria
// (BVV) also plays U15, Württemberg (VLW) "U15/U17 Midi" (4 a side), NRW (WVV) "U16midi"; admins add them where needed.
// Background and sources: docs/dev/plan-volleyball-basketball.md.
import { ADULT_TEAM_SHORTS, CHILD_VIA_PARENTS, defineSport, DUTY_KIOSK, DUTY_SHIRTS } from "../shared/sport-api";

export default defineSport({
  id: "volleyball",
  name: { en: "Volleyball", de: "Volleyball" },
  venue: "hall",
  // Sets: 3:2 and 2:1 are close; the league table shows sets won and lost
  scoring: { unit: "sets", closeMargin: 1 },
  teamShorts: [
    ...ADULT_TEAM_SHORTS,
    { word: "Mixed", short: "MX" },
    { word: "Hobby", short: "HB" },
    { word: "Senioren", short: "S" },
    { word: "Seniorinnen", short: "S" },
    { word: "Seniors", short: "S" },
  ],
  // Season 1 July to 30 June (WVV, BVV and NWVV rules)
  seasonStart: { month: 7, day: 1 },
  // U12–U14 play on a small court (2 or 3 a side, 4 a side), mostly as tournaments; from U16 six a side.
  // gameMinutes per game: youth best of three sets, adults best of five.
  ageClasses: [
    { code: "U12", name: { en: "Under 12", de: "U12" }, rank: 0, youth: true, ageFrom: null, ageTo: 10, gameMinutes: 60, child: CHILD_VIA_PARENTS },
    { code: "U13", name: { en: "Under 13", de: "U13" }, rank: 1, youth: true, ageFrom: 11, ageTo: 11, gameMinutes: 60 },
    { code: "U14", name: { en: "Under 14", de: "U14" }, rank: 2, youth: true, ageFrom: 12, ageTo: 12, gameMinutes: 60 },
    { code: "U16", name: { en: "Under 16", de: "U16" }, rank: 3, youth: true, ageFrom: 13, ageTo: 14, gameMinutes: 75 },
    { code: "U18", name: { en: "Under 18", de: "U18" }, rank: 4, youth: true, ageFrom: 15, ageTo: 16, gameMinutes: 75 },
    { code: "U20", name: { en: "Under 20", de: "U20" }, rank: 5, youth: true, ageFrom: 17, ageTo: 18, gameMinutes: 75 },
    { code: "Adults", name: { en: "Adults", de: "Aktive" }, rank: 6, youth: false, ageFrom: 19, ageTo: null, gameMinutes: 120 },
  ],
  dutyTypes: [
    // Referees need a licence: whoever has one switches it on in their profile
    { code: "referee", name: { en: "Referee", de: "Schiedsrichter" }, mode: "onsite", whoParents: true, whoPlayers: true, whoCoaches: true, needsSkill: true },
    // No licence, an introduction to the electronic score sheet
    { code: "scorer", name: { en: "Scorer", de: "Schreiber" }, mode: "onsite", whoParents: true, whoPlayers: true, needsSkill: true },
    { code: "linesman", name: { en: "Line judge", de: "Linienrichter" }, mode: "onsite", whoParents: false, whoPlayers: true },
    { code: "setup", name: { en: "Set-up and take-down", de: "Auf- und Abbau" }, mode: "onsite", whoParents: true, whoPlayers: true },
    DUTY_KIOSK,
    DUTY_SHIRTS,
  ],
  homeTemplate: [
    { duty: "kiosk", slots: 2, before: 30, after: 30 },
    { duty: "setup", slots: 2, before: 60, after: 30 },
    { duty: "scorer", slots: 1, before: 30, after: 0 },
    { duty: "shirts", slots: 1, before: 0, after: 0 },
  ],
  extraHomeTemplates: [
    {
      name: { en: "Home game adults", de: "Heimspiel Aktive" },
      ageClasses: ["Adults"],
      items: [
        { duty: "setup", slots: 1, before: 60, after: 30 },
        { duty: "scorer", slots: 1, before: 30, after: 0 },
        { duty: "shirts", slots: 1, before: 0, after: 0 },
      ],
    },
    // Not given to any team: the coach applies it to a match day, at home or away, where the team referees a game
    {
      name: { en: "Referee team", de: "Schiedsgericht" },
      ageClasses: [],
      items: [
        { duty: "referee", slots: 2, before: 30, after: 0 },
        { duty: "scorer", slots: 1, before: 30, after: 0 },
        { duty: "linesman", slots: 2, before: 30, after: 0 },
      ],
    },
  ],
  awayTemplate: [{ duty: "shirts", slots: 1, before: 0, after: 0 }],
});
