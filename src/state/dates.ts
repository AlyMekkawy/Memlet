const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const two = (n: number) => String(n).padStart(2, "0");
const parts = (month: string) => month.split("-").map(Number);

export const monthOf = (date: string) => date.slice(0, 7);

export function thisMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}`;
}

export const today = () => `${thisMonth()}-${two(new Date().getDate())}`;

export function monthName(month: string) {
  const [year, m] = parts(month);
  return `${MONTHS[m - 1]} ${year}`;
}

export function shiftMonth(month: string, by: number) {
  const [year, m] = parts(month);
  const count = year * 12 + m - 1 + by;
  return `${String(Math.floor(count / 12)).padStart(4, "0")}-${two((count % 12) + 1)}`;
}

const utc = (year: number, month: number, day: number) => new Date(new Date(0).setUTCFullYear(year, month, day));

export function monthWeeks(month: string): (string | null)[][] {
  const [year, m] = parts(month);
  const blanks = (utc(year, m - 1, 1).getUTCDay() + 6) % 7;
  const days = utc(year, m, 0).getUTCDate();
  const cells = Array.from({ length: Math.ceil((blanks + days) / 7) * 7 }, (_, i) => {
    const day = i - blanks + 1;
    return day >= 1 && day <= days ? `${month}-${two(day)}` : null;
  });
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7));
}

const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function localDay(timestamp: string) {
  const at = new Date(timestamp);
  return Number.isNaN(at.getTime()) ? String(at) : DAY.format(utc(at.getFullYear(), at.getMonth(), at.getDate()));
}

const MOMENT = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function localTime(timestamp: string) {
  const at = new Date(timestamp);
  return Number.isNaN(at.getTime()) ? timestamp : MOMENT.format(at);
}

const NAMED = /(20\d\d)[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?!\d)/;

export const dayIn = (name: string) => NAMED.exec(name)?.slice(1).join("-") ?? "";

export const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

export const playDay = (date: string) => localDay(`${date}T00:00`);
