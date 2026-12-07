import { ADHERENCE_CRITERIA, CORE_COMBINATIONS, CORE_SUM_MIN, CORE_SUM_MAX, isStrategyCCombination, numbersToMask } from "./adherence-model.js?v=22";
import { summarizeStrategyCHistory } from "./adherence-backtest.js?v=22";
import { beforeDrawWindow, getRecommendation, listRecommendations, listStudies, recommendationPerformance, recommendationRecord, recommendationSeed, saveRecommendation, saveStudy } from "./recommendation-history.js?v=22";
import { buildDiaryReport } from "./diary-report.js?v=22";

const $ = (id) => document.getElementById(id);
const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const integer = new Intl.NumberFormat("pt-BR");
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 4 });
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });
const countLabel = (value) => integer.format(value);
const decimalLabel = (value) => Number.isFinite(value) ? decimal.format(value) : "–";
const percentLabel = (value) => Number.isFinite(value) ? percent.format(value) : "–";
const money = (value) => Number.isFinite(value) ? currency.format(value / 100) : "–";
const timestamp = (value) => value && Number.isFinite(Date.parse(value)) ? dateTime.format(new Date(value)) : "–";
const dozens = (numbers) => numbers.map((number) => String(number).padStart(2, "0")).join(" ");

function workerChannel() {
  let worker;
  let pending;
  let id = 0;
  function cancel() {
    worker?.terminate();
    worker = undefined;
    if (pending) pending.reject(new DOMException("Análise substituída", "AbortError"));
    pending = undefined;
  }

  function run(message, onProgress) {
    if (pending) cancel();
    return new Promise((resolve, reject) => {
      if (!worker) {
        worker = new Worker(new URL("./adherence-worker.js?v=22", import.meta.url), { type: "module" });
        worker.addEventListener("message", ({ data }) => {
          if (pending?.id !== data.id) return;
          if (data.progress) {
            pending.onProgress(data.progress);
            return;
          }
          const finished = pending;
          pending = undefined;
          if (data.error) finished.reject(new Error(data.error));
          else finished.resolve(data.result);
        });
        worker.addEventListener("error", () => {
          const failed = pending;
          pending = undefined;
          cancel();
          failed?.reject(new Error("Não consegui carregar o motor estatístico."));
        });
      }
      id += 1;
      pending = { id, resolve, reject, onProgress };
      worker.postMessage({ ...message, id });
    });
  }
  return { run, cancel };
}

function metric(label, value, detail = "") {
  return `<div><small>${label}</small><strong>${value}</strong>${detail ? `<small>${detail}</small>` : ""}</div>`;
}

const progressNames = { theory: "Calculando a referência combinatória", rank: "Classificando combinações",
  coverage: "Contando a cobertura dos jogos", training: "Treinando estratégias", validation: "Validando pesos",
  test: "Avaliando fora da amostra", study: "Simulando concursos" };
function progressText(progress) {
  const name = progressNames[progress.phase] ?? "Processando histórico";
  return progress.total ? `${name} · ${countLabel(progress.done ?? progress.completed ?? 0)} de ${countLabel(progress.total)}` : name;
}

function criterionValue({ key, value }) {
  if (key === "odd") return `${value} ímpares · ${15 - value} pares`;
  if (key === "frame") return `${value} borda · ${15 - value} centro`;
  if (key === "frequency") return Number.isFinite(value) && value <= 1 ? percentLabel(value) : decimalLabel(value);
  if (key === "lines" && value) return `L ${value.rows.join("·")} / C ${value.columns.join("·")}`;
  return value ?? "–";
}

