import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { drawDateKey, fetchCaixaDraw, mergeRecordedDraw, normalizeDraw } from "../caixa-results.js";
import { CAIXA_LOTOFACIL } from "../contest-payout.js";

const SOURCE_URL = "https://lotorama.com.br/lotofacil/todos-os-resultados/";
const CSV_URL = "https://lotorama.com.br/wp-content/uploads/loterias-pro/lotofacil-download-resultados.csv";
export const CAIXA_ARCHIVE_URL = new URL("resultados/download?modalidade=Lotof%C3%A1cil", CAIXA_LOTOFACIL).href;
const OUTPUT = resolve(import.meta.dirname, "../data/lotofacil.json");
const REQUEST_BATCH = 4;
const DIRECT_GAP_LIMIT = 40;
const TIERS = [11, 12, 13, 14, 15];

function parseResults(csv) {
  const [header, ...rows] = csv.trim().split(/\r?\n/);
  if (header.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase() !== "concurso,data,numeros") {
    throw new Error("O arquivo de resultados do Lotorama mudou de formato.");
  }

  const results = rows.filter((row) => row.trim()).map((row) => {
    const [contestText, date, ...digits] = row.trim().split(",");
    return normalizeDraw(/^\d+$/.test(contestText) ? Number(contestText) : NaN, date, digits);
  }).sort((a, b) => b.contest - a.contest);

  if (!results.length || results.some(({ contest }, index) => contest !== results.length - index)) {
    throw new Error("O histórico do Lotorama está incompleto ou contém concursos duplicados.");
  }

  return results;
}

