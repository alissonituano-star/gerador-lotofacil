import {
  ADHERENCE_LINE_SHAPE_COUNT, ADHERENCE_VERSION, CORE_COMBINATIONS, CORE_SUM_MAX, CORE_SUM_MIN,
  DEFAULT_ADHERENCE_WEIGHTS, adherenceMaskSum, adherenceRandom, createAdherenceConditionalDistributions,
  makeAdherenceScorer, numbersToMask, sampleStrategyCMask, updateAdherenceConditionalDistributions,
  updateAdherenceLineCounts,
} from "./adherence-model.js?v=22";
import { historicalBetCostCents } from "./historical-finance.js?v=22";
import { combinationCount, DRAW_SIZE, POSSIBLE_GAMES, TOTAL_NUMBERS } from "./lottery-math.js?v=13";

export const BACKTEST_VERSION = "nucleo-c-walk-forward-2026-12-07.1";
export const BACKTEST_WINDOWS = Object.freeze([50, 100, 200, 500, 1000, "full"]);
const BASE_SEED = 0xb70564d1;
const ADJUSTED_Z = 3.08; // Bonferroni bilateral de 5%, duas referências × duas amostras × seis janelas.
const PRACTICAL_MARGIN = 0.05;
const BLOCK_SIZE = 10;
const PRIZE_HITS = [11, 12, 13, 14, 15];
const STRATEGIES = [
  { id: "strategy-c", label: "Núcleo Estatístico — C" },
  { id: "random-full", label: "Aleatória · universo completo" },
  { id: "random-c", label: "Aleatória · somas 190 a 200" },
];

function mixSeed(seed, contest, stream) {
  let mixed = seed ^ Math.imul(contest, 0x9e3779b1) ^ Math.imul(stream + 1, 0x85ebca77);
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x7feb352d);
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x846ca68b);
  return (mixed ^ (mixed >>> 16)) >>> 0;
}

