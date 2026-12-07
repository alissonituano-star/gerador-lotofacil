import assert from "node:assert/strict";
import test from "node:test";
import { drawDateKey, mergeCaixaDraws, normalizeCaixaDraw, normalizeDraw } from "../caixa-results.js";
import { parseContestPayouts } from "../contest-payout.js";
import { historicalBetCostCents, HISTORICAL_PRICES } from "../historical-finance.js";
import { parseCaixaArchive, validateHistory } from "./update-results.mjs";

const numbers = Array.from({ length: 15 }, (_, index) => index + 1);
const fixture = {
  numero: 1, dataApuracao: "01/01/2026", listaDezenas: numbers,
  numeroConcursoProximo: 2, dataProximoConcurso: "02/01/2026",
  listaRateioPremio: [
    { faixa: 1, numeroDeGanhadores: 0, valorPremio: 0 },
    { faixa: 2, numeroDeGanhadores: 3, valorPremio: 1234.56 },
    { faixa: 5, numeroDeGanhadores: 30, valorPremio: 7 },
  ],
};

test("Normaliza resultado, rateio e programação oficial", () => {
  const draw = normalizeCaixaDraw(fixture);
  assert.deepEqual(draw.numbers, numbers);
  assert.deepEqual(draw.payouts, { 11: 700, 14: 123456, 15: 0 });
  assert.deepEqual(draw.next_draw, { contest: 2, date: "02/01/2026" });
  assert.equal(normalizeCaixaDraw(fixture, 1).next_draw, undefined);
  assert.throws(() => normalizeCaixaDraw(fixture, 2), /diferente/);
  assert.throws(() => normalizeDraw(1, "01/01/2026", numbers.map(() => 10)), /repetidas/);
  assert.equal(drawDateKey("29/02/2025"), null);
  assert.equal(drawDateKey("29/02/2024"), "2024-02-29");
  assert.throws(() => parseContestPayouts({ ...fixture, listaRateioPremio: [...fixture.listaRateioPremio, fixture.listaRateioPremio[0]] }, 1), /inválidos/);
});

test("Atualiza rateio e próxima data sem apagar valores que já foram confirmados", () => {
  const base = { latest_contest: 1, results: [normalizeDraw(1, "01/01/2026", numbers)] };
  const official = mergeCaixaDraws(base, [normalizeCaixaDraw(fixture)], "2026-01-01T00:00:00Z");
  assert.deepEqual(official.next_draw, { contest: 2, date: "02/01/2026" });
  assert.equal(official.results[0].next_draw, undefined);
  const scheduleOnly = normalizeCaixaDraw({ ...fixture, dataProximoConcurso: "03/01/2026", listaRateioPremio: [] });
  const updated = mergeCaixaDraws(official, [scheduleOnly], "2026-01-02T00:00:00Z");
  assert.equal(updated.next_draw.date, "03/01/2026");
  assert.deepEqual(updated.results[0].payouts, official.results[0].payouts);
  const gap = normalizeCaixaDraw({ ...fixture, numero: 3, dataApuracao: "03/01/2026" });
  assert.equal(mergeCaixaDraws(base, [gap, normalizeCaixaDraw(fixture)], "2026-01-04T00:00:00Z"), base);
});

test("Lê a estrutura oficial, distingue taxa ausente e rejeita lacunas e duplicações", () => {
  const tiers = [15, 14, 13, 12, 11];
  const head = ["Concurso", "Data Sorteio", ...numbers.map((number) => `Bola${number}`),
    ...tiers.flatMap((tier) => [`Ganhadores ${tier} acertos`, `Rateio ${tier} acertos`])];
  const row = [1, "01/01/2026", ...numbers, 0, "R$0,00", 15, "R$49.765,82", 100, "R$35,00", 500, null, 1500, 7];
  const [draw] = parseCaixaArchive([head, row]);
  assert.deepEqual(draw.payouts, { 11: 700, 13: 3500, 14: 4976582, 15: 0 });
  assert.throws(() => parseCaixaArchive([head, row, row]), /duplicado/);
  assert.throws(() => validateHistory([normalizeDraw(2, "02/01/2026", numbers)]), /ausente.*1/);
  assert.throws(() => validateHistory([normalizeDraw(1, "02/01/2026", numbers), normalizeDraw(2, "01/01/2026", numbers)]), /fora da ordem/);
});

test("Usa o custo registrado para cada faixa histórica de concursos", () => {
  assert.equal(historicalBetCostCents(0), null);
  for (const [index, { firstContest, cents }] of HISTORICAL_PRICES.entries()) {
    assert.equal(historicalBetCostCents(firstContest), cents);
    assert.equal(historicalBetCostCents(firstContest - 1), HISTORICAL_PRICES[index + 1]?.cents ?? null);
  }
});
