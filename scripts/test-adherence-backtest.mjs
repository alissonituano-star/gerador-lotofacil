import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BACKTEST_WINDOWS, runAdherenceBacktest, summarizeStrategyCHistory } from "../adherence-backtest.js";
import { adherenceMaskSum, adherenceRandom, isStrategyCMask, sampleStrategyCMask } from "../adherence-model.js";
import { historicalBetCostCents } from "../historical-finance.js";

const { results: draws } = JSON.parse(readFileSync(new URL("../data/lotofacil.json", import.meta.url), "utf8"));
const options = { window: 50, samples: 24, seeds: 4, gamesPerDraw: 3 };
const baseline = runAdherenceBacktest(draws, options);

test("gera o mesmo estudo e respeita os limites cronológicos", () => {
  const progress = [];
  const reversed = runAdherenceBacktest([...draws].reverse(), { ...options, onProgress: (value) => progress.push(value) });
  assert.deepEqual(reversed, baseline);
  assert.deepEqual(baseline.strategies.map(({ id }) => id), ["strategy-c", "random-full", "random-c"]);
  assert.equal(baseline.periods.test.count, 50);
  assert.equal(baseline.periods.training.lastContest + 1, baseline.periods.validation.firstContest);
  assert.equal(baseline.periods.validation.lastContest + 1, baseline.periods.test.firstContest);
  assert.equal(progress[0].completed, 0);
  assert.equal(progress.at(-1).phase, "test");
  assert.equal(progress.at(-1).completed, progress.at(-1).total);
  for (const reference of baseline.strategies.slice(1)) {
    assert.equal(reference.test.seedMeanHits.length, options.seeds);
    assert.equal(reference.test.comparisons, null);
  }
  assert.deepEqual(Object.keys(baseline.strategies[0].test.comparisons), ["full", "restricted"]);
});

test("alterar os resultados de teste não altera o treino nem a validação", () => {
  const modified = draws.map((draw) => draw.contest < baseline.periods.test.firstContest ? draw : {
    ...draw, numbers: Array.from({ length: 15 }, (_, index) => index + 1),
  });
  const changed = runAdherenceBacktest(modified, options);
  assert.deepEqual(changed.calibration, baseline.calibration);
  assert.deepEqual(changed.strategies.map(({ validation }) => validation), baseline.strategies.map(({ validation }) => validation));
  for (const { test: result } of changed.strategies) {
    assert.equal(result.conditional.contests, 0);
    assert.equal(result.conditional.meanHits, null);
    assert.equal(result.contests, options.window);
  }
});

test("usa a mesma quantidade de jogos e o mesmo custo da referência", () => {
  const { firstContest } = baseline.periods.test;
  const prices = draws.filter(({ contest }) => contest >= firstContest).map(({ contest }) => historicalBetCostCents(contest));
  assert.ok(prices.every(Number.isSafeInteger));
  const expected = options.gamesPerDraw * prices.reduce((sum, value) => sum + value, 0);
  const eligible = summarizeStrategyCHistory(draws.filter(({ contest }) => contest >= firstContest)).eligible;
  for (const { test: result } of baseline.strategies) {
    assert.ok(Math.abs(result.games - options.window * options.gamesPerDraw) < 1e-9);
    assert.equal(result.financial.costCents, expected);
    assert.equal(result.financial.scenarioCostGames, 0);
    assert.ok(result.meanHits >= 5 && result.meanHits <= 15);
    assert.equal(result.conditional.contests, eligible);
    assert.ok(Math.abs(result.conditional.games - eligible * options.gamesPerDraw) < 1e-9);
  }
});

test("soma rateios por faixa e usa o custo definido no cenário", () => {
  const rates = { 11: 739, 12: 1512, 13: 3744, 14: 21550, 15: 1500111 };
  const costCents = 235;
  const result = runAdherenceBacktest(draws.map((draw) => ({ ...draw, payouts: rates })), { ...options, costCents });
  for (const { test: metrics } of result.strategies) {
    const prize = Object.entries(metrics.hits).reduce((value, [hits, count]) => value + rates[hits] * count, 0);
    const cost = options.window * options.gamesPerDraw * costCents;
    assert.ok(Math.abs(metrics.financial.prizeCents - prize) < 1e-6);
    assert.equal(metrics.financial.costCents, cost);
    assert.equal(metrics.financial.scenarioCostGames, options.window * options.gamesPerDraw);
    assert.ok(Math.abs(metrics.financial.netCents - (prize - cost)) < 1e-6);
    assert.ok(Math.abs(metrics.financial.roi - (prize - cost) / cost) < 1e-9);
  }
});

test("rateios incompletos deixam saldo e retorno indisponíveis", () => {
  const withoutPayout = draws.map(({ payouts, ...draw }) => draw);
  const reference = runAdherenceBacktest(withoutPayout, options).strategies.at(-1).test;
  assert.ok(reference.financial.missingPrizes > 0);
  assert.equal(reference.financial.netCents, null);
  assert.equal(reference.financial.roi, null);
  assert.equal(reference.financial.knownPrizeCents, 0);
});

test("aceita todas as janelas configuradas e rejeita histórico inconsistente", () => {
  for (const window of BACKTEST_WINDOWS) {
    const result = runAdherenceBacktest(draws, { window, samples: 4, seeds: 2 });
    assert.equal(result.periods.test.count, window === "full"
      ? draws.length - result.config.trainingSize - result.periods.validation.count : window);
  }
  assert.throws(() => runAdherenceBacktest(draws.filter(({ contest }) => contest !== 20), options), /ausentes/);
  assert.throws(() => runAdherenceBacktest([...draws, draws[0]], options), /duplicados/);
  assert.throws(() => runAdherenceBacktest(draws, { ...options, window: 51 }), /Janela/);
});

test("conta somas e intervalos observados no histórico inteiro", () => {
  const outside = Array.from({ length: 15 }, (_, index) => index + 1);
  const middle = Array.from({ length: 15 }, (_, index) => index + 6);
  const lower = [1, ...middle.slice(1)];
  const upper = [...middle.slice(0, -1), 25];
  const fixture = [outside, lower, outside, middle, upper, outside, outside].map((numbers, index) => ({
    contest: index + 1, numbers,
  }));
  const profile = summarizeStrategyCHistory([...fixture].reverse());
  assert.equal(profile.eligible, 3);
  assert.equal(profile.rate, 3 / 7);
  assert.equal(profile.meanInterval, 1.5);
  assert.equal(profile.longestGap, 2);
  assert.equal(profile.sinceLast, 2);
  assert.equal(profile.lastEligibleContest, 5);
  assert.equal(profile.conditionalAverageSum, 195);
  assert.equal(profile.sums[190], 1);
  assert.equal(profile.sums[195], 1);
  assert.equal(profile.sums[200], 1);
});

test("a amostragem da Estratégia C só produz jogos elegíveis", () => {
  const random = adherenceRandom(12997447);
  for (let index = 0; index < 1000; index += 1) {
    const mask = sampleStrategyCMask(random);
    assert.ok(isStrategyCMask(mask));
    assert.ok(adherenceMaskSum(mask) >= 190 && adherenceMaskSum(mask) <= 200);
  }
  assert.equal(baseline.fair.coreUniverse, 769292);
  assert.equal(baseline.fair.portfolioJackpotProbability, options.gamesPerDraw / 3268760);
  assert.equal(baseline.fair.portfolioJackpotProbabilityConditional, options.gamesPerDraw / 769292);
});