export function renderAdherenceCriteria(game, previous) {
  const last = new Set(previous?.numbers);
  const own = new Set(game.numbers);
  const repeated = game.numbers.filter((number) => last.has(number));
  const absent = game.numbers.filter((number) => !last.has(number));
  const leftOut = [...last].filter((number) => !own.has(number));
  return `
    <div class="table-scroll" tabindex="0" aria-label="Pontuação de aderência por critério">
      <table class="comparison-table adherence-criteria"><thead><tr><th>Critério</th><th>No jogo</th><th>Pontos</th></tr></thead><tbody>
        ${game.criteria.map((row) => `<tr><th scope="row">${row.label}</th><td>${criterionValue(row)} ${row.preferred ? '<span class="criterion-match" aria-label="Faixa prioritária" title="Faixa prioritária">✓</span>' : ""}</td>
          <td>${decimalLabel(row.points)} / ${decimalLabel(row.weight)}</td></tr>`).join("")}
      </tbody></table>
    </div>
    ${previous ? `<dl class="draw-profile adherence-repeat">
      <div><dt>Repetidas</dt><dd>${dozens(repeated) || "–"}</dd></div>
      <div><dt>Vieram de fora</dt><dd>${dozens(absent) || "–"}</dd></div>
      <div><dt>Do último, ficaram de fora</dt><dd>${dozens(leftOut) || "–"}</dd></div>
    </dl>` : ""}`;
}

export function renderAdherenceCoverage(result) {
  const counts = `${countLabel(result.analyzed)} combinações de soma ${CORE_SUM_MIN} a ${CORE_SUM_MAX} avaliadas.`;
  const filter = `${countLabel(result.excluded)} ficam fora do intervalo. O universo C corresponde a ${percentLabel(result.coverage)} do total.`;
  const prize = result.prizeCoverage?.atLeast;
  return `<p class="helper">${counts}. ${filter}</p>${prize ? `<details><summary>Cobertura de premiação do conjunto</summary>
    <table class="comparison-table"><thead><tr><th>Melhor jogo do conjunto</th><th>Resultados cobertos</th><th>Chance teórica</th></tr></thead>
    <tbody>${[11, 12, 13, 14, 15].map((tier) => `<tr><th scope="row">${tier} ou mais</th><td>${countLabel(prize[tier].count)}</td>
      <td>${percentLabel(prize[tier].fraction)}</td></tr>`).join("")}</tbody></table>
  </details>` : ""}`;
}

function renderDashboard(data, entries, performance) {
  const last = data?.results?.[0];
  if (!last) return;
  const totals = buildDiaryReport(entries, data.results, { start: "1900-01-01", end: "9999-12-31", buckets: [] }).totals;
  const history = summarizeStrategyCHistory(data.results);
  const balanceLabel = { partial: "Parcial", estimated: "Estimado", complete: "Apurado" }[totals.balanceStatus];
  $("latestOfficialDraw").innerHTML = `<a href="#concursos/${last.contest}">Concurso ${last.contest}</a> · ${last.date}`;
  $("latestOfficialNumbers").textContent = dozens(last.numbers);
  $("latestOfficialUpdate").textContent = `Base atualizada em ${timestamp(data.updated_at)}.`;
  $("intelligenceDashboard").innerHTML = [
    metric("Ocorrência histórica da faixa", percentLabel(history.rate), `${countLabel(history.eligible)} de ${countLabel(history.contests)} concursos`),
    metric("Desde a última soma na faixa", `${decimalLabel(history.sinceLast)} concursos`),
    metric("Acertos das sugestões salvas", decimalLabel(performance.meanHits), `${countLabel(performance.settled)} conferidas no prazo`),
    metric("Saldo das apostas registradas", totals.games ? money(totals.balanceCents) : "–", totals.games ? balanceLabel : ""),
  ].join("");
}

