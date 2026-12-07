const DATABASE = "lotofacil-inteligencia";
const RECOMMENDATIONS = "recomendacoes";
const STUDIES = "estudos";
const saoPaulo = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
});
let connection;

function openDatabase() {
  connection ??= new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(RECOMMENDATIONS, { keyPath: "contest" });
      request.result.createObjectStore(STUDIES, { keyPath: "key" });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        connection = undefined;
      };
      resolve(database);
    };
  }).catch((error) => {
    connection = undefined;
    throw error;
  });
  return connection;
}

async function readStore(name, key) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const store = database.transaction(name).objectStore(name);
    const request = key === undefined ? store.getAll() : store.get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function getRecommendation(contest) {
  return readStore(RECOMMENDATIONS, contest);
}

export function listRecommendations() {
  return readStore(RECOMMENDATIONS);
}

export async function saveRecommendation(record) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(RECOMMENDATIONS, "readwrite");
    const store = transaction.objectStore(RECOMMENDATIONS);
    const request = store.get(record.contest);
    let saved;
    request.onsuccess = () => {
      const current = request.result;
      if (current) {
        saved = current;
        return;
      }
      saved = { contest: record.contest, original: record };
      store.add(saved);
    };
    transaction.oncomplete = () => resolve(saved);
    transaction.onabort = () => reject(transaction.error);
  });
}

export function listStudies() {
  return readStore(STUDIES);
}

export async function saveStudy(study) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STUDIES, "readwrite");
    transaction.objectStore(STUDIES).put(study);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

export function beforeDrawWindow(date, now = new Date()) {
  const parts = typeof date === "string" && /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date);
  if (!parts) return null;
  const target = `${parts[3]}-${parts[2]}-${parts[1]}`;
  const utcDate = new Date(`${target}T00:00:00Z`);
  if (!Number.isFinite(now.getTime()) || !Number.isFinite(utcDate.getTime()) || utcDate.toISOString().slice(0, 10) !== target) return null;
  const clock = Object.fromEntries(saoPaulo.formatToParts(now).map(({ type, value }) => [type, value]));
  const today = `${clock.year}-${clock.month}-${clock.day}`;
  const day = utcDate.getUTCDay();
  return today < target || (today === target && Number(clock.hour) < (day === 0 ? 10 : 20));
}

export function recommendationSeed(contest) {
  return Math.imul(contest, 0x9e3779b1) >>> 0;
}

export function recommendationRecord(previous, result, now, source) {
  return { contest: previous.contest + 1, basis: previous.contest, previousNumbers: previous.numbers,
    savedAt: now.toISOString(), source, version: result.version, seed: result.seed, game: result.games[0], result };
}

export function recommendationPerformance(records, draws) {
  const byContest = new Map(draws.map((draw) => [draw.contest, draw]));
  const rows = [...records].sort((a, b) => b.contest - a.contest).map(({ contest, original }) => {
    const draw = byContest.get(contest);
    const drawn = draw && new Set(draw.numbers);
    const hits = drawn ? original.game.numbers.filter((number) => drawn.has(number)).length : null;
    const verified = draw ? beforeDrawWindow(draw.date, new Date(original.savedAt)) === true : false;
    return { contest, hits, original, verified };
  });
  const settled = rows.filter(({ hits, verified }) => hits !== null && verified);
  const meanHits = settled.length ? settled.reduce((sum, { hits }) => sum + hits, 0) / settled.length : null;
  const pending = rows.filter(({ hits }) => hits === null).length;
  return { rows, settled: settled.length, pending, unverified: rows.length - pending - settled.length, meanHits };
}
