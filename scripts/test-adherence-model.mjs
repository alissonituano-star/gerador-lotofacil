import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildAdherenceProfile, CORE_COMBINATIONS, isStrategyCCombination, rankAdherence, scoreAdherence } from "../adherence-model.js";
import { beforeDrawWindow, recommendationPerformance, recommendationSeed } from "../recommendation-history.js";
import { calculatePrizeCoverage, numbersToMask } from "../adherence-model.js";
import { POSSIBLE_GAMES } from "../lottery-math.js";

const { results } = JSON.parse(readFileSync(new URL("../data/lotofacil.json", import.meta.url), "utf8"));
const profile = buildAdherenceProfile(results);
const seed = recommendationSeed(results[0].contest + 1);
const ranked = rankAdherence(profile, { seed });
const game = ranked.games[0];
const rawSum = (numbers) => numbers.reduce((total, number) => total + number, 0);

test("reconcilia enumeração do Núcleo C com contagem independente por soma", () => {
  const ways = Array.from({ length: 16 }, () => new Uint32Array(326));
  ways[0][0] = 1;
  for (let number = 1; number <= 25; number += 1) {
    for (let count = Math.min(number, 15); count > 0; count -= 1) {
      for (let sum = number; sum <= 325; sum += 1) ways[count][sum] += ways[count - 1][sum - number];
    }
  }
  assert.equal(ways[15].reduce((total, count) => total + count, 0), 3268760);
  assert.equal(ways[15].slice(190, 201).reduce((total, count) => total + count, 0), 769292);
  assert.equal(ranked.analyzed, CORE_COMBINATIONS);
  assert.equal(ranked.excluded, 2499468);
  assert.deepEqual(ranked.diagnostics.distributions.sum.map(({ count }) => count), [...ways[15].slice(190, 201)]);
});

test("valida limites de soma, dezenas, pesos e critérios explicados", () => {
  const single = scoreAdherence(game.numbers, profile);
  assert(isStrategyCCombination(game.numbers));
  assert.equal(single.indicators.sum, rawSum(game.numbers));
  assert.equal(single.indicators.odd, game.numbers.filter((number) => number % 2).length);
  assert.equal(single.indicators.primes, game.numbers.filter((number) => [2, 3, 5, 7, 11, 13, 17, 19, 23].includes(number)).length);
  assert.equal(single.indicators.repetition, game.numbers.filter((number) => results[0].numbers.includes(number)).length);
  assert.equal(single.criteria.reduce((total, { weight }) => total + weight, 0), 100);
  assert(Math.abs(single.score - (single.criteria.reduce((total, { points }) => total + points, 0) - single.correlationAdjustment)) < 0.0001);
  assert.throws(() => scoreAdherence(Array.from({ length: 15 }, (_, index) => index + 1), profile));
  assert.throws(() => scoreAdherence(Array.from({ length: 15 }, (_, index) => index + 11), profile));
  assert(!isStrategyCCombination([...game.numbers.slice(0, -1), game.numbers[0]]));
});

test("gera de um a cinquenta jogos distintos e conta cobertura sem duplicidades", () => {
  for (const count of [3, 5, 10, 20, 50]) {
    const portfolio = rankAdherence(profile, { count, seed, excludedMasks: [numbersToMask(game.numbers)] });
    assert.equal(portfolio.games.length, count);
    assert(portfolio.games.every(({ numbers }) => isStrategyCCombination(numbers)));
    assert(portfolio.games.every(({ numbers }) => numbersToMask(numbers) !== numbersToMask(game.numbers)));
    assert.equal(new Set(portfolio.games.map(({ numbers }) => numbersToMask(numbers))).size, count);
    assert.equal(portfolio.prizeCoverage.atLeast[15].count, count);
    assert.equal(portfolio.prizeCoverage.bestHitDistribution.reduce((total, value) => total + value, 0), POSSIBLE_GAMES);
  }
  assert.deepEqual(rankAdherence(profile, { seed }).games[0], game);
  assert.equal(calculatePrizeCoverage([numbersToMask(game.numbers)]).exact[14], 150);
});

test("condiciona o histórico mantendo cada concurso imediatamente anterior", () => {
  const history = ranked.diagnostics.conditioned;
  const matching = results.filter(({ numbers }) => isStrategyCCombination(numbers));
  assert.equal(history.count, matching.length);
  assert.equal(history.frequency.length, 25);
  assert.equal(history.frequency[0].windows.length, 7);
  const index = new Map(results.map((item) => [item.contest, new Set(item.numbers)]));
  const repetitions = matching.filter(({ contest }) => index.has(contest - 1)).reduce((counts, { contest, numbers }) => {
    const repeated = numbers.filter((number) => index.get(contest - 1).has(number)).length;
    counts[repeated] += 1;
    return counts;
  }, Array(16).fill(0));
  for (const row of history.distributions.repetition) assert.equal(row.historicalCount, repetitions[row.value]);
  assert.equal(history.frequency[0].windows[0].count, matching.filter(({ numbers }) => numbers.includes(1)).length);
});

test("confere sugestão original sem contar recomendação criada depois do prazo", () => {
  const draw = { contest: 1000, date: "08/12/2026", numbers: game.numbers };
  const early = "2026-12-08T22:59:00Z";
  const late = "2026-12-08T23:01:00Z";
  assert.equal(beforeDrawWindow(draw.date, new Date(early)), true);
  assert.equal(beforeDrawWindow(draw.date, new Date(late)), false);
  assert.equal(beforeDrawWindow("06/12/2026", new Date("2026-12-06T13:00:00Z")), false);
  const evaluation = (savedAt) => recommendationPerformance([{ contest: draw.contest, original: { game, savedAt } }], [draw]);
  assert.equal(evaluation(early).meanHits, 15);
  assert.equal(evaluation(late).unverified, 1);
  assert.equal(evaluation(late).meanHits, null);
});