function parsePage(html) {
  const cards = /<div class="resultado-card">([\s\S]*?)(?=<div class="resultado-card">|<div class="pagination|<footer|$)/g;
  const results = [...html.matchAll(cards)].map(([, card]) => {
    const heading = card.replace(/<[^>]+>/g, " ").match(/Concurso\s+(\d+)\s+-\s+[^\d]+(\d{2}\/\d{2}\/\d{4})/);
    if (!heading) throw new Error("Não consegui ler o concurso na página do Lotorama.");
    const digits = [...card.matchAll(/result-number[^>]*>\s*(\d{1,2})\s*</g)].map(([, digit]) => digit);
    return normalizeDraw(Number(heading[1]), heading[2], digits);
  });
  if (!results.length) throw new Error("Nenhum concurso encontrado na página do Lotorama.");
  return results;
}

async function fetchResults(url) {
  const response = await fetch(url, { cache: "no-cache", signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${new URL(url).hostname} retornou HTTP ${response.status}.`);
  return response.text();
}

function readMoneyCents(value) {
  if (value == null || value === "") return null;
  if (typeof value === "number") {
    const scaled = value * 100;
    const cents = Math.round(scaled);
    if (value >= 0 && Number.isSafeInteger(cents) && Math.abs(cents - scaled) < 1e-6) return cents;
  } else if (typeof value === "string" && /^(?:R\$\s*)?(?:\d+|\d{1,3}(?:\.\d{3})+),\d{2}$/.test(value.trim())) {
    const cents = Number(value.replace(/\D/g, ""));
    if (Number.isSafeInteger(cents)) return cents;
  }
  throw new Error("O arquivo oficial contém um valor de rateio inválido.");
}

function indexDraws(draws) {
  const index = new Map();
  for (const saved of draws) {
    const draw = normalizeDraw(saved.contest, saved.date, saved.numbers);
    if (index.has(draw.contest)) throw new Error(`Concurso duplicado na base: ${draw.contest}.`);
    if (saved.payouts) {
      if (typeof saved.payouts !== "object" || Array.isArray(saved.payouts)
          || Object.entries(saved.payouts).some(([tier, cents]) => !TIERS.includes(Number(tier)) || !Number.isSafeInteger(cents) || cents < 0)) {
        throw new Error(`Rateio inválido na base do concurso ${draw.contest}.`);
      }
      draw.payouts = saved.payouts;
    }
    index.set(draw.contest, draw);
  }
  return index;
}

function missingContests(index, latest) {
  const missing = [];
  for (let contest = 1; contest <= latest; contest += 1) if (!index.has(contest)) missing.push(contest);
  return missing;
}

export function validateHistory(draws) {
  const index = indexDraws(draws);
  if (!index.size) throw new Error("Nenhum resultado no histórico.");
  const latest = Math.max(...index.keys());
  const missing = missingContests(index, latest);
  if (missing.length) throw new Error(`${missing.length} concurso(s) ausente(s): ${missing.slice(0, 12).join(", ")}.`);
  const sorted = [...index.values()].sort((a, b) => b.contest - a.contest);
  if (sorted.some((draw, i) => i > 0 && drawDateKey(draw.date) > drawDateKey(sorted[i - 1].date))) {
    throw new Error("Há datas de sorteio fora da ordem dos concursos.");
  }
  return sorted;
}

export function parseCaixaArchive(rows) {
  const [headers = [], ...entries] = rows;
  const column = (name) => {
    const matching = headers.map((value) => typeof value === "string" ? value.trim() : "").indexOf(name);
    if (matching < 0) throw new Error(`Coluna do histórico oficial ausente: ${name}.`);
    return matching;
  };
  const contest = column("Concurso");
  const date = column("Data Sorteio");
  const numbers = Array.from({ length: 15 }, (_, i) => column(`Bola${i + 1}`));
  const rates = TIERS.map((tier) => ({ tier, winners: column(`Ganhadores ${tier} acertos`), rate: column(`Rateio ${tier} acertos`) }));
  return validateHistory(entries.filter((row) => row.some((value) => value != null && value !== "")).map((row) => {
    const rawDate = row[date];
    const drawDate = rawDate instanceof Date ? rawDate.toISOString().slice(0, 10).split("-").reverse().join("/") : rawDate;
    const draw = normalizeDraw(row[contest], drawDate, numbers.map((index) => row[index]));
    const payouts = {};
    for (const { tier, winners, rate } of rates) {
      const count = row[winners];
      if (count != null && (!Number.isSafeInteger(count) || count < 0)) throw new Error(`Ganhadores inválidos no concurso ${draw.contest}.`);
      const cents = readMoneyCents(row[rate]);
      if (count === 0) payouts[tier] = 0;
      else if (cents > 0) payouts[tier] = cents;
    }
    if (Object.keys(payouts).length) draw.payouts = payouts;
    return draw;
  }));
}

async function readCaixaArchive() {
  const { readSheet } = await import("read-excel-file/node");
  const response = await fetch(CAIXA_ARCHIVE_URL, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`A planilha da Caixa retornou HTTP ${response.status}.`);
  const workbook = Buffer.from(await response.arrayBuffer());
  if (workbook.length > 5_000_000) throw new Error("A planilha da Caixa excedeu o tamanho esperado.");
  return parseCaixaArchive(await readSheet(workbook));
}

async function readCurrent() {
  try {
    const current = JSON.parse(await readFile(OUTPUT, "utf8"));
    return Array.isArray(current?.results) ? current : null;
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

async function readLotoramaResults(current) {
  const html = await fetchResults(SOURCE_URL);
  const recent = parsePage(html);
  const latest = Math.max(...recent.map(({ contest }) => contest));
  if (current?.latest_contest > latest) {
    throw new Error("O Lotorama retornou um histórico mais antigo que a base salva.");
  }

  const byContest = new Map();
  const addResults = (entries) => {
    for (const entry of entries) {
      if (!byContest.has(entry.contest)) byContest.set(entry.contest, entry);
    }
  };
  addResults(current?.results ?? []);
  addResults(recent);

  if (byContest.size < latest) {
    addResults(parseResults(await fetchResults(CSV_URL)));
  }
  const totalPages = Number(html.match(/P(?:á|&aacute;)gina\s+\d+\s+de\s+(\d+)/i)?.[1] ?? 1);
  for (let page = 2; page <= totalPages && byContest.size < latest; page += 1) {
    addResults(parsePage(await fetchResults(`${SOURCE_URL}?paged=${page}`)));
  }

  const results = [...byContest.values()].sort((a, b) => b.contest - a.contest);
  if (results.length !== latest || results.some(({ contest }, index) => contest !== latest - index)) {
    throw new Error(`O histórico retornado está incompleto. Esperados os concursos 1 a ${latest}.`);
  }
  return results;
}

async function syncResults() {
  const current = await readCurrent();
  const index = indexDraws(current?.results ?? []);
  const addOfficial = (draw) => index.set(draw.contest, mergeRecordedDraw(index.get(draw.contest), draw));
  let source = current?.source ?? SOURCE_URL;
  let archive = current?.official_archive;
  let highest = index.size ? Math.max(...index.keys()) : 0;
  const latest = await fetchCaixaDraw().catch((error) => {
    console.warn(`Consulta ao último sorteio da Caixa indisponível: ${error.message}`);
    return null;
  });
  if (archive?.source !== CAIXA_ARCHIVE_URL || !latest || missingContests(index, Math.max(highest, latest.contest)).length > DIRECT_GAP_LIMIT) {
    try {
      const official = await readCaixaArchive();
      const archiveLatest = official[0].contest;
      const corrected = official.filter(({ contest, date, numbers }) => {
        const saved = index.get(contest);
        return saved && (saved.date !== date || numbers.some((number, i) => number !== saved.numbers[i]));
      });
      if (corrected.length) console.warn(`${corrected.length} concurso(s) atualizados de acordo com a planilha oficial da Caixa.`);
      official.forEach(addOfficial);
      if (archive?.source !== CAIXA_ARCHIVE_URL || archive.latest_contest < archiveLatest) {
        archive = { source: CAIXA_ARCHIVE_URL, latest_contest: archiveLatest, imported_at: new Date().toISOString() };
      }
      if (archiveLatest >= highest) source = CAIXA_ARCHIVE_URL;
      highest = Math.max(highest, archiveLatest);
    } catch (error) {
      console.warn(`Não consegui importar a planilha oficial da Caixa: ${error.message}`);
    }
  }

  if (latest) {
    addOfficial(latest);
    if (latest.contest >= highest) source = CAIXA_LOTOFACIL;
    highest = Math.max(highest, latest.contest);
  }
  let missing = missingContests(index, highest);
  if (!index.size || !latest || missing.length > DIRECT_GAP_LIMIT) {
    try {
      const fallback = await readLotoramaResults({ latest_contest: highest, results: [...index.values()] });
      for (const draw of fallback) if (!index.has(draw.contest)) index.set(draw.contest, draw);
      if (fallback[0].contest > highest || !highest) source = SOURCE_URL;
      highest = Math.max(highest, fallback[0].contest);
      missing = missingContests(index, highest);
    } catch (error) {
      console.warn(`Histórico alternativo indisponível: ${error.message}`);
    }
  }
  if (missing.length && missing.length <= DIRECT_GAP_LIMIT) {
    for (let i = 0; i < missing.length; i += REQUEST_BATCH) {
      const batch = await Promise.allSettled(missing.slice(i, i + REQUEST_BATCH).map((contest) => fetchCaixaDraw(contest)));
      for (const result of batch) if (result.status === "fulfilled") addOfficial(result.value);
    }
    missing = missingContests(index, highest);
  }
  if (missing.length) throw new Error(`${missing.length} concurso(s) ausente(s): ${missing.slice(0, 12).join(", ")}.`);
  if (latest) {
    const unsettled = Array.from({ length: Math.min(REQUEST_BATCH, highest - 1) }, (_, i) => highest - i - 1)
      .filter((id) => Object.keys(index.get(id)?.payouts ?? {}).length < TIERS.length);
    const official = await Promise.allSettled(unsettled.map((contest) => fetchCaixaDraw(contest)));
    for (const result of official) if (result.status === "fulfilled") addOfficial(result.value);
  }
  const results = validateHistory([...index.values()]);
  const next = latest?.contest === highest && latest.next_draw ? latest.next_draw
    : current?.next_draw?.contest === highest + 1 && drawDateKey(current.next_draw.date) ? current.next_draw : undefined;

  const payoutContests = results.filter((draw) => Object.keys(draw.payouts ?? {}).length > 0).length;
  const payload = {
    source,
    updated_at: current?.updated_at,
    total_contests: results.length,
    latest_contest: results[0].contest,
    oldest_contest: results.at(-1).contest,
    ...(archive ? { official_archive: archive } : {}),
    ...(next ? { next_draw: next } : {}),
    payout_contests: payoutContests,
    results,
  };
  if (current && JSON.stringify(current) === JSON.stringify(payload)) return current;
  payload.updated_at = new Date().toISOString();

  await mkdir(dirname(OUTPUT), { recursive: true });
  const temporaryFile = `${OUTPUT}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryFile, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    await rename(temporaryFile, OUTPUT);
  } finally {
    await rm(temporaryFile, { force: true });
  }
  return payload;
}

let activeUpdate;

export function update() {
  activeUpdate ??= syncResults().finally(() => {
    activeUpdate = undefined;
  });
  return activeUpdate;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const payload = await update();
    console.log(`OK: ${payload.total_contests} concursos salvos (${payload.oldest_contest} a ${payload.latest_contest}), ${payload.payout_contests} com rateio disponível.`);
  } catch (error) {
    console.error(`Erro ao atualizar resultados: ${error.message}`);
    process.exitCode = 1;
  }
}
