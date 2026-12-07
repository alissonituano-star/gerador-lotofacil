import { combinationCount, DRAW_SIZE, POSSIBLE_GAMES, TOTAL_NUMBERS } from "./lottery-math.js?v=13";

export const ADHERENCE_VERSION = "nucleo-c-1";
export const CORE_SUM_MIN = 190;
export const CORE_SUM_MAX = 200;
const CORE_SUM_ORDER = [195, 194, 196, 193, 197, 192, 198, 191, 199, 190, 200];
export const DEFAULT_PRIORITY_FACTORS = Object.freeze([1, 0.9, 0.75]);
export const ADHERENCE_CRITERIA = Object.freeze([
  { key: "repetition", label: "Repetição do último concurso", weight: 20, preferred: [9, 8, 10] },
  { key: "odd", label: "Ímpares e pares", weight: 15, preferred: [8, 7, 9] },
  { key: "sum", label: "Soma das dezenas", weight: 15, preferred: CORE_SUM_ORDER },
  { key: "primes", label: "Primos", weight: 10, preferred: [5, 6] },
  { key: "frame", label: "Moldura e miolo", weight: 10, preferred: [10, 9, 11] },
  { key: "frequency", label: "Frequência histórica", weight: 10, preferred: [] },
  { key: "fibonacci", label: "Fibonacci", weight: 5, preferred: [4, 5, 3] },
  { key: "multiples", label: "Múltiplos de três", weight: 5, preferred: [5, 4, 6] },
  { key: "consecutive", label: "Maior sequência consecutiva", weight: 5, preferred: [4, 5, 6] },
  { key: "lines", label: "Linhas e colunas", weight: 5, preferred: [] },
]);
export const DEFAULT_ADHERENCE_WEIGHTS = Object.freeze(Object.fromEntries(ADHERENCE_CRITERIA.map(({ key, weight }) => [key, weight])));

const NUMBERS = Array.from({ length: TOTAL_NUMBERS }, (_, index) => index + 1);
const MAX_GAME_SUM = NUMBERS.slice(-DRAW_SIZE).reduce((total, number) => total + number, 0);
const ALL_BITS = (1 << TOTAL_NUMBERS) - 1;
const FIRST_GAME = (1 << DRAW_SIZE) - 1;
const WINDOWS = [500, 200, 100, 50, 25, 10];
const SHAPE_LANES = 0x7fff;
const GROUPS = ["odd", "sum", "primes", "frame", "fibonacci", "multiples", "consecutive", "lines"];
const REPEAT_FLAG = 1 << GROUPS.length;
const CORRELATION_KEYS = ["repetition", ...GROUPS.slice(0, -1), "rowSpread", "columnSpread"];
const MASK_PRIMES = numbersToMask([2, 3, 5, 7, 11, 13, 17, 19, 23]);
const MASK_FRAME = numbersToMask([1, 2, 3, 4, 5, 6, 10, 11, 15, 16, 20, 21, 22, 23, 24, 25]);
const MASK_FIBONACCI = numbersToMask([1, 2, 3, 5, 8, 13, 21]);
const MASK_MULTIPLES = numbersToMask([3, 6, 9, 12, 15, 18, 21, 24]);
const MASK_ODD = numbersToMask(NUMBERS.filter((number) => number % 2));
const CRITERION_BY_KEY = new Map(ADHERENCE_CRITERIA.map((item) => [item.key, item]));

export function numbersToMask(numbers) {
  let mask = 0;
  for (const number of numbers) mask |= 1 << (number - 1);
  return mask;
}

export function maskToNumbers(mask) {
  const numbers = [];
  while (mask) {
    const bit = mask & -mask;
    numbers.push(32 - Math.clz32(bit));
    mask ^= bit;
  }
  return numbers;
}

