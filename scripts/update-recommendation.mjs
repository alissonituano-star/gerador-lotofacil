import { readFile, rename, writeFile } from "node:fs/promises";
import { buildAdherenceProfile, isStrategyCCombination, rankAdherence } from "../adherence-model.js";
import { beforeDrawWindow, recommendationRecord, recommendationSeed } from "../recommendation-history.js";

const dataFile = new URL("../data/lotofacil.json", import.meta.url);
const logFile = new URL("../data/recommendations.json", import.meta.url);
const temporary = new URL("../data/recommendations.json.tmp", import.meta.url);

const [data, archive] = await Promise.all([dataFile, logFile].map(async (file) => JSON.parse(await readFile(file, "utf8"))));
const previous = data.results[0];
const target = data.next_draw;
if (target?.contest !== previous.contest + 1 || beforeDrawWindow(target.date) !== true) {
  console.log("Recomendação aguardando data oficial ou a próxima janela de sorteio.");
} else if (archive.recommendations.some(({ contest }) => contest === target.contest)) {
  console.log(`Recomendação original do concurso ${target.contest} preservada.`);
} else {
  const { diagnostics, ...result } = rankAdherence(buildAdherenceProfile(data.results), { seed: recommendationSeed(target.contest) });
  const now = new Date();
  if (!isStrategyCCombination(result.games[0]?.numbers) || beforeDrawWindow(target.date, now) !== true) {
    throw new Error("A sugestão falhou na validação antes de ser publicada.");
  }
  archive.recommendations.push({ contest: target.contest, original: recommendationRecord(previous, result, now, "publicado") });
  await writeFile(temporary, JSON.stringify(archive) + "\n", "utf8");
  await rename(temporary, logFile);
  console.log(`Recomendação da Estratégia C registrada para o concurso ${target.contest}.`);
}