function popcount(mask) {
  mask -= (mask >>> 1) & 0x55555555;
  mask = (mask & 0x33333333) + ((mask >>> 2) & 0x33333333);
  return Math.imul((mask + (mask >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

function sampleFullMask(random) {
  let mask = 0;
  // Amostragem uniforme sem reposição de 15 posições, pelo algoritmo de Floyd.
  for (let index = TOTAL_NUMBERS - DRAW_SIZE; index < TOTAL_NUMBERS; index += 1) {
    const bit = 1 << Math.floor(random() * (index + 1));
    mask |= mask & bit ? 1 << index : bit;
  }
  return mask;
}

function sampleMasks(count, seed, sampler = sampleStrategyCMask) {
  const random = adherenceRandom(seed);
  const distinct = new Set();
  while (distinct.size < count) distinct.add(sampler(random));
  return [...distinct];
}

function rankSample(masks, score, count) {
  if (count === 1) {
    let best = masks[0];
    let bestScore = -Infinity;
    for (const mask of masks) {
      const value = score(mask);
      if (value > bestScore) {
        best = mask;
        bestScore = value;
      }
    }
    return [best];
  }
  return masks.map((mask) => ({ mask, value: score(mask) }))
    .sort((first, second) => second.value - first.value)
    .slice(0, count).map(({ mask }) => mask);
}

function rater(context, weights, factors) {
  return makeAdherenceScorer({ ...context, weights, factors }).score;
}

function validCents(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function lookup(rows, key) {
  return rows instanceof Map ? rows.get(key) : rows?.[key];
}

function moneyFor(draw, options) {
  const historical = lookup(options.costs, draw.contest) ?? draw.costCents ?? historicalBetCostCents(draw.contest);
  const scenario = validCents(options.costCents);
  const price = scenario ? options.costCents : historical;
  return {
    cost: validCents(price) ? price : null,
    scenario,
    rates: lookup(options.payouts, draw.contest) ?? draw.payouts,
  };
}

function makeResults() {
  return {
    totals: Array(DRAW_SIZE + 1).fill(0), perContest: [], losingStreak: 0, longestLosingStreak: 0,
    costCents: 0, prizeCents: 0, missingCosts: 0, missingPrizes: 0,
    historicalCostGames: 0, scenarioCostGames: 0, officialPrizeGames: 0, losingGames: 0,
  };
}

function addContest(result, masks, actualMask, money) {
  let total = 0;
  let awarded = false;
  for (const mask of masks) {
    const hits = popcount(mask & actualMask);
    result.totals[hits] += 1;
    total += hits;
    if (money.cost === null) result.missingCosts += 1;
    else {
      result.costCents += money.cost;
      if (money.scenario) result.scenarioCostGames += 1;
      else result.historicalCostGames += 1;
    }
    if (hits < PRIZE_HITS[0]) {
      result.losingGames += 1;
    } else {
      awarded = true;
      const tier = lookup(money.rates, hits);
      // Sem ganhadores, um rateio de zero não estima o valor do prêmio contrafactual.
      if (validCents(tier) && tier > 0) {
        result.prizeCents += tier;
        result.officialPrizeGames += 1;
      } else {
        result.missingPrizes += 1;
      }
    }
  }
  result.perContest.push(total / masks.length);
  result.losingStreak = awarded ? 0 : result.losingStreak + 1;
  result.longestLosingStreak = Math.max(result.longestLosingStreak, result.losingStreak);
}

function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function intervalFor(values, critical = 1.96) {
  const observed = values.filter(Number.isFinite);
  const estimate = mean(observed);
  const count = observed.length;
  let blocks = 0;
  let squares = 0;
  for (let start = 0; start < values.length; start += BLOCK_SIZE) {
    let centered = 0;
    let present = false;
    for (let index = start; index < Math.min(start + BLOCK_SIZE, values.length); index += 1) {
      if (values[index] === null) continue;
      present = true;
      centered += values[index] - estimate;
    }
    if (present) blocks += 1;
    squares += centered ** 2;
  }
  if (count < 30 || blocks < 5) return { estimate, interval: null, blocks };
  const variance = (blocks / (blocks - 1)) * squares / count ** 2;
  if (variance === 0) return { estimate, interval: null, blocks };
  const degrees = blocks - 1;
  const z = critical;
  const student = z + (z ** 3 + z) / (4 * degrees)
    + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * degrees ** 2);
  const margin = student * Math.sqrt(variance);
  return { estimate, interval: [estimate - margin, estimate + margin], blocks };
}

function comparison(values, reference) {
  const differences = values.map((value, index) => value === null ? null : value - reference[index]);
  const estimate = intervalFor(differences, ADJUSTED_Z);
  const [lower, upper] = estimate.interval ?? [-Infinity, Infinity];
  const status = lower > PRACTICAL_MARGIN ? "superior" : upper < -PRACTICAL_MARGIN ? "inferior"
    : lower >= -PRACTICAL_MARGIN && upper <= PRACTICAL_MARGIN ? "equivalent" : "inconclusive";
  return { ...estimate, status };
}

function meanByContest(runs) {
  return runs[0].perContest.map((value, index) =>
    value === null ? null : mean(runs.map((run) => run.perContest[index])));
}

function summarize(runs, references) {
  const perContest = meanByContest(runs);
  const observed = perContest.filter(Number.isFinite);
  const hitCounts = runs[0].totals.map((_, hits) => mean(runs.map((run) => run.totals[hits])));
  const known = (key) => mean(runs.map((run) => run[key]));
  const games = hitCounts.reduce((sum, hits) => sum + hits, 0);
  const missingCosts = known("missingCosts");
  const missingPrizes = known("missingPrizes");
  const knownCostCents = known("costCents");
  const knownPrizeCents = known("prizeCents");
  const costCents = missingCosts ? null : knownCostCents;
  const prizeCents = missingPrizes ? null : knownPrizeCents;
  const netCents = costCents === null || prizeCents === null ? null : prizeCents - costCents;
  return {
    contests: observed.length,
    games,
    meanHits: mean(observed),
    meanHitsInterval: intervalFor(perContest).interval,
    hits: Object.fromEntries(PRIZE_HITS.map((hits) => [hits, hitCounts[hits]])),
    hitCounts,
    longestLosingStreak: known("longestLosingStreak"),
    financial: {
      costCents, prizeCents, netCents, roi: costCents && netCents !== null ? netCents / costCents : null,
      knownCostCents, knownPrizeCents, missingCosts, missingPrizes,
      historicalCostGames: known("historicalCostGames"), scenarioCostGames: known("scenarioCostGames"),
      officialPrizeGames: known("officialPrizeGames"), zeroPrizeGames: known("losingGames"),
    },
    comparisons: references ? Object.fromEntries(Object.entries(references).map(([key, reference]) =>
      [key, comparison(perContest, reference)])) : null,
    ...(runs.length > 1 ? { seedMeanHits: runs.map((run) => mean(run.perContest.filter(Number.isFinite))) } : {}),
  };
}

function portfolio() {
  return { all: makeResults(), conditional: makeResults() };
}

function stage(randomSeeds) {
  return {
    strategy: portfolio(),
    full: randomSeeds.map(portfolio),
    restricted: randomSeeds.map(portfolio),
  };
}

function evaluateContest(section, masks, contest, actualMask, isEligible, money, options) {
  function add(portfolioRows, picks) {
    addContest(portfolioRows.all, picks, actualMask, money);
    if (isEligible) addContest(portfolioRows.conditional, picks, actualMask, money);
    else portfolioRows.conditional.perContest.push(null);
  }
  add(section.strategy, masks);
  // As duas referências usam carteiras distintas de mesmo tamanho e custo.
  for (const [index, seed] of options.randomSeeds.entries()) {
    add(section.full[index], sampleMasks(options.gamesPerDraw, mixSeed(seed, contest, 1), sampleFullMask));
    add(section.restricted[index], sampleMasks(options.gamesPerDraw, mixSeed(seed, contest, 2)));
  }
}

function summarizeStage(section) {
  function report(group) {
    const full = section.full.map((run) => run[group]);
    const restricted = section.restricted.map((run) => run[group]);
    const references = { full: meanByContest(full), restricted: meanByContest(restricted) };
    return [summarize([section.strategy[group]], references), summarize(full), summarize(restricted)];
  }
  const conditional = report("conditional");
  return report("all").map((row, index) => ({ ...row, conditional: conditional[index] }));
}

function withEmphasis(weights, factors) {
  const scaled = Object.fromEntries(Object.entries(weights).map(([key, value]) => [key, value * (factors[key] ?? 1)]));
  const total = Object.values(scaled).reduce((sum, value) => sum + value, 0);
  return Object.fromEntries(Object.entries(scaled).map(([key, value]) => [key, 100 * value / total]));
}

function trainingWeights(overrides) {
  const weights = { ...DEFAULT_ADHERENCE_WEIGHTS, ...overrides };
  if (Object.entries(weights).some(([key, value]) =>
    !Object.hasOwn(DEFAULT_ADHERENCE_WEIGHTS, key) || !Number.isFinite(value) || value < 0)
      || !Object.values(weights).some((value) => value > 0)) {
    throw new Error("Informe pesos não negativos com ao menos um critério ativo.");
  }
  return withEmphasis(weights, {});
}

function calibrationProfiles(weights) {
  return [
    { id: "default", label: "Pesos de partida", weights },
    { id: "repeat-heavy", label: "Mais peso para repetição", weights: withEmphasis(weights, { repetition: 1.5 }) },
    { id: "frequency-heavy", label: "Mais peso para frequência", weights: withEmphasis(weights, { frequency: 1.75 }) },
    { id: "pattern-heavy", label: "Mais peso para padrões", weights: withEmphasis(weights, { frequency: 0.4, repetition: 0.8 }) },
  ];
}

function period(draws, from, to) {
  return {
    count: to - from, firstContest: draws[from]?.contest, lastContest: draws[to - 1]?.contest,
    firstDate: draws[from]?.date, lastDate: draws[to - 1]?.date,
  };
}

function optionInteger(value, fallback, minimum, maximum) {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) throw new Error("Configuração de backtest inválida.");
  return number;
}

function validateDraws(draws) {
  const sorted = [...draws].sort((first, second) => first.contest - second.contest);
  for (const [index, draw] of sorted.entries()) {
    if (!Number.isSafeInteger(draw.contest) || draw.contest < 1 || !Array.isArray(draw.numbers)
        || draw.numbers.length !== DRAW_SIZE || new Set(draw.numbers).size !== DRAW_SIZE
        || draw.numbers.some((number) => !Number.isInteger(number) || number < 1 || number > TOTAL_NUMBERS)) {
      throw new Error("O histórico contém um concurso inválido.");
    }
    if (index && sorted[index - 1].contest + 1 !== draw.contest) {
      throw new Error("O histórico contém concursos duplicados ou ausentes.");
    }
  }
  return sorted;
}

function historyFromChronology(draws) {
  const sums = Object.fromEntries(Array.from({ length: CORE_SUM_MAX - CORE_SUM_MIN + 1 }, (_, index) =>
    [CORE_SUM_MIN + index, 0]));
  let totalSum = 0;
  let eligibleSum = 0;
  let eligible = 0;
  let lastEligible = -1;
  let firstEligible = -1;
  let gap = 0;
  let longestGap = 0;
  for (const [index, draw] of draws.entries()) {
    const sum = adherenceMaskSum(numbersToMask(draw.numbers));
    totalSum += sum;
    if (sum >= CORE_SUM_MIN && sum <= CORE_SUM_MAX) {
      sums[sum] += 1;
      eligible += 1;
      eligibleSum += sum;
      if (firstEligible === -1) firstEligible = index;
      lastEligible = index;
      gap = 0;
    } else {
      gap += 1;
      longestGap = Math.max(longestGap, gap);
    }
  }
  return {
    contests: draws.length,
    eligible,
    rate: draws.length ? eligible / draws.length : null,
    meanInterval: eligible > 1 ? (lastEligible - firstEligible) / (eligible - 1) : null,
    longestGap,
    sinceLast: gap,
    lastEligibleContest: draws[lastEligible]?.contest ?? null,
    averageSum: draws.length ? totalSum / draws.length : null,
    conditionalAverageSum: eligible ? eligibleSum / eligible : null,
    sums,
  };
}

export function summarizeStrategyCHistory(draws) {
  return historyFromChronology([...draws].sort((first, second) => first.contest - second.contest));
}

/**
 * Avaliação cronológica da Estratégia C por amostra de candidatas em cada concurso.
 * O sorteio alvo é usado exclusivamente para avaliar jogos selecionados com o histórico anterior.
 */
export function runAdherenceBacktest(draws, {
  window = "full", samples = 128, seeds = 16, gamesPerDraw = 1, weights = DEFAULT_ADHERENCE_WEIGHTS, factors,
  costs, payouts, costCents, trainingSize = 180, validationSize = 200, seed = BASE_SEED, onProgress,
} = {}) {
  const chronology = validateDraws(draws);
  const requested = window === "full" ? Infinity : Number(window);
  if (requested !== Infinity && !BACKTEST_WINDOWS.includes(requested)) throw new Error("Janela de backtest inválida.");
  const sampleCount = optionInteger(samples, 128, 1, 1024);
  const gameCount = optionInteger(gamesPerDraw, 1, 1, Math.min(50, sampleCount));
  const seedCount = optionInteger(seeds, 16, 2, 64);
  const initial = optionInteger(trainingSize, 180, 20, 1000);
  const validationLimit = optionInteger(validationSize, 200, 1, 1000);
  const usedSeed = optionInteger(seed, BASE_SEED, 0, 0xffffffff);
  const available = chronology.length - initial;
  if (available < 2) throw new Error("Histórico insuficiente para separar treinamento, validação e teste.");
  const validationCount = Math.min(validationLimit, Math.max(1, Math.floor(available / 3)));
  const testCount = Math.min(requested, available - validationCount);
  const testStart = chronology.length - testCount;
  const validationStart = testStart - validationCount;
  const trainingStart = Math.max(Math.min(60, Math.floor(validationStart / 2)), validationStart - initial);
  const randomSeeds = Array.from({ length: seedCount }, (_, index) => mixSeed(usedSeed, 0, index + 1));
  const options = { gamesPerDraw: gameCount, factors, costs, payouts, costCents, randomSeeds };
  const base = trainingWeights(weights);
  const profiles = calibrationProfiles(base);
  const trainingScores = profiles.map(() => 0);
  const validation = stage(randomSeeds);
  const finalTest = stage(randomSeeds);
  const validationDifferences = [];
  const frequencyCounts = new Uint32Array(TOTAL_NUMBERS);
  const recentCounts = new Uint32Array(TOTAL_NUMBERS);
  const lineCounts = new Uint32Array(ADHERENCE_LINE_SHAPE_COUNT);
  const conditionalFrequencyCounts = new Uint32Array(TOTAL_NUMBERS);
  const conditionalRecentCounts = new Uint32Array(TOTAL_NUMBERS);
  const conditionalLineCounts = new Uint32Array(ADHERENCE_LINE_SHAPE_COUNT);
  const conditionalRepeatCounts = new Uint32Array(DRAW_SIZE + 1);
  const conditionalDistributions = createAdherenceConditionalDistributions();
  const eligibleDraws = new Uint8Array(chronology.length);
  let conditionalDrawCount = 0;
  let conditionalRecentCount = 0;
  let previousMask = 0;
  const recentWindow = 100;
  let selected = 0;
  let accepted = false;
  let validationEvidence;
  const totalEvaluations = chronology.length - trainingStart;
  const progress = (phase, done) => onProgress?.({ phase, completed: done, total: totalEvaluations });

  progress("training", 0);
  chronology.forEach((draw, index) => {
    const actual = numbersToMask(draw.numbers);
    const sum = adherenceMaskSum(actual);
    const isEligible = sum >= CORE_SUM_MIN && sum <= CORE_SUM_MAX;
    eligibleDraws[index] = isEligible;
    const phase = index < validationStart ? "training" : index < testStart ? "validation" : "test";
    if (index === validationStart) {
      for (let profile = 1; profile < profiles.length; profile += 1) {
        if (trainingScores[profile] > trainingScores[selected]) selected = profile;
      }
    }
    if (index === testStart) {
      validationEvidence = intervalFor(validationDifferences);
      accepted = selected !== 0 && (validationEvidence.interval?.[0] ?? -Infinity) > PRACTICAL_MARGIN;
    }
    if (index >= trainingStart) {
      const masks = sampleMasks(sampleCount, mixSeed(usedSeed, draw.contest, 0));
      const context = { previousMask, frequencyCounts, recentCounts, lineCounts, drawCount: index,
        recentCount: Math.min(recentWindow, index), conditionalFrequencyCounts, conditionalRecentCounts,
        conditionalLineCounts, conditionalRepeatCounts, conditionalDistributions, conditionalDrawCount, conditionalRecentCount };
      if (phase === "training") {
        for (const [profile, { weights: fitWeights }] of profiles.entries()) {
          const picks = rankSample(masks, rater(context, fitWeights, factors), gameCount);
          trainingScores[profile] += picks.reduce((sum, mask) => sum + popcount(mask & actual), 0) / gameCount;
        }
      } else {
        const params = accepted ? profiles[selected].weights : base;
        const ranked = rankSample(masks, rater(context, params, factors), gameCount);
        if (phase === "validation") {
          const fitted = selected ? rankSample(masks, rater(context, profiles[selected].weights, factors), gameCount) : ranked;
          const fitHits = fitted.reduce((sum, mask) => sum + popcount(mask & actual), 0);
          const baseHits = ranked.reduce((sum, mask) => sum + popcount(mask & actual), 0);
          validationDifferences.push((fitHits - baseHits) / gameCount);
        }
        evaluateContest(phase === "validation" ? validation : finalTest, ranked, draw.contest, actual, isEligible,
          moneyFor(draw, options), options);
      }
      if ((index - trainingStart + 1) % 25 === 0) progress(phase, index - trainingStart + 1);
    }
    // As contagens e o sorteio anterior só mudam depois de julgar o concurso alvo.
    for (const number of draw.numbers) {
      frequencyCounts[number - 1] += 1;
      recentCounts[number - 1] += 1;
      if (isEligible) {
        conditionalFrequencyCounts[number - 1] += 1;
        conditionalRecentCounts[number - 1] += 1;
      }
    }
    if (index >= recentWindow) {
      const leaving = index - recentWindow;
      for (const number of chronology[leaving].numbers) {
        recentCounts[number - 1] -= 1;
        if (eligibleDraws[leaving]) conditionalRecentCounts[number - 1] -= 1;
      }
      if (eligibleDraws[leaving]) conditionalRecentCount -= 1;
    }
    updateAdherenceLineCounts(actual, lineCounts);
    if (isEligible) {
      conditionalDrawCount += 1;
      conditionalRecentCount += 1;
      updateAdherenceLineCounts(actual, conditionalLineCounts);
      updateAdherenceConditionalDistributions(actual, conditionalDistributions);
      if (index) conditionalRepeatCounts[popcount(actual & previousMask)] += 1;
    }
    previousMask = actual;
  });
  progress("test", totalEvaluations);

  const validationSummary = summarizeStage(validation);
  const testSummary = summarizeStage(finalTest);
  return {
    version: BACKTEST_VERSION,
    engineVersion: ADHERENCE_VERSION,
    history: historyFromChronology(chronology),
    config: { window: requested === Infinity ? "full" : requested, samples: sampleCount, seed: usedSeed,
      seeds: seedCount, randomSeeds, gamesPerDraw: gameCount, trainingSize: initial, validationSize: validationLimit, recentWindow,
      practicalMargin: PRACTICAL_MARGIN, blockSize: BLOCK_SIZE, adjustedComparisons: 24, mode: "sampled-c" },
    periods: { warmup: period(chronology, 0, trainingStart), training: period(chronology, trainingStart, validationStart),
      validation: period(chronology, validationStart, testStart), test: period(chronology, testStart, chronology.length) },
    fair: { meanHits: DRAW_SIZE ** 2 / TOTAL_NUMBERS, jackpotProbability: 1 / POSSIBLE_GAMES,
      universe: POSSIBLE_GAMES, coreUniverse: CORE_COMBINATIONS, coreIncidence: CORE_COMBINATIONS / POSSIBLE_GAMES,
      portfolioJackpotProbability: gameCount / POSSIBLE_GAMES,
      portfolioJackpotProbabilityConditional: gameCount / CORE_COMBINATIONS,
      prizeProbability: PRIZE_HITS.reduce((sum, hits) => sum + combinationCount(DRAW_SIZE, hits)
          * combinationCount(TOTAL_NUMBERS - DRAW_SIZE, DRAW_SIZE - hits), 0) / POSSIBLE_GAMES },
    calibration: { proposed: profiles[selected].id, applied: accepted ? profiles[selected].id : "default",
      accepted, validation: validationEvidence, profiles: profiles.map((profile, index) => ({
        ...profile, meanTrainingHits: trainingScores[index] / (validationStart - trainingStart),
      })) },
    strategies: STRATEGIES.map((strategy, index) => ({
      ...strategy, validation: validationSummary[index], test: testSummary[index],
    })),
  };
}
