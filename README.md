# Gerador e analisador Lotofacil

Sistema para consultar resultados da Lotofácil, conferir jogos e analisar combinações.

## Como usar

1. Abra o sistema. Ele sincroniza o histórico na inicialização e a cada 15 minutos enquanto o servidor local estiver rodando:

```powershell
npm run dev
```

2. Acesse no navegador do computador:

```text
http://127.0.0.1:8000
```

## Usar no celular

1. Deixe o computador e o celular na mesma rede Wi-Fi.
2. Inicie o modo celular:

```powershell
npm run mobile
```

3. O terminal vai mostrar um endereco parecido com este:

```text
http://192.168.1.6:8001
```

4. Abra esse endereco no navegador do celular.

Se o celular nao abrir, o Windows pode estar bloqueando a porta `8001` no firewall. Nesse caso, permita o acesso do Node.js na rede privada.

## Instalar na tela do celular

Depois que o site estiver aberto no celular:

- Android/Chrome: toque em `Instalar` quando o botao aparecer, ou abra o menu do Chrome e toque em `Adicionar a tela inicial`.
- iPhone/Safari: toque em compartilhar e depois em `Adicionar a Tela de Inicio`.

O app abre com a base em cache quando está sem internet. Com o app aberto e visível, ele consulta a API oficial da Caixa a cada minuto e confere o Diário quando chegam novos resultados. Na aba `Conferir`, toque em `Consultar Caixa` para buscar o último concurso imediatamente.

Para atualizar sem abrir o sistema:

```powershell
npm run update
```

Para atualizar, salvar no Git e enviar para o GitHub:

```powershell
npm run sync
```

Se voce perdeu o horario automatico, force manualmente com:

```powershell
npm run force
```

Na aba `Conferir`, use `Consultar Caixa` para uma consulta imediata. No modo local, `npm run update` também sincroniza o arquivo de histórico no computador.

## Rodar online pelo GitHub Pages

Este projeto tambem esta preparado para GitHub Pages.

Depois de subir para um repositorio no GitHub:

1. Abra `Settings`.
2. Entre em `Pages`.
3. Em `Build and deployment`, selecione `GitHub Actions`.
4. O workflow `Publicar sistema` vai publicar o site.

O workflow tenta atualizar a base duas vezes por hora, com prioridade para a Caixa. O Lotorama serve de alternativa quando a Caixa está indisponível. Se a consulta falhar, o site continua com o último histórico salvo.

O arquivo oficial de resultados da Caixa fornece o histórico e os rateios em uma consulta, complementada pela API no concurso mais recente. A sincronização valida dezenas, datas, duplicatas e lacunas. O workflow também registra automaticamente o Jogo do Dia em `data/recommendations.json`, usando somente dados públicos. O Diário, os prêmios informados e a banca permanecem no aparelho.

### Avisos de sorteio

Em `Ajustes`, toque em `Ativar avisos` no celular e autorize as notificações. No iPhone, abra o app instalado na Tela de Início. Copie o código de ativação para vincular o aparelho ao workflow `Avisar sorteio da Lotofácil`. O aviso mostra o concurso, as dezenas e o melhor acerto que o app encontrar no Diário local.

O workflow recebe `LOTTERY_PUSH_PRIVATE` com as duas chaves privadas que correspondem às chaves públicas de `notification-config.js`, em JSON com `vapidPrivateKey` e `pairingPrivateKey`. O segredo `LOTTERY_PUSH_DEVICE` recebe o código criptografado do aparelho. Para confirmar a configuração, execute o workflow manualmente com a opção de teste. As chaves privadas e o código de ativação ficam nos segredos do repositório. O agendamento roda com mais frequência nos horários de sorteio.

O metodo mais confiavel para atualizar automaticamente no GitHub e deixar o Windows rodar este arquivo uma vez por dia:

```text
scripts\sync-github.bat
```

Ele executa `npm run sync`, que baixa os resultados pelo seu computador, cria commit se a base mudou e envia para o GitHub.

## Núcleo Estatístico — C

1. A geração usa 15 dezenas distintas de 01 a 25 e exige soma de 190 a 200. São 769.292 combinações válidas em 3.268.760, ou 23,5347% do universo. A soma recebe pontos pela frequência combinatória exata, com 195 no centro.
2. O score usa repetição do último concurso (20 pts), soma (15), paridade (15), primos (10), frequência geral e do grupo C (10), moldura (10), Fibonacci (5), múltiplos de três (5), sequência consecutiva (5) e linhas e colunas (5). O ajuste por coocorrência reduz a contribuição sobreposta de padrões correlacionados. Em caso de empate, a semente deriva do número do concurso.
3. O Jogo do Dia e os conjuntos de 3, 5, 10, 20 ou 50 jogos classificam o universo C em um Worker. O motor diversifica uma lista das melhores combinações e calcula a união exata dos resultados cobertos por faixa de prêmio. Use `Registrar jogo` após fazer sua aposta.
4. Os registros originais do Jogo do Dia são preservados. O app usa a data publicada pela Caixa e o limite regular de Brasília para gerar o registro antecipado (20h e 10h aos domingos). Alterações excepcionais de horário não constam no campo de data da API. Na ausência da data ou após o limite, uma nova sugestão aparece como prévia.

### Estudos e critérios

- Compare a base geral e o grupo C para frequência, duplas, trios, repetição em relação ao concurso imediatamente anterior, distribuições, coocorrência e correlação. As janelas de 10, 25, 50, 100, 200 e 500 usam os últimos concursos oficiais de cada tamanho.
- O teste cronológico separa treino, validação e teste fora da amostra. Cada concurso avaliado usa só dados anteriores e 128 candidatas da faixa por padrão. As referências aleatórias ampla e C usam 16 sementes e o mesmo número de jogos e custo. A avaliação geral inclui concursos fora da faixa. Os resultados da faixa também aparecem separadamente.
- A validação pode selecionar pesos para o estudo. O app usa os pesos de partida na geração. Os estudos ficam salvos no aparelho, com versão e período, e exibem intervalos de incerteza e retorno a partir das tarifas históricas e do rateio disponível.
- Execute `npm ci` e `npm test` para validar contagem combinatória, seleção, cobertura, ordem cronológica, preservação da sugestão e importação oficial. `node scripts/update-recommendation.mjs` registra a sugestão na base de recomendações quando a próxima data está disponível.

### Conferência e Diário

- Diário local de jogos, com registro manual, conferência automática de acertos e exportação e importação de backup JSON.
- Aba `Conferir` com resultado e simulação em seções separadas. Em `Resultado`, abra `Perfil e volante` para ver paridade, soma, dezenas de 01 a 13 e repetição do sorteio anterior.
- Simulação de combinações de 15 dezenas no histórico completo ou nos concursos registrados no Diário, com contagem por faixa de 11 a 15 acertos.
- Aba `Relatório` com filtros por semana, mês e ano e seções de resumo, banca, gráficos e jogos. Usa o rateio da Caixa nos jogos premiados e permite registrar o valor efetivamente pago e recebido.
- A calculadora de 15 acertos estima cobertura e chance acumulada de combinações distintas. O registro manual e o simulador aceitam dezenas fora da faixa C para conferir jogos reais e anteriores.

## Aviso importante

O score mede aderência aos critérios. Em um sorteio justo, qualquer aposta simples tem uma chance em 3.268.760 de acertar as 15 dezenas. A faixa de soma tem intervalo esperado de 4,25 sorteios, com variação entre ocorrências.
