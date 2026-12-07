import { DRAW_SIZE, TOTAL_NUMBERS } from "./lottery-math.js?v=13";
import { CAIXA_LOTOFACIL, parseContestPayouts } from "./contest-payout.js?v=22";

const REQUEST_TIMEOUT = 8_000;
const REQUEST_BATCH = 4;
const weekday = new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" });

export function drawDateKey(date) {
  const parts = typeof date === "string" && date.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!parts) return null;
  const iso = `${parts[3]}-${parts[2]}-${parts[1]}`;
  const parsed = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
}

export function normalizeDraw(contest, date, numbers) {
  const iso = drawDateKey(date);
  if (!Number.isSafeInteger(contest) || contest < 1 || !iso
      || !Array.isArray(numbers) || numbers.length !== DRAW_SIZE
      || numbers.some((value) => (typeof value !== "string" && typeof value !== "number")
        || !/^\d{1,2}$/.test(value) || Number(value) < 1 || Number(value) > TOTAL_NUMBERS)) {
    throw new Error(`Resultado inválido para o concurso ${contest}.`);
  }
  const sorted = numbers.map(Number).sort((a, b) => a - b);
  if (new Set(sorted).size !== DRAW_SIZE) throw new Error(`Dezenas repetidas no concurso ${contest}.`);
  const day = weekday.format(new Date(`${iso}T00:00:00Z`));
  return { contest, weekday: day[0].toUpperCase() + day.slice(1), date, numbers: sorted };
}

export function normalizeCaixaDraw(payload, expected = null) {
  const { numero: contest, dataApuracao: date, listaDezenas: numbers } = payload ?? {};
  if (expected !== null && contest !== expected) throw new Error(`A Caixa retornou um resultado diferente do concurso ${expected}.`);
  const draw = normalizeDraw(contest, date, numbers);
  try {
    const payouts = parseContestPayouts(payload, contest);
    if (Object.keys(payouts).length) draw.payouts = payouts;
  } catch {
    // As dezenas podem ser publicadas antes da conclusão do rateio.
  }
  if (expected === null) {
    const { numeroConcursoProximo, dataProximoConcurso } = payload;
    const nextDate = drawDateKey(dataProximoConcurso);
    if (numeroConcursoProximo === contest + 1 && nextDate && nextDate >= drawDateKey(date)) {
      draw.next_draw = { contest: numeroConcursoProximo, date: dataProximoConcurso };
    }
  }
  return draw;
}

export async function fetchCaixaDraw(expected = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
  try {
    const url = expected === null ? CAIXA_LOTOFACIL : `${CAIXA_LOTOFACIL}/${expected}`;
    const response = await fetch(url, { cache: "no-store", credentials: "omit", signal: controller.signal });
    if (!response.ok) throw new Error(`A Caixa retornou HTTP ${response.status}.`);
    return normalizeCaixaDraw(await response.json(), expected);
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCaixaDraws(afterContest) {
  const latest = await fetchCaixaDraw();
  const draws = [latest];
  for (let contest = latest.contest - 1; contest > afterContest; contest -= REQUEST_BATCH) {
    const size = Math.min(REQUEST_BATCH, contest - afterContest);
    const batch = Array.from({ length: size }, (_, index) => fetchCaixaDraw(contest - index));
    draws.push(...await Promise.all(batch));
  }
  return draws;
}

export function mergeRecordedDraw(saved, { next_draw, ...draw }) {
  const same = saved && saved.contest === draw.contest && saved.date === draw.date
    && saved.numbers.length === draw.numbers.length && saved.numbers.every((number, index) => number === draw.numbers[index]);
  if (!same) return draw;
  if (!draw.payouts || Object.entries(draw.payouts).every(([tier, cents]) => saved.payouts?.[tier] === cents)) return saved;
  return { ...saved, payouts: { ...saved.payouts, ...draw.payouts } };
}

export function mergeCaixaDraws(data, draws, updatedAt) {
  const latest = draws[0];
  if (!latest || latest.contest < data.latest_contest) return data;
  const missing = latest.contest - data.latest_contest;
  if (missing > draws.length || draws.slice(0, missing).some((draw, index) => draw.contest !== latest.contest - index)) return data;
  const byContest = new Map(draws.map((draw) => [draw.contest, draw]));
  const previous = data.results.map((saved) => byContest.has(saved.contest) ? mergeRecordedDraw(saved, byContest.get(saved.contest)) : saved);
  const next = latest.next_draw ?? (data.next_draw?.contest > latest.contest ? data.next_draw : undefined);
  if (!missing && previous.every((draw, index) => draw === data.results[index])
      && next?.contest === data.next_draw?.contest && next?.date === data.next_draw?.date) return data;
  const results = [...draws.slice(0, missing).map((draw) => mergeRecordedDraw(null, draw)), ...previous];
  return { ...data, results, source: CAIXA_LOTOFACIL, latest_contest: latest.contest,
    total_contests: results.length, payout_contests: results.filter((draw) => Object.keys(draw.payouts ?? {}).length > 0).length,
    updated_at: updatedAt, next_draw: next };
}