function renderRecommendationLog(performance) {
  const { rows, settled, pending, unverified } = performance;
  $("recommendationHistoryStatus").textContent = `${countLabel(settled)} conferidas no prazo · ${countLabel(pending)} aguardando resultado.${unverified ? ` ${unverified} fora da janela de verificação.` : ""}`;
  $("recommendationHistory").innerHTML = rows.length ? `<ol class="recommendation-list">${rows.map(({ contest, hits, original, verified }) => `
    <li><div class="section-heading"><a href="#concursos/${contest}">Concurso ${contest}</a>
      <strong>${hits === null ? "Aguardando resultado" : `${hits} acertos`}</strong></div>
      <p>${dozens(original.game.numbers)}</p>
      <small>Original salva em ${timestamp(original.savedAt)} · Versão ${original.version} · Semente ${original.seed}</small>
      ${hits !== null && !verified ? '<small>Salva após o limite regular usado na verificação.</small>' : ""}
    </li>`).join("")}</ol>` : '<p class="helper">As sugestões salvas pelo novo motor aparecem aqui quando forem geradas.</p>';
}

function comparisonText(comparison) {
  const labels = { superior: "Vantagem detectada", equivalent: "Equivalente dentro da margem", inferior: "Abaixo da referência",
    inconclusive: "Sem evidência suficiente", reference: "Referência" };
  const interval = Array.isArray(comparison?.interval) ? comparison.interval : null;
  return `${labels[comparison?.status] ?? "Sem conclusão"}${interval ? ` · diferença entre ${decimalLabel(interval[0])} e ${decimalLabel(interval[1])} pontos` : ""}`;
}

function studySummary(summary) {
  const { financial, hits } = summary;
  const n = summary.games;
  const interval = summary.meanHitsInterval;
  const missingCost = financial?.missingCosts ?? 0;
  const missingPrize = financial?.missingPrizes ?? 0;
  return `<dl class="study-metrics">
    <div><dt>Jogos</dt><dd>${decimalLabel(n)}</dd></div>
    <div><dt>Média de acertos</dt><dd>${decimalLabel(summary.meanHits)}</dd></div>
    <div><dt>Intervalo da média</dt><dd>${Array.isArray(interval) ? interval.map(decimalLabel).join(" a ") : "–"}</dd></div>
    <div><dt>Concursos sem prêmio em sequência</dt><dd>${decimalLabel(summary.longestLosingStreak)}</dd></div>
    <div><dt>Custo apurado</dt><dd>${money(financial?.knownCostCents)}</dd></div>
    <div><dt>Prêmio com rateio disponível</dt><dd>${money(financial?.knownPrizeCents)}</dd></div>
    <div><dt>Saldo</dt><dd>${money(financial?.netCents)}</dd></div>
    <div><dt>Retorno sobre investimento</dt><dd>${percentLabel(financial?.roi)}</dd></div>
  </dl>
  <p class="helper">${[11, 12, 13, 14, 15].map((tier) => `${tier} acertos: ${decimalLabel(hits?.[tier])}`).join(" · ")}</p>
  ${missingCost || missingPrize ? `<p class="helper">Custos ausentes em ${decimalLabel(missingCost)} jogos e rateios ausentes em ${decimalLabel(missingPrize)} jogos premiados. Saldo e retorno dependem da cobertura financeira.</p>` : ""}`;
}