export function countAdherenceBits(mask) {
  mask -= (mask >>> 1) & 0x55555555;
  mask = (mask & 0x33333333) + ((mask >>> 2) & 0x33333333);
  return (Math.imul((mask + (mask >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24);
}

function nextMask(mask) {
  const low = mask & -mask;
  const next = mask + low;
  return next | (((next ^ mask) >>> 2) >>> (31 - Math.clz32(low)));
}

export function adherenceRandom(seed) {
  let current = (Number(seed) >>> 0) || 0x9e3779b9;
  return () => {
    current ^= current << 13;
    current ^= current >>> 17;
    current ^= current << 5;
    return (current >>> 0) / 0x100000000;
  };
}

function tieHash(mask, seed) {
  let value = mask ^ seed;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) >>> 0;
}

function makeBlockSums(values, start, size) {
  const sums = new Float64Array(1 << size);
  for (let mask = 1; mask < sums.length; mask += 1) {
    const bit = mask & -mask;
    sums[mask] = sums[mask ^ bit] + values[start + 31 - Math.clz32(bit)];
  }
  return sums;
}

const SUM_LOW = makeBlockSums(NUMBERS, 0, 13);
const SUM_HIGH = makeBlockSums(NUMBERS, 13, 12);
const exactSums = (() => {
  const bySize = Array.from({ length: DRAW_SIZE + 1 }, () => new Uint32Array(MAX_GAME_SUM + 1));
  bySize[0][0] = 1;
  for (const number of NUMBERS) {
    for (let size = Math.min(DRAW_SIZE, number); size > 0; size -= 1) {
      for (let sum = number; sum <= MAX_GAME_SUM; sum += 1) bySize[size][sum] += bySize[size - 1][sum - number];
    }
  }
  return bySize[DRAW_SIZE];
})();
export const CORE_COMBINATIONS = exactSums.slice(CORE_SUM_MIN, CORE_SUM_MAX + 1).reduce((total, count) => total + count, 0);

export function adherenceMaskSum(mask) {
  return SUM_LOW[mask & 8191] + SUM_HIGH[mask >>> 13];
}

function inCoreSum(sum) {
  return sum >= CORE_SUM_MIN && sum <= CORE_SUM_MAX;
}

export function isStrategyCMask(mask) {
  return Number.isSafeInteger(mask) && mask > 0 && mask <= ALL_BITS
    && countAdherenceBits(mask) === DRAW_SIZE && inCoreSum(adherenceMaskSum(mask));
}

export function isStrategyCCombination(numbers) {
  return Array.isArray(numbers) && numbers.length === DRAW_SIZE && new Set(numbers).size === DRAW_SIZE
    && numbers.every((number) => Number.isInteger(number) && number >= 1 && number <= TOTAL_NUMBERS)
    && inCoreSum(numbers.reduce((total, number) => total + number, 0));
}

export function sampleStrategyCMask(random) {
  return theoretical().masks[Math.floor(random() * CORE_COMBINATIONS)];
}
const rowPopulation = Uint8Array.from({ length: 32 }, (_, mask) => countAdherenceBits(mask));
const columnLanes = Uint16Array.from({ length: 32 }, (_, mask) => {
  let packed = 0;
  for (let lane = 0; lane < 5; lane += 1) packed |= ((mask >>> lane) & 1) << (lane * 3);
  return packed;
});

function unpackLanes(packed) {
  return Array.from({ length: 5 }, (_, lane) => (packed >>> (lane * 3)) & 7);
}

function shapeTable() {
  const classes = new Uint8Array(SHAPE_LANES + 1);
  const distributions = [];
  const ids = new Map();
  for (let packed = 0; packed <= SHAPE_LANES; packed += 1) {
    const loads = unpackLanes(packed);
    if (Math.max(...loads) > 5 || loads.reduce((total, load) => total + load, 0) !== DRAW_SIZE) continue;
    loads.sort((a, b) => b - a);
    const key = loads.join("–");
    if (!ids.has(key)) {
      ids.set(key, distributions.length);
      distributions.push({ loads, count: 0 });
    }
    classes[packed] = ids.get(key);
    // For each ordered row loading, choose each row's marked positions independently.
    distributions[classes[packed]].count += loads.reduce((product, load) => product * combinationCount(5, load), 1);
  }
  return { classes, distributions };
}

const SHAPES = shapeTable();
export const ADHERENCE_LINE_SHAPE_COUNT = SHAPES.distributions.length;
const preferredShapeIds = SHAPES.distributions.map(({ count }, id) => ({ count, id }))
  .sort((a, b) => b.count - a.count || a.id - b.id).slice(0, 3).map(({ id }) => id);

function measureMask(mask, out) {
  out.odd = countAdherenceBits(mask & MASK_ODD);
  out.sum = adherenceMaskSum(mask);
  out.primes = countAdherenceBits(mask & MASK_PRIMES);
  out.frame = countAdherenceBits(mask & MASK_FRAME);
  out.fibonacci = countAdherenceBits(mask & MASK_FIBONACCI);
  out.multiples = countAdherenceBits(mask & MASK_MULTIPLES);
  let joined = mask;
  let consecutive = 0;
  while (joined) {
    consecutive += 1;
    joined &= joined >>> 1;
  }
  out.consecutive = consecutive;
  const a = mask & 31;
  const b = (mask >>> 5) & 31;
  const c = (mask >>> 10) & 31;
  const d = (mask >>> 15) & 31;
  const e = mask >>> 20;
  out.rows = rowPopulation[a] | (rowPopulation[b] << 3) | (rowPopulation[c] << 6)
    | (rowPopulation[d] << 9) | (rowPopulation[e] << 12);
  out.columns = columnLanes[a] + columnLanes[b] + columnLanes[c] + columnLanes[d] + columnLanes[e];
  out.rowClass = SHAPES.classes[out.rows];
  out.columnClass = SHAPES.classes[out.columns];
  return out;
}

export function updateAdherenceLineCounts(mask, counts) {
  const { rowClass, columnClass } = measureMask(mask, {});
  counts[rowClass] += 1;
  counts[columnClass] += 1;
}

// One bit per structural criterion indicates membership of its preferred group.
const preferredFlags = GROUPS.slice(0, -1).map((key, bit) => {
  const flags = new Uint16Array(key === "sum" ? MAX_GAME_SUM + 1 : 16);
  const preferred = key === "sum" ? CORE_SUM_ORDER.slice(0, 3) : CRITERION_BY_KEY.get(key).preferred;
  for (const value of preferred) flags[value] = 1 << bit;
  return flags;
});
const shapeFlags = Uint16Array.from(SHAPES.distributions, (_, id) => preferredShapeIds.includes(id) ? 128 : 0);
const repetitionFlags = Uint16Array.from({ length: DRAW_SIZE + 1 }, (_, value) => [9, 8, 10].includes(value) ? REPEAT_FLAG : 0);

function structureFlags(value) {
  return preferredFlags[0][value.odd] | preferredFlags[1][value.sum] | preferredFlags[2][value.primes]
    | preferredFlags[3][value.frame] | preferredFlags[4][value.fibonacci] | preferredFlags[5][value.multiples]
    | preferredFlags[6][value.consecutive] | (shapeFlags[value.rowClass] & shapeFlags[value.columnClass]);
}

let cachedTheory;

function reportProgress(onProgress, phase, done, total = POSSIBLE_GAMES) {
  onProgress?.({ phase, done, total });
}

function makeDistributions() {
  return Object.fromEntries([...GROUPS.slice(0, -1), "repetition"].map((key) =>
    [key, new Uint32Array(key === "sum" ? MAX_GAME_SUM + 1 : 16)]));
}

function addIndicators(distributions, value) {
  distributions.odd[value.odd] += 1;
  distributions.sum[value.sum] += 1;
  distributions.primes[value.primes] += 1;
  distributions.frame[value.frame] += 1;
  distributions.fibonacci[value.fibonacci] += 1;
  distributions.multiples[value.multiples] += 1;
  distributions.consecutive[value.consecutive] += 1;
}

function theoretical(onProgress) {
  if (cachedTheory) return cachedTheory;
  const distributions = makeDistributions();
  distributions.repetition = Uint32Array.from({ length: DRAW_SIZE + 1 }, (_, hits) =>
    combinationCount(DRAW_SIZE, hits) * combinationCount(TOTAL_NUMBERS - DRAW_SIZE, DRAW_SIZE - hits));
  distributions.lines = Uint32Array.from(SHAPES.distributions, ({ count }) => count);
  const conditioned = makeDistributions();
  const rowCounts = new Uint32Array(SHAPES.distributions.length);
  const columnCounts = new Uint32Array(SHAPES.distributions.length);
  const conditionalFrequency = new Uint32Array(TOTAL_NUMBERS);
  const masks = new Uint32Array(CORE_COMBINATIONS);
  const joint = new Uint32Array(REPEAT_FLAG);
  const value = {};
  let checked = 0;
  let included = 0;
  reportProgress(onProgress, "theory", checked);
  for (let mask = FIRST_GAME; mask <= ALL_BITS; mask = nextMask(mask)) {
    measureMask(mask, value);
    addIndicators(distributions, value);
    if (inCoreSum(value.sum)) {
      addIndicators(conditioned, value);
      rowCounts[value.rowClass] += 1;
      columnCounts[value.columnClass] += 1;
      joint[structureFlags(value)] += 1;
      masks[included] = mask;
      included += 1;
      let digits = mask;
      while (digits) {
        const bit = digits & -digits;
        conditionalFrequency[31 - Math.clz32(bit)] += 1;
        digits ^= bit;
      }
    }
    checked += 1;
    if ((checked & 0x7ffff) === 0) reportProgress(onProgress, "theory", checked);
  }
  if (checked !== POSSIBLE_GAMES || included !== CORE_COMBINATIONS
      || distributions.sum.some((count, sum) => count !== exactSums[sum])) {
    throw new Error("A enumeração do Núcleo Estatístico não confere com o cálculo combinatório.");
  }
  conditioned.lines = Uint32Array.from(rowCounts, (count, id) => count + columnCounts[id]);
  reportProgress(onProgress, "theory", checked);
  const marginal = GROUPS.map((_, bit) => joint.reduce((total, count, flags) => total + ((flags & (1 << bit)) ? count : 0), 0));
  const overlaps = [];
  for (let first = 0; first < GROUPS.length; first += 1) {
    for (let second = first + 1; second < GROUPS.length; second += 1) {
      const bits = (1 << first) | (1 << second);
      const count = joint.reduce((total, value, flags) => total + ((flags & bits) === bits ? value : 0), 0);
      const product = marginal[first] * marginal[second] / CORE_COMBINATIONS;
      const maximum = Math.min(marginal[first], marginal[second]);
      if (count > product && maximum > product) {
        overlaps.push({ first: GROUPS[first], second: GROUPS[second], bits, count,
          fraction: count / CORE_COMBINATIONS, independentFraction: product / CORE_COMBINATIONS,
          excess: (count - product) / (maximum - product) });
      }
    }
  }
  cachedTheory = { distributions, conditioned, joint, overlaps, masks, conditionalFrequency, rowCounts, columnCounts };
  return cachedTheory;
}

function priorityCurve(counts, preferred, factors) {
  const maximum = Math.max(...counts);
  const tail = factors.at(-1) * 0.8;
  const curve = Float64Array.from(counts, (count) => maximum ? tail * count / maximum : 0);
  preferred.forEach((value, index) => { curve[value] = factors[index]; });
  return curve;
}

function lineCurve(totals, conditionalTotals, factors) {
  const catalog = theoretical().conditioned.lines;
  const observed = totals?.reduce((sum, count) => sum + count, 0) ?? 0;
  const conditionalObserved = conditionalTotals?.reduce((sum, count) => sum + count, 0) ?? 0;
  const mixed = Float64Array.from(catalog, (count, id) => {
    const expected = count / (CORE_COMBINATIONS * 2);
    const general = ((totals?.[id] ?? 0) + 50 * expected) / (observed + 50);
    const conditional = ((conditionalTotals?.[id] ?? 0) + 50 * expected) / (conditionalObserved + 50);
    return expected * 0.5 + general * 0.15 + conditional * 0.35;
  });
  const ordered = [...mixed.keys()].sort((a, b) => mixed[b] - mixed[a] || a - b).slice(0, 3);
  return priorityCurve(mixed, ordered, factors);
}

function checkedWeights(weights, previousMask) {
  const result = {};
  for (const { key } of ADHERENCE_CRITERIA) {
    const value = weights[key] ?? 0;
    if (!Number.isFinite(value) || value < 0 || value > 100) throw new RangeError(`Peso inválido: ${key}.`);
    result[key] = key === "repetition" && !previousMask ? 0 : value;
  }
  if (!Object.values(result).some(Boolean)) throw new RangeError("Informe pelo menos um peso disponível.");
  return result;
}

function countAt(counts, index) {
  return counts?.[index + Number(counts?.length === 26)] ?? 0;
}

function frequencyValues({ frequencyCounts, recentCounts, drawCount, recentCount, frequencyMix,
  conditionalFrequencyCounts, conditionalDrawCount, conditionalRecentCounts, conditionalRecentCount }) {
  const exact = theoretical().conditionalFrequency;
  return Float64Array.from(NUMBERS, (_, index) => {
    const historical = (countAt(frequencyCounts, index) + 12) / (drawCount + 20);
    const recent = (countAt(recentCounts, index) + 20 * historical) / (recentCount + 20);
    const fairCore = exact[index] / CORE_COMBINATIONS;
    const conditional = (countAt(conditionalFrequencyCounts, index) + 30 * fairCore) / (conditionalDrawCount + 30);
    const currentCore = (countAt(conditionalRecentCounts, index) + 30 * conditional) / (conditionalRecentCount + 30);
    const general = historical * (1 - frequencyMix) + recent * frequencyMix;
    const core = conditional * (1 - frequencyMix) + currentCore * frequencyMix;
    return conditionalDrawCount ? general * 0.45 + core * 0.55 : general;
  });
}

function usedFrequency(mask, values) {
  let total = 0;
  while (mask) {
    const bit = mask & -mask;
    total += values[31 - Math.clz32(bit)];
    mask ^= bit;
  }
  return total;
}

function buildPenalty(weights, overlaps) {
  const terms = overlaps.filter(({ first, second, excess }) => weights[first] && weights[second] && excess >= 0.03)
    .map(({ first, second, bits, excess }) => ({ bits, cost: Math.min(weights[first], weights[second]) * excess * 0.25 }));
  return Float64Array.from({ length: REPEAT_FLAG }, (_, flags) => terms.reduce((total, { bits, cost }) =>
    total + ((flags & bits) === bits ? cost : 0), 0));
}

export function makeAdherenceScorer({ previousMask = 0, frequencyCounts, recentCounts, drawCount = 0, recentCount = 0,
  weights = DEFAULT_ADHERENCE_WEIGHTS, factors = DEFAULT_PRIORITY_FACTORS, frequencyMix = 0.25,
  lineCounts, conditionalFrequencyCounts, conditionalDrawCount = 0, conditionalRecentCounts, conditionalRecentCount = 0,
  conditionalRepeatCounts, conditionalLineCounts, conditionalDistributions, onProgress, fast = false } = {}) {
  if (!Array.isArray(factors) || factors.length !== 3 || factors.some((value) => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new RangeError("Informe três fatores entre zero e um.");
  }
  if (!Number.isFinite(frequencyMix) || frequencyMix < 0 || frequencyMix > 1) throw new RangeError("Mistura de frequências inválida.");
  const active = checkedWeights(weights, previousMask);
  const maximum = Object.values(active).reduce((total, value) => total + value, 0);
  const { distributions, conditioned, overlaps } = theoretical(onProgress);
  const curves = Object.fromEntries(ADHERENCE_CRITERIA.filter(({ key }) => !["frequency", "lines", "sum"].includes(key))
    .map(({ key, preferred }) => {
      const repetition = key === "repetition";
      const reference = repetition ? distributions.repetition : conditioned[key];
      const observed = repetition ? conditionalRepeatCounts : conditionalDistributions?.[key];
      const size = observed?.reduce((total, count) => total + count, 0) ?? 0;
      const denominator = repetition ? POSSIBLE_GAMES : CORE_COMBINATIONS;
      const counts = size ? Float64Array.from(reference, (count, index) => count / denominator * 0.6
        + ((observed[index] ?? 0) + 25 * count / denominator) / (size + 25) * 0.4) : reference;
      return [key, priorityCurve(counts, preferred, factors)];
    }));
  const centralCount = conditioned.sum[195];
  curves.sum = Float64Array.from(conditioned.sum, (amount) => amount / centralCount);
  curves.lines = lineCurve(lineCounts, conditionalLineCounts, factors);
  const weighted = Object.fromEntries(Object.entries(curves).map(([key, curve]) => [key,
    Float64Array.from(curve, (factor) => factor * active[key])]));
  const penalty = buildPenalty(active, overlaps);
  const frequencies = frequencyValues({ frequencyCounts, recentCounts, drawCount, recentCount, frequencyMix,
    conditionalFrequencyCounts, conditionalDrawCount, conditionalRecentCounts, conditionalRecentCount });
  const ordered = [...frequencies].sort((a, b) => a - b);
  const minimumFrequency = ordered.slice(0, DRAW_SIZE).reduce((total, value) => total + value, 0);
  const maximumFrequency = ordered.slice(-DRAW_SIZE).reduce((total, value) => total + value, 0);
  const spread = maximumFrequency - minimumFrequency;
  const lowFrequency = fast ? makeBlockSums(frequencies, 0, 13) : null;
  const highFrequency = fast ? makeBlockSums(frequencies, 13, 12) : null;
  const value = {};

  function measure(mask) {
    measureMask(mask, value);
    value.repetition = previousMask ? countAdherenceBits(previousMask & mask) : 0;
    value.flags = structureFlags(value) | repetitionFlags[value.repetition];
    value.frequencySum = active.frequency ? (fast ? lowFrequency[mask & 8191] + highFrequency[mask >>> 13]
      : usedFrequency(mask, frequencies)) : 0;
    value.frequencyFactor = spread > 1e-10 ? Math.max(0, Math.min(1, (value.frequencySum - minimumFrequency) / spread)) : 0.5;
    return value;
  }

  function points() {
    const subtotal = weighted.repetition[value.repetition] + weighted.odd[value.odd] + weighted.sum[value.sum]
      + weighted.primes[value.primes] + weighted.frame[value.frame] + active.frequency * value.frequencyFactor
      + weighted.fibonacci[value.fibonacci] + weighted.multiples[value.multiples] + weighted.consecutive[value.consecutive]
      + (weighted.lines[value.rowClass] + weighted.lines[value.columnClass]) / 2;
    return Math.max(0, Math.min(100, (subtotal - penalty[value.flags & 255]) / maximum * 100));
  }

  function explain(mask) {
    if (!isStrategyCMask(mask)) throw new RangeError("O Núcleo Estatístico exige 15 dezenas distintas e soma de 190 a 200.");
    measure(mask);
    const rows = unpackLanes(value.rows);
    const columns = unpackLanes(value.columns);
    const indicators = {
      repetition: previousMask ? value.repetition : null, repeatedNumbers: maskToNumbers(mask & previousMask),
      absentNumbers: maskToNumbers(mask & ~previousMask), absentFromGame: maskToNumbers(previousMask & ~mask),
      odd: value.odd, even: DRAW_SIZE - value.odd, sum: value.sum, primes: value.primes,
      frame: value.frame, center: DRAW_SIZE - value.frame, frequency: usedFrequency(mask, frequencies) / DRAW_SIZE,
      fibonacci: value.fibonacci, multiples: value.multiples, consecutive: value.consecutive, rows, columns,
    };
    const criteria = ADHERENCE_CRITERIA.map(({ key, label, preferred }) => {
      const metric = value[key];
      const occurrence = key === "lines" ? (conditioned.lines[value.rowClass] + conditioned.lines[value.columnClass]) / 4
        : key === "repetition" ? null : conditioned[key]?.[metric];
      const factor = key === "frequency" ? value.frequencyFactor : key === "lines"
        ? (curves.lines[value.rowClass] + curves.lines[value.columnClass]) / 2 : curves[key][metric];
      return { key, label, value: key === "lines" ? { rows, columns } : indicators[key],
        points: active[key] * factor * 100 / maximum, weight: active[key] * 100 / maximum,
        preferred: key === "lines" ? Boolean(value.flags & 128) : preferred.includes(metric),
        frequency: occurrence == null ? null : occurrence / CORE_COMBINATIONS };
    });
    return { numbers: maskToNumbers(mask), score: Number(points().toFixed(4)), indicators, criteria,
      correlationAdjustment: penalty[value.flags & 255] * 100 / maximum, flags: value.flags };
  }

  return {
    measure,
    points,
    score(mask) {
      if (!isStrategyCMask(mask)) return -Infinity;
      measure(mask);
      return points();
    },
    explain,
  };
}

export function createAdherenceConditionalDistributions() {
  return makeDistributions();
}

export function updateAdherenceConditionalDistributions(mask, distributions) {
  const value = measureMask(mask, {});
  if (inCoreSum(value.sum)) addIndicators(distributions, value);
}

function summarizeFrequency(draws, countsByWindow, appearances, samplesByWindow, theoreticalCounts) {
  const sampleSize = draws.length;
  const length = Math.min(sampleSize, 25);
  const seriesLength = Math.min(12, Math.max(0, sampleSize - length + 1));
  return NUMBERS.map((number, index) => {
    let currentDelay = 0;
    let longestDelay = 0;
    let currentStreak = 0;
    let longestStreak = 0;
    let missed = 0;
    let present = 0;
    const history = appearances[index];
    for (let offset = 0; offset < sampleSize; offset += 1) {
      if (history[offset]) {
        if (currentStreak === offset) currentStreak += 1;
        present += 1;
        missed = 0;
        longestStreak = Math.max(longestStreak, present);
      } else {
        if (currentDelay === offset) currentDelay += 1;
        missed += 1;
        present = 0;
        longestDelay = Math.max(longestDelay, missed);
      }
    }
    const windows = [null, ...WINDOWS].map((window, position) => {
      const available = samplesByWindow[position];
      const count = countsByWindow[position][index];
      const fraction = available ? count / available : null;
      const expected = theoreticalCounts ? theoreticalCounts[index] / CORE_COMBINATIONS : 0.6;
      return { window, sampleSize: available, count, fraction, expected,
        deviation: fraction === null ? null : fraction - expected };
    });
    const trend = [];
    for (let offset = seriesLength - 1; offset >= 0; offset -= 1) {
      let total = 0;
      for (let cursor = offset; cursor < offset + length; cursor += 1) total += history[cursor];
      trend.push({ contest: draws[offset].contest, fraction: total / length });
    }
    return { number, windows, currentDelay, longestDelay, currentStreak, longestStreak,
      movingAverage: { window: length, fraction: trend.at(-1)?.fraction ?? null, series: trend } };
  });
}

function topCooccurrences(counts, sampleSize, size) {
  const rows = [];
  for (let index = 0; index < counts.length; index += 1) {
    const count = counts[index];
    if (!count) continue;
    const numbers = size === 2 ? [Math.floor(index / 25) + 1, index % 25 + 1]
      : [Math.floor(index / 625) + 1, Math.floor(index / 25) % 25 + 1, index % 25 + 1];
    rows.push({ numbers, count, fraction: count / sampleSize });
  }
  return rows.sort((a, b) => b.count - a.count).slice(0, 20);
}

function correlationPairs() {
  const pairs = [];
  for (let first = 0; first < CORRELATION_KEYS.length; first += 1) {
    for (let second = first + 1; second < CORRELATION_KEYS.length; second += 1) {
      pairs.push({ first: CORRELATION_KEYS[first], second: CORRELATION_KEYS[second], size: 0,
        x: 0, y: 0, xSquared: 0, ySquared: 0, product: 0 });
    }
  }
  return pairs;
}

function addCorrelations(pairs, value) {
  for (const pair of pairs) {
    const a = value[pair.first];
    const b = value[pair.second];
    if (a === null || b === null) continue;
    pair.size += 1;
    pair.x += a;
    pair.y += b;
    pair.xSquared += a * a;
    pair.ySquared += b * b;
    pair.product += a * b;
  }
}

function correlationsOf(pairs) {
  return pairs.map(({ first, second, size, x, y, xSquared, ySquared, product }) => {
    const denominator = Math.sqrt(Math.max(0, size * xSquared - x * x) * Math.max(0, size * ySquared - y * y));
    return { first, second, sampleSize: size, coefficient: denominator ? (size * product - x * y) / denominator : null };
  }).sort((a, b) => Math.abs(b.coefficient) - Math.abs(a.coefficient));
}

function createCohort(length) {
  return {
    draws: [], countsByWindow: Array.from({ length: WINDOWS.length + 1 }, () => new Uint32Array(TOTAL_NUMBERS)),
    samplesByWindow: new Uint32Array(WINDOWS.length + 1), appearances: NUMBERS.map(() => new Uint8Array(length)),
    pairs: new Uint32Array(25 ** 2), triples: new Uint32Array(25 ** 3), cooccurrenceWindows: new Map(),
    rowCounts: new Uint32Array(ADHERENCE_LINE_SHAPE_COUNT), columnCounts: new Uint32Array(ADHERENCE_LINE_SHAPE_COUNT),
    distributions: makeDistributions(), correlations: correlationPairs(), joint: new Uint32Array(REPEAT_FLAG * 2), adjacent: 0,
  };
}

function addToCohort(cohort, draw, mask, index, value) {
  const position = cohort.draws.length;
  cohort.draws.push(draw);
  const numbers = maskToNumbers(mask).map((number) => number - 1);
  cohort.samplesByWindow[0] += 1;
  const windows = [0];
  for (const [windowIndex, window] of WINDOWS.entries()) {
    if (index < window) {
      windows.push(windowIndex + 1);
      cohort.samplesByWindow[windowIndex + 1] += 1;
    }
  }
  for (const [first, number] of numbers.entries()) {
    cohort.appearances[number][position] = 1;
    for (const window of windows) cohort.countsByWindow[window][number] += 1;
    for (let second = first + 1; second < numbers.length; second += 1) {
      const pair = number * 25 + numbers[second];
      cohort.pairs[pair] += 1;
      for (let third = second + 1; third < numbers.length; third += 1) {
        cohort.triples[pair * 25 + numbers[third]] += 1;
      }
    }
  }
  cohort.rowCounts[value.rowClass] += 1;
  cohort.columnCounts[value.columnClass] += 1;
  addIndicators(cohort.distributions, value);
  if (value.repetition !== null) {
    cohort.adjacent += 1;
    cohort.distributions.repetition[value.repetition] += 1;
    cohort.joint[structureFlags(value) | repetitionFlags[value.repetition]] += 1;
  }
  addCorrelations(cohort.correlations, value);
}

function snapshotCooccurrences(cohort, window) {
  const sampleSize = cohort.draws.length;
  cohort.cooccurrenceWindows.set(window, { window, sampleSize, pairs: topCooccurrences(cohort.pairs, sampleSize, 2),
    triples: topCooccurrences(cohort.triples, sampleSize, 3) });
}

function publicCohort(cohort, theory, conditioned = false) {
  snapshotCooccurrences(cohort, null);
  const sampleSize = cohort.draws.length;
  const all = cohort.cooccurrenceWindows.get(null);
  const lineCounts = Uint32Array.from(cohort.rowCounts, (count, id) => count + cohort.columnCounts[id]);
  const cooccurrenceWindows = [all, ...WINDOWS.map((window) => cohort.cooccurrenceWindows.get(window) ?? { ...all, window })];
  return {
    sampleSize, lineCounts, joint: cohort.joint, adjacent: cohort.adjacent, distributions: cohort.distributions,
    frequency: summarizeFrequency(cohort.draws, cohort.countsByWindow, cohort.appearances, cohort.samplesByWindow,
      conditioned ? theory.conditionalFrequency : null),
    pairs: all.pairs, triples: all.triples, cooccurrenceWindows,
    correlations: correlationsOf(cohort.correlations),
    rowShapes: SHAPES.distributions.map(({ loads, count }, id) => ({ loads,
      theoreticalFraction: conditioned ? theory.conditioned.lines[id] / (CORE_COMBINATIONS * 2) : count / POSSIBLE_GAMES,
      theoreticalRowFraction: conditioned ? theory.rowCounts[id] / CORE_COMBINATIONS : count / POSSIBLE_GAMES,
      theoreticalColumnFraction: conditioned ? theory.columnCounts[id] / CORE_COMBINATIONS : count / POSSIBLE_GAMES,
      historicalFraction: sampleSize ? lineCounts[id] / (sampleSize * 2) : null,
      historicalRowFraction: sampleSize ? cohort.rowCounts[id] / sampleSize : null,
      historicalColumnFraction: sampleSize ? cohort.columnCounts[id] / sampleSize : null })),
  };
}

function historicalPatterns(draws, onProgress) {
  const sampleSize = draws.length;
  const masks = draws.map(({ numbers }) => numbersToMask(numbers));
  const general = createCohort(sampleSize);
  const conditional = createCohort(sampleSize);
  const value = {};
  let lastMatch = null;
  let firstMatch = null;
  let currentGap = 0;
  let longestGap = 0;
  for (const [index, mask] of masks.entries()) {
    measureMask(mask, value);
    const draw = draws[index];
    value.repetition = draws[index + 1]?.contest === draw.contest - 1
      ? countAdherenceBits(mask & masks[index + 1]) : null;
    value.rowSpread = unpackLanes(value.rows).reduce((total, load) => total + (load - 3) ** 2, 0);
    value.columnSpread = unpackLanes(value.columns).reduce((total, load) => total + (load - 3) ** 2, 0);
    addToCohort(general, draw, mask, index, value);
    if (inCoreSum(value.sum)) {
      addToCohort(conditional, draw, mask, index, value);
      firstMatch ??= index;
      lastMatch = index;
      currentGap = 0;
    } else {
      currentGap += 1;
      longestGap = Math.max(longestGap, currentGap);
    }
    if (WINDOWS.includes(index + 1)) {
      snapshotCooccurrences(general, index + 1);
      snapshotCooccurrences(conditional, index + 1);
    }
  }
  const theory = theoretical(onProgress);
  const complete = publicCohort(general, theory);
  const core = publicCohort(conditional, theory, true);
  return { ...complete, conditioned: { ...core, count: core.sampleSize, fraction: core.sampleSize / sampleSize,
    drawsSinceLast: firstMatch ?? sampleSize, longestGap, lastContest: conditional.draws[0]?.contest ?? null,
    meanInterval: core.sampleSize > 1 ? (lastMatch - firstMatch) / (core.sampleSize - 1) : null } };
}

export function buildAdherenceProfile(draws, { weights = DEFAULT_ADHERENCE_WEIGHTS, factors = DEFAULT_PRIORITY_FACTORS,
  diagnostics = true, recentWindow = 100, frequencyMix = 0.25, onProgress } = {}) {
  if (!Array.isArray(draws) || !draws.length) throw new RangeError("O motor precisa de concursos anteriores.");
  if (!Number.isSafeInteger(recentWindow) || recentWindow < 1) throw new RangeError("Janela recente inválida.");
  const ordered = [...draws].sort((a, b) => b.contest - a.contest);
  const latest = ordered[0];
  const previousMask = numbersToMask(latest.numbers);
  const recentCount = Math.min(ordered.length, recentWindow);
  const frequencyCounts = new Uint32Array(TOTAL_NUMBERS);
  const recentCounts = new Uint32Array(TOTAL_NUMBERS);
  const conditionalFrequencyCounts = new Uint32Array(TOTAL_NUMBERS);
  const conditionalRecentCounts = new Uint32Array(TOTAL_NUMBERS);
  let conditionalDrawCount = 0;
  let conditionalRecentCount = 0;
  let lineCounts = new Uint32Array(SHAPES.distributions.length);
  let conditionalLineCounts = new Uint32Array(SHAPES.distributions.length);
  let conditionalDistributions = makeDistributions();
  let details;
  if (diagnostics) {
    details = historicalPatterns(ordered, onProgress);
    lineCounts = details.lineCounts;
    conditionalLineCounts = details.conditioned.lineCounts;
    conditionalDistributions = details.conditioned.distributions;
  }
  const value = {};
  for (const [index, draw] of ordered.entries()) {
    const mask = numbersToMask(draw.numbers);
    const inCore = inCoreSum(adherenceMaskSum(mask));
    if (inCore) {
      conditionalDrawCount += 1;
      if (index < recentCount) conditionalRecentCount += 1;
    }
    for (const number of draw.numbers) {
      frequencyCounts[number - 1] += 1;
      if (index < recentCount) recentCounts[number - 1] += 1;
      if (inCore) {
        conditionalFrequencyCounts[number - 1] += 1;
        if (index < recentCount) conditionalRecentCounts[number - 1] += 1;
      }
    }
    if (!diagnostics) {
      measureMask(mask, value);
      lineCounts[value.rowClass] += 1;
      lineCounts[value.columnClass] += 1;
      if (inCore) {
        conditionalLineCounts[value.rowClass] += 1;
        conditionalLineCounts[value.columnClass] += 1;
        addIndicators(conditionalDistributions, value);
        const previous = ordered[index + 1];
        if (previous?.contest === draw.contest - 1) {
          conditionalDistributions.repetition[countAdherenceBits(mask & numbersToMask(previous.numbers))] += 1;
        }
      }
    }
  }
  return { previousMask, lastContest: latest.contest, lastNumbers: [...latest.numbers], drawCount: ordered.length,
    recentCount, frequencyCounts, recentCounts, weights, factors, frequencyMix, lineCounts, conditionalLineCounts,
    conditionalFrequencyCounts, conditionalDrawCount, conditionalRecentCounts, conditionalRecentCount,
    conditionalRepeatCounts: conditionalDistributions.repetition, conditionalDistributions, diagnostics: details };
}

export function scoreAdherence(numbers, profile) {
  if (!isStrategyCCombination(numbers)) throw new RangeError("Escolha 15 dezenas distintas de 01 a 25 com soma de 190 a 200.");
  return makeAdherenceScorer(profile).explain(numbersToMask(numbers));
}

function stronger(left, right) {
  return left.score - right.score || left.tie - right.tie || right.mask - left.mask;
}

function addRanked(pool, limit, mask, score, seed) {
  if (pool.length === limit && score < pool[0].score) return;
  const entry = { mask, score, tie: tieHash(mask, seed) };
  if (pool.length < limit) {
    let cursor = pool.length;
    pool.push(entry);
    while (cursor > 0) {
      const parent = (cursor - 1) >>> 1;
      if (stronger(pool[parent], entry) <= 0) break;
      pool[cursor] = pool[parent];
      cursor = parent;
    }
    pool[cursor] = entry;
  } else if (stronger(entry, pool[0]) > 0) {
    let cursor = 0;
    let child = 1;
    while (child < limit) {
      if (child + 1 < limit && stronger(pool[child + 1], pool[child]) < 0) child += 1;
      if (stronger(pool[child], entry) >= 0) break;
      pool[cursor] = pool[child];
      cursor = child;
      child = 2 * cursor + 1;
    }
    pool[cursor] = entry;
  }
}

function selectPortfolio(pool, count) {
  const available = pool.sort((a, b) => stronger(b, a));
  const chosen = [];
  const used = new Uint8Array(available.length);
  const maximumShared = new Uint8Array(available.length);
  const totalShared = new Uint16Array(available.length);
  while (chosen.length < count && chosen.length < available.length) {
    let selected = -1;
    let best = -Infinity;
    for (const [index, game] of available.entries()) {
      if (used[index]) continue;
      const overlapPenalty = chosen.length ? 0.45 * Math.max(0, maximumShared[index] - 8)
        + 0.15 * Math.max(0, totalShared[index] / chosen.length - 8) : 0;
      const utility = game.score - overlapPenalty;
      if (utility > best) {
        selected = index;
        best = utility;
      }
    }
    used[selected] = 1;
    const { mask } = available[selected];
    chosen.push(mask);
    for (const [index, game] of available.entries()) {
      if (used[index]) continue;
      const shared = countAdherenceBits(game.mask & mask);
      maximumShared[index] = Math.max(maximumShared[index], shared);
      totalShared[index] += shared;
    }
  }
  return chosen;
}

function summarizeDiversity(masks) {
  let seen = 0;
  let maximumShared = 0;
  let sumShared = 0;
  for (const [index, mask] of masks.entries()) {
    seen |= mask;
    for (let position = 0; position < index; position += 1) {
      const shared = countAdherenceBits(mask & masks[position]);
      maximumShared = Math.max(maximumShared, shared);
      sumShared += shared;
    }
  }
  const pairs = masks.length * (masks.length - 1) / 2;
  return { distinctNumbers: countAdherenceBits(seen), maximumShared: pairs ? maximumShared : null,
    averageShared: pairs ? sumShared / pairs : null };
}

export function calculatePrizeCoverage(masks, onProgress) {
  const counts = new Uint32Array(DRAW_SIZE + 1);
  if (masks.length === 0) counts[0] = POSSIBLE_GAMES;
  else if (masks.length === 1) counts.set(theoretical().distributions.repetition);
  else {
    const selected = Uint32Array.from(masks);
    let checked = 0;
    reportProgress(onProgress, "coverage", checked);
    for (let mask = FIRST_GAME; mask <= ALL_BITS; mask = nextMask(mask)) {
      let best = 0;
      for (let index = 0; index < selected.length && best < DRAW_SIZE; index += 1) {
        const hits = countAdherenceBits(mask & selected[index]);
        if (hits > best) best = hits;
      }
      counts[best] += 1;
      checked += 1;
      if ((checked & 0x7ffff) === 0) reportProgress(onProgress, "coverage", checked);
    }
    reportProgress(onProgress, "coverage", checked);
  }
  const exact = {};
  const atLeast = {};
  let cumulative = 0;
  for (let hits = DRAW_SIZE; hits >= 11; hits -= 1) {
    cumulative += counts[hits];
    exact[hits] = counts[hits];
    atLeast[hits] = { count: cumulative, fraction: cumulative / POSSIBLE_GAMES };
  }
  return { exact, atLeast, bestHitDistribution: [...counts] };
}

function patternNames(flags) {
  return [...GROUPS, "repetition"].filter((_, index) => flags & (1 << index));
}

function frequencyDistribution(profile, joint, repeatCounts) {
  const summary = theoretical();
  const general = profile.diagnostics;
  const core = general?.conditioned;
  const distributions = Object.fromEntries(Object.entries(summary.conditioned).filter(([key]) => key !== "lines")
    .map(([key, counts]) => {
      const baseline = summary.distributions[key];
      const conditional = key === "repetition" ? repeatCounts : counts;
      const actual = general?.distributions[key];
      const actualCore = core?.distributions[key];
      const observed = key === "repetition" ? general?.adjacent : profile.drawCount;
      const observedCore = key === "repetition" ? core?.adjacent : profile.conditionalDrawCount;
      const preferred = CRITERION_BY_KEY.get(key).preferred;
      return [key, [...conditional].map((count, value) => ({ value, count, fraction: count / CORE_COMBINATIONS,
        generalCount: baseline[value], generalFraction: baseline[value] / POSSIBLE_GAMES,
        historicalCount: actualCore?.[value] ?? null,
        historicalFraction: actualCore && observedCore ? actualCore[value] / observedCore : null,
        generalHistoricalCount: actual?.[value] ?? null,
        generalHistoricalFraction: actual && observed ? actual[value] / observed : null,
        priority: key === "sum" && inCoreSum(value) ? Math.abs(195 - value) + 1 : preferred.indexOf(value) + 1 }))
        .filter(({ count, generalCount }) => key === "sum" ? count : count || generalCount)];
    }));
  const generalSums = [...summary.distributions.sum].map((count, value) => ({ value, count, fraction: count / POSSIBLE_GAMES,
    historicalFraction: general?.sampleSize ? general.distributions.sum[value] / general.sampleSize : null }))
    .filter(({ count }) => count > 0);
  const jointPatterns = [...joint].map((count, code) => ({ code, criteria: patternNames(code), count,
    fraction: count / CORE_COMBINATIONS, historicalFraction: core?.adjacent ? core.joint[code] / core.adjacent : null,
    generalHistoricalFraction: general?.adjacent ? general.joint[code] / general.adjacent : null }))
    .filter(({ count, historicalFraction, generalHistoricalFraction }) => count > 0 || historicalFraction || generalHistoricalFraction);
  jointPatterns.sort((a, b) => b.count - a.count);
  const conditioned = { count: profile.conditionalDrawCount, sampleSize: profile.conditionalDrawCount,
    fraction: profile.conditionalDrawCount / profile.drawCount, drawsSinceLast: core?.drawsSinceLast ?? null,
    longestGap: core?.longestGap ?? null, meanInterval: core?.meanInterval ?? null, lastContest: core?.lastContest ?? null,
    adjacent: core?.adjacent ?? null, distributions, frequency: core?.frequency ?? [], pairs: core?.pairs ?? [],
    triples: core?.triples ?? [], cooccurrenceWindows: core?.cooccurrenceWindows ?? [], correlations: core?.correlations ?? [],
    rowShapes: core?.rowShapes ?? [], jointPatterns };
  return { distributions, generalSums, jointPatterns, overlappingCriteria: summary.overlaps, sampleSize: profile.drawCount,
    frequency: general?.frequency ?? [], correlations: general?.correlations ?? [], pairs: general?.pairs ?? [],
    triples: general?.triples ?? [], rowShapes: general?.rowShapes ?? [], cooccurrenceWindows: general?.cooccurrenceWindows ?? [], conditioned };
}

export function rankAdherence(profile, { count = 1, seed = profile.lastContest + 1, excludedMasks = [], onProgress } = {}) {
  if (!Number.isSafeInteger(count) || count < 1 || count > 50) throw new RangeError("Selecione entre 1 e 50 jogos.");
  if (!Number.isSafeInteger(seed)) throw new RangeError("Semente inválida.");
  const scorer = makeAdherenceScorer({ ...profile, fast: true, onProgress });
  const avoid = new Set([...excludedMasks].map((mask) => Array.isArray(mask) ? numbersToMask(mask) : mask));
  const shortlistSize = count === 1 ? 1 : Math.max(256, count * 24);
  const ranked = [];
  const joint = new Uint32Array(REPEAT_FLAG * 2);
  const repeatCounts = new Uint32Array(DRAW_SIZE + 1);
  let analyzed = 0;
  let excludedPreviously = 0;
  reportProgress(onProgress, "rank", analyzed, CORE_COMBINATIONS);
  for (const mask of theoretical().masks) {
    const { flags, repetition } = scorer.measure(mask);
    joint[flags] += 1;
    repeatCounts[repetition] += 1;
    analyzed += 1;
    if ((analyzed & 0x1ffff) === 0) reportProgress(onProgress, "rank", analyzed, CORE_COMBINATIONS);
    if (avoid.has(mask)) {
      excludedPreviously += 1;
      continue;
    }
    addRanked(ranked, shortlistSize, mask, scorer.points(), seed);
  }
  reportProgress(onProgress, "rank", analyzed, CORE_COMBINATIONS);
  const masks = selectPortfolio(ranked, count);
  const games = masks.map((mask) => {
    const game = scorer.explain(mask);
    const core = profile.diagnostics?.conditioned;
    const general = profile.diagnostics;
    const repetition = game.criteria.find(({ key }) => key === "repetition");
    repetition.frequency = repeatCounts[game.indicators.repetition] / CORE_COMBINATIONS;
    return { ...game, jointFrequency: joint[game.flags] / CORE_COMBINATIONS,
      historicalJointFrequency: core?.adjacent ? core.joint[game.flags] / core.adjacent : null,
      historicalGeneralJointFrequency: general?.adjacent ? general.joint[game.flags] / general.adjacent : null };
  });
  return { games, analyzed, eligible: CORE_COMBINATIONS, excluded: POSSIBLE_GAMES - CORE_COMBINATIONS,
    excludedPreviously, coverage: CORE_COMBINATIONS / POSSIBLE_GAMES,
    seed, version: ADHERENCE_VERSION, diversity: summarizeDiversity(masks), prizeCoverage: calculatePrizeCoverage(masks, onProgress),
    diagnostics: frequencyDistribution(profile, joint, repeatCounts) };
}
