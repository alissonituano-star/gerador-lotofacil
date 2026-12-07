import { ADHERENCE_VERSION, buildAdherenceProfile, rankAdherence } from "./adherence-model.js?v=22";
import { runAdherenceBacktest } from "./adherence-backtest.js?v=22";

self.addEventListener("message", async ({ data }) => {
  const { id, task, draws, options } = data;
  const onProgress = (progress) => self.postMessage({ id, progress });
  try {
    let result;
    if (task === "study") {
      result = await runAdherenceBacktest(draws, { ...options, onProgress });
    } else if (task === "diagnostics") {
      const profile = buildAdherenceProfile(draws);
      result = { version: ADHERENCE_VERSION, diagnostics: rankAdherence(profile, { onProgress }).diagnostics };
    } else {
      const profile = buildAdherenceProfile(draws);
      const { diagnostics, ...ranking } = rankAdherence(profile, { ...options, onProgress });
      result = { ...ranking, version: ADHERENCE_VERSION };
    }
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: error.message });
  }
});