function renderStudy(study) {
  const { result, savedAt } = study;
  const strategies = result.strategies;
  const validation = result.periods?.validation;
  const test = result.periods?.test;
  const train = result.periods?.training;
  const range = (period) => period ? `${period.firstContest ?? "–"} a ${period.lastContest ?? "–"}` : "–";
  const core = strategies.find(({ id }) => id === "strategy-c");
  const comparisons = core?.test?.comparisons;
  const superior = comparisons?.full?.status === "superior" && comparisons?.restricted?.status === "superior";
  const history = result.history;
  $("studyResults").innerHTML = `
    <h3>Teste fora da amostra</h3>
    <p class="helper">${superior ? "A média de acertos do Núcleo C ficou acima das duas referências neste teste. Esse indicador avalia a média, e a faixa de 15 acertos aparece separadamente."
      : "O Núcleo C não demonstrou vantagem consistente sobre as duas referências na média de acertos."}</p>
    <p class="helper">Treino ${range(train)} · Validação ${range(validation)} · Teste ${range(test)}.</p>
    <p class="helper">Versão ${result.version} · Executado em ${timestamp(savedAt)} · Referência de ${decimalLabel(result.config?.seeds)} sementes.
      A simulação avalia ${decimalLabel(result.config?.samples)} candidatas C por concurso. O ranking do dia percorre todo o universo C.</p>
    ${history ? `<p class="helper">Na base completa, ${countLabel(history.eligible)} de ${countLabel(history.contests)} concursos ficaram na faixa (${percentLabel(history.rate)}). Intervalo médio de ${decimalLabel(history.meanInterval)} concursos e maior sequência fora da faixa de ${decimalLabel(history.longestGap)}.</p>` : ""}
    <p class="helper">Comparação com o acaso amplo · ${comparisonText(comparisons?.full)}.<br>Comparação com o acaso restrito · ${comparisonText(comparisons?.restricted)}.</p>
    ${result.calibration ? `<p class="helper">Perfil testado na validação: ${result.calibration.proposed}. Aplicado apenas ao estudo: ${result.calibration.applied}.</p>` : ""}
    ${strategies.map(({ id, label, validation: checked, test: evaluated }) => `<details${id === "strategy-c" ? " open" : ""}>
      <summary>${label} · ${decimalLabel(evaluated.meanHits)} acertos em média</summary>
      ${id === "strategy-c" ? "" : '<p class="helper">Valores médios das sementes aleatórias, com o mesmo orçamento e os mesmos concursos.</p>'}
      ${studySummary(evaluated)}
      ${evaluated.conditional ? `<details><summary>Só sorteios com soma 190 a 200</summary>${studySummary(evaluated.conditional)}</details>` : ""}
      <details><summary>Resultados na validação</summary>${studySummary(checked)}</details>
    </details>`).join("")}`;
}

