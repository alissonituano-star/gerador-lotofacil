export const HISTORICAL_PRICES = Object.freeze([
  Object.freeze({ firstContest: 3439, cents: 350,
    source: "https://www.caixa.gov.br/loterias/comunicados-importantes/Paginas/default.aspx" }),
  Object.freeze({ firstContest: 2801, cents: 300,
    source: "https://www.araruama.rj.gov.br/storage/content/publicacoes/diario-oficial/5959/arquivos/67de57981d06dkyknv.pdf#page=26" }),
  Object.freeze({ firstContest: 1889, cents: 250,
    source: "https://auniao.pb.gov.br/servicos/copy_of_jornal-a-uniao/2019/novembro/a-uniao-09-11.19/%40%40download/file/Jornal%20em%20PDF%2009-11-19.pdf#page=19" }),
  Object.freeze({ firstContest: 1213, cents: 200,
    source: "https://www.caixa.gov.br/downloads/loterias-comunicados-importantes/cartaz_precos_apostas_298x422mm_1105.pdf" }),
  Object.freeze({ firstContest: 1054, cents: 150,
    source: "https://pesquisa.in.gov.br/imprensa/servlet/INPDFViewer?captchafield=firstAccess&data=17%2F04%2F2014&jornal=1&pagina=29" }),
  Object.freeze({ firstContest: 460, cents: 125,
    source: "https://www.caixa.gov.br/Downloads/caixa-loterias/RELATORIO_SORTE_EM_NUMERO_2009.pdf#page=25" }),
  Object.freeze({ firstContest: 1, cents: 100,
    source: "https://infonet.com.br/noticias/cidade/cef-lanca-lotofacil/" }),
]);

export function historicalBetCostCents(contest) {
  if (!Number.isSafeInteger(contest) || contest < 1) return null;
  return HISTORICAL_PRICES.find(({ firstContest }) => contest >= firstContest)?.cents ?? null;
}