function renderDiagnostics(diagnostics) {
  const { conditioned: core, frequency, distributions } = diagnostics;
  const criteria = Object.fromEntries(ADHERENCE_CRITERIA.map(({ key, label }) => [key, label]));
  const labelFor = (key) => criteria[key] ?? { rowSpread: "Dispersão por linha", columnSpread: "Dispersão por coluna" }[key] ?? key;
  const table = (name, headers, rows) => `<div class="table-scroll" tabindex="0" aria-label="${name}"><table class="comparison-table"><thead><tr>
    ${headers.map((header) => `<th scope="col">${header}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  const distributionRows = ({ key, label }) => {
    const values = distributions[key];
    if (!values) return "";
    return `<details><summary>${label}</summary>${table(label, ["Ocorrência", "Teoria geral", "Teoria C", "Histórico geral", "Histórico C"], values.map((row) =>
      `<tr><th scope="row">${row.value}${row.priority ? ` · ${row.priority}ª` : ""}</th><td>${percentLabel(row.generalFraction)}</td>
      <td>${countLabel(row.count)} · ${percentLabel(row.fraction)}</td><td>${percentLabel(row.generalHistoricalFraction)}</td>
      <td>${percentLabel(row.historicalFraction)}</td></tr>`))}</details>`;
  };

  $("adherenceDiagnostics").innerHTML = `
    <p class="helper">${countLabel(diagnostics.sampleSize)} concursos na base · ${countLabel(core.count)} na faixa (${percentLabel(core.fraction)}).
      Última ocorrência no ${core.lastContest ?? "–"}. A ausência recente descreve o histórico.</p>
    <label class="diagnostics-window">Janela dos indicadores
      <select id="diagnosticsWindow">${frequency[0].windows.map(({ window }, index) => `<option value="${index}">${window ? `Últimos ${window} concursos` : "Histórico completo"}</option>`).join("")}</select>
    </label>
    <details open><summary>Frequência das 25 dezenas</summary><div id="diagnosticsFrequency"></div></details>
    <details><summary>Atrasos, sequências e médias móveis</summary><p class="helper">As contagens de atraso usam todos os concursos para o geral e apenas o grupo C para a coluna C.</p>
      ${table("Atraso e frequência móvel", ["Dezena", "Atraso geral / C", "Maior atraso geral / C", "Série atual geral / C", "Maior série geral / C", "Média móvel geral / C"], frequency.map((row, index) => {
        const c = core.frequency[index];
        return `<tr><th scope="row">${dozens([row.number])}</th>
          ${["currentDelay", "longestDelay", "currentStreak", "longestStreak"].map((key) => `<td>${decimalLabel(row[key])} / ${decimalLabel(c[key])}</td>`).join("")}
          <td>${percentLabel(row.movingAverage.fraction)} / ${percentLabel(c.movingAverage.fraction)}</td></tr>`;
      }))}</details>
    <details><summary>Duplas e trios por janela</summary><div id="diagnosticsPairs"></div></details>
    <details><summary>Distribuições combinatórias e históricas</summary>${ADHERENCE_CRITERIA.map(distributionRows).join("")}
      <details><summary>Linhas e colunas por ocupação</summary>${table("Ocupação das linhas e colunas", ["Distribuição", "Linhas geral / C", "Colunas geral / C", "Teoria C linhas / colunas"], core.rowShapes.map((row, index) => {
        const general = diagnostics.rowShapes[index];
        return `<tr><th scope="row">${row.loads.join("·")}</th>
          <td>${percentLabel(general.historicalRowFraction)} / ${percentLabel(row.historicalRowFraction)}</td>
          <td>${percentLabel(general.historicalColumnFraction)} / ${percentLabel(row.historicalColumnFraction)}</td>
          <td>${percentLabel(row.theoreticalRowFraction)} / ${percentLabel(row.theoreticalColumnFraction)}</td></tr>`;
      }))}</details></details>
    <details><summary>Coocorrência e correlações</summary>
      ${table("Coocorrência dos critérios", ["Critérios prioritários que coincidem", "Histórico geral", "Histórico C", "Teoria C"], core.jointPatterns.map((row) =>
        `<tr><th scope="row">${row.criteria.map(labelFor).join(" · ") || "Nenhum"}</th><td>${percentLabel(row.generalHistoricalFraction)}</td>
          <td>${percentLabel(row.historicalFraction)}</td><td>${percentLabel(row.fraction)}</td></tr>`))}
      ${table("Correlações", ["Indicadores", "Coeficiente geral", "Coeficiente C"], diagnostics.correlations.map((row) => {
        const match = core.correlations.find((item) => item.first === row.first && item.second === row.second);
        return `<tr><th scope="row">${labelFor(row.first)} × ${labelFor(row.second)}</th><td>${decimalLabel(row.coefficient)}</td><td>${decimalLabel(match?.coefficient)}</td></tr>`;
      }))}</details>`;

  function renderWindow(index) {
    const all = frequency[0].windows[index];
    const subset = core.frequency[0].windows[index];
    $("diagnosticsFrequency").innerHTML = `<p class="helper">Geral ${countLabel(all.sampleSize)} · C ${countLabel(subset.sampleSize)}.</p>`
      + table("Frequências por janela", ["Dezena", "Geral", "Desvio de 60%", "Histórico C", "Esperado em C"], frequency.map((item, position) => {
        const general = item.windows[index];
        const c = core.frequency[position].windows[index];
        return `<tr><th scope="row">${dozens([item.number])}</th><td>${countLabel(general.count)} · ${percentLabel(general.fraction)}</td>
          <td>${percentLabel(general.deviation)}</td><td>${countLabel(c.count)} · ${percentLabel(c.fraction)}</td><td>${percentLabel(c.expected)}</td></tr>`;
      }));
    const group = (name, values) => `<h3>${name}</h3>${["pairs", "triples"].map((key) =>
      `<p class="helper"><strong>${key === "pairs" ? "Duplas" : "Trios"}</strong></p><ul>${values[key].slice(0, 10).map((item) =>
        `<li>${dozens(item.numbers)} · ${countLabel(item.count)} sorteios · ${percentLabel(item.fraction)}</li>`).join("")}</ul>`).join("")}`;
    $("diagnosticsPairs").innerHTML = group("Geral", diagnostics.cooccurrenceWindows[index]) + group("Núcleo C", core.cooccurrenceWindows[index]);
  }
  $("diagnosticsWindow").addEventListener("change", (event) => renderWindow(Number(event.currentTarget.value)));
  renderWindow(0);
}

export function createAdherenceUI({ getData, getEntries, notify }) {
  const ranks = workerChannel();
  const studies = workerChannel();
  const indicators = workerChannel();
  let archive = [];
  let inspected;
  let studyRunning = false;
  let rendered = 0;
  let published;

  function publishedRecommendations(data) {
    if (published?.date === data.updated_at) return published.promise;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const promise = fetch("data/recommendations.json", { cache: "no-cache", signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((values) => (values?.recommendations ?? []).filter(({ contest, original }) => Number.isSafeInteger(contest)
        && original?.contest === contest && original.basis === contest - 1 && original.result?.analyzed === CORE_COMBINATIONS
        && isStrategyCCombination(original.game?.numbers)))
      .catch(() => {
        if (published?.date === data.updated_at) published = undefined;
        return [];
      }).finally(() => clearTimeout(timer));
    published = { date: data.updated_at, promise };
    return promise;
  }

  $("adherenceWeights").innerHTML = `<dl class="study-metrics">${ADHERENCE_CRITERIA.map(({ label, weight }) =>
    `<div><dt>${label}</dt><dd>${weight} pts</dd></div>`).join("")}</dl>`;

  async function loadArchive(selected) {
    archive = (await listStudies()).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
    const select = $("studyArchive");
    select.replaceChildren(...archive.map((item, index) => {
      const option = document.createElement("option");
      option.value = index;
      option.textContent = `${timestamp(item.savedAt)} · ${item.result.version} · ${item.result.periods.test.count} concursos`;
      return option;
    }));
    $("studyArchiveLabel").hidden = !archive.length;
    if (selected) select.value = archive.findIndex(({ key }) => key === selected);
    else if (archive.length && !studyRunning && !$("studyResults").children.length) renderStudy(archive[0]);
  }

  async function refreshDashboard() {
    const request = ++rendered;
    const data = getData();
    if (!data?.results?.length) return;
    const [publicRecords, local] = await Promise.all([publishedRecommendations(data), listRecommendations().catch(() => [])]);
    if (request !== rendered) return;
    const records = new Map([...publicRecords, ...local].map((entry) => [entry.contest, entry]));
    const performance = recommendationPerformance([...records.values()], data.results);
    renderDashboard(data, getEntries(), performance);
    renderRecommendationLog(performance);
    if (!$('estudos').hidden && $("adherenceIndicatorDetails").open) void inspect();
  }

  async function rank({ draws, count, onProgress }) {
    const contest = draws[0].contest + 1;
    const saved = count === 1 ? await getRecommendation(contest).catch(() => null) : null;
    if (saved?.original && isStrategyCCombination(saved.original.game.numbers)) return { result: saved.original.result, record: saved.original };
    if (count === 1) {
      const published = await publishedRecommendations(getData());
      const shared = published.find((entry) => entry.contest === contest);
      if (shared) {
        const stored = await saveRecommendation(shared.original).catch(() => shared);
        return { result: stored.original.result, record: stored.original };
      }
    }
    const seed = recommendationSeed(contest);
    const excludedMasks = count === 1 ? [] : getEntries().filter(({ targetContest, numbers }) => targetContest === contest && numbers.length === 15)
      .map(({ numbers }) => numbersToMask(numbers));
    const result = await ranks.run({ task: "rank", draws, options: { count, seed, excludedMasks } }, onProgress);
    if (result.analyzed !== CORE_COMBINATIONS || !result.games.every(({ numbers }) => isStrategyCCombination(numbers))) {
      throw new Error("A classificação retornou combinações fora do Núcleo C.");
    }
    if (getData()?.results[0]?.contest !== contest - 1) throw new DOMException("Concurso atualizado", "AbortError");
    const now = new Date();
    const next = getData()?.next_draw;
    const before = next?.contest === contest ? beforeDrawWindow(next.date, now) : null;
    const closed = before === false;
    if (count !== 1 || !result.games.length) return { result, closed };
    if (before !== true) return { result, closed, notSaved: closed ? "prazo" : "agenda" };
    const record = recommendationRecord(draws[0], result, now, "local");
    const stored = await saveRecommendation(record).catch(() => null);
    void refreshDashboard();
    return stored ? { result: stored.original.result, record: stored.original } : { result, notSaved: true };
  }

  async function inspect() {
    const data = getData();
    if (!data?.results?.length || inspected === data) return;
    inspected = data;
    try {
      $("adherenceDiagnostics").textContent = "Calculando indicadores…";
      const { diagnostics } = await indicators.run({ task: "diagnostics", draws: data.results },
        (progress) => { $("adherenceDiagnostics").textContent = progressText(progress); });
      renderDiagnostics(diagnostics);
    } catch (error) {
      if (error.name === "AbortError") return;
      inspected = null;
      $("adherenceDiagnostics").textContent = "Não consegui calcular os indicadores. Abra esta seção novamente para tentar de novo.";
    }
  }

  async function runStudy(event) {
    event.preventDefault();
    const data = getData();
    if (!data?.results?.length) { notify("Aguarde o carregamento do histórico."); return; }
    if (studyRunning) return;
    studyRunning = true;
    $("runStudy").disabled = true;
    $("studyCancel").hidden = false;
    $("studyStatus").textContent = "Preparando a simulação…";
    const window = $("studyWindow").value === "full" ? "full" : Number($("studyWindow").value);
    const gamesPerDraw = Number($("studyGameCount").value);
    try {
      const result = await studies.run({ task: "study", draws: data.results, options: { window, gamesPerDraw } },
        (progress) => { $("studyStatus").textContent = progressText(progress); });
      const savedAt = new Date().toISOString();
      const study = { key: `${data.latest_contest}:${data.updated_at}:${window}:${gamesPerDraw}:${result.version}`,
        savedAt, result };
      const saved = await saveStudy(study).then(() => true, () => false);
      renderStudy(study);
      if (saved) await loadArchive(study.key).catch(() => {});
      $("studyStatus").textContent = saved ? "Simulação salva neste aparelho." : "Simulação concluída. Não consegui salvar este estudo neste aparelho.";
    } catch (error) {
      $("studyStatus").textContent = error.name === "AbortError" ? "Simulação cancelada." : "Não consegui concluir o estudo. Tente uma janela menor ou confira a base.";
    } finally {
      studyRunning = false;
      $("runStudy").disabled = false;
      $("studyCancel").hidden = true;
    }
  }

  $("studyArchive").addEventListener("change", (event) => renderStudy(archive[Number(event.currentTarget.value)]));
  $("studyForm").addEventListener("submit", runStudy);
  $("adherenceIndicatorDetails").addEventListener("toggle", (event) => { if (event.currentTarget.open) void inspect(); });
  $("studyCancel").addEventListener("click", () => studies.cancel());
  void loadArchive().catch(() => {});

  return { rank, refreshDashboard, cancelRank: ranks.cancel, progressText };
}
