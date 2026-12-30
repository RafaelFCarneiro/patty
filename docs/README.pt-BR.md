# PATTY — Personal Agent Tracking for Treasure and Yield

![PATTY — Fale com o seu dinheiro](assets/banner-pt.png)

[English](../README.md) | **Português** | [Español](README.es.md)

**Converse com o seu dinheiro.** O PATTY é um gerenciador de finanças pessoais cuja interface principal é uma conversa: conecte-o ao seu assistente de IA (Claude, Copilot, Codex…) pelo [Model Context Protocol (MCP)](https://modelcontextprotocol.io/), um protocolo aberto, e simplesmente pergunte — *"quanto gastei com restaurantes no mês passado?"*, *"estou dentro do orçamento?"*, *"o que ainda está pendente este mês?"* — em português, inglês ou espanhol.

A complexidade é problema do agente, não seu. Colocar dados para dentro pode ser tão simples quanto mandar um **print** do extrato para a sua IA, soltar um **arquivo CSV**, dizer *"paguei 32,50 de Uber ontem"* em conversa pura — ou deixar o agente buscar as transações pelo **servidor MCP do próprio banco**, à medida que os bancos passam a oferecê-los ([Nubank](https://nu.com/pt/sala-de-imprensa/companhia/clientes-do-nubank-ja-podem-usar-agentes-de-ia-para-consultar-a-conta-e-preparar-pagamentos-online) 💜 e [BTG Pactual](https://tecnoblog.net/noticias/depois-do-nubank-btg-pactual-tambem-libera-acesso-de-agentes-de-ia/) anunciaram os deles). Classificação, deduplicação, parcelas, recorrências: o agente absorve tudo. O que volta para você é uma visão clara do seu dinheiro, em dashboards feitos para gente — e tudo fica **na sua máquina**, num único arquivo de banco de dados criptografado cuja chave vive no cofre de senhas do seu sistema operacional. Sem formulários, sem planilhas, sem subir a sua vida financeira para a nuvem de ninguém.

O PATTY aproveita o que a IA já faz bem na integração homem-máquina: a conversa é a interface de entrada, e quando ela não basta, a transição para dashboards visuais é suave — incluindo visões personalizadas que a própria IA cria para você. É a combinação dos dois mundos: a naturalidade de falar com um agente e a clareza de uma boa UI, sem precisar escolher um só.

![Dashboard de visão geral do PATTY — receitas, despesas, saldo e faturas do mês de relance](assets/pt/overview.png)

*O dashboard de visão geral com dados de demonstração (conjunto brasileiro; a interface fala português, inglês e espanhol — [English version](../README.md)). Todas as telas abaixo são do demo embutido. Para começar, [instale o plugin pelo marketplace](#comece-agora--instale-pelo-marketplace), logo abaixo.*

## Veja o seu dinheiro com clareza

Onze dashboards embutidos transformam a conversa em imagens. Os que você vai usar todo dia:

- 📅 **Seu mês num calendário** — receitas, despesas e transferências dia a dia, para você ver *quando* o dinheiro se move, não só quanto. Clique num dia para ver os lançamentos.
- ⏳ **O que ainda está pendente** — receitas e contas esperadas que ainda não caíram, com o líquido projetado do mês. Quando uma se confirma, confirme com um toque (ou só avise a sua IA).
- ⚖️ **Receitas × despesas, por categoria** — o comparativo mensal: efetivado × pendente, gráficos de rosca por categoria e o saldo resultante, para "para onde foi?" levar cinco segundos.
- 🎯 **Orçamento × realidade** — limites mensais por categoria que já contam o que está comprometido e pendente, mais uma previsão de receitas planejadas contra despesas orçadas. "Estourei o orçamento?" continua honesto no meio do mês.
- 🔮 **Seis meses à frente** — contas recorrentes e parcelas projetadas nos próximos seis meses: um mapa de calor por categoria e curvas de receita/despesa/líquido, para conferir se os meses que vêm ficam no azul antes de chegarem.
- 🏦 **Tudo o que você tem, num número só** — contas correntes e poupança, contas de investimento com posições precificadas por cotação, cripto (BTC, USDC…) e saldos em várias moedas, consolidados num patrimônio líquido na sua moeda principal — com cada conta mostrando a própria moeda, nunca convertida pelas suas costas.
- 🧾 **O que mudou, e quem mudou** — cada registro incluído, editado ou excluído, por você ou por uma IA, com os valores antigos e novos, para uma alteração errada saltar aos olhos.

| Calendário do mês | Transações pendentes |
|---|---|
| ![Calendário de fluxo diário com receitas e despesas por dia](assets/pt/calendar.png) | ![Transações pendentes com ações de confirmação](assets/pt/pending.png) |

| Receitas × despesas por categoria | Previsão de orçamento |
|---|---|
| ![Comparativo mensal de receitas e despesas por categoria](assets/pt/comparative.png) | ![Orçamento mensal: receitas planejadas × despesas orçadas](assets/pt/budget.png) |

| Projeção de seis meses: mapa de calor e curvas | Contas e patrimônio |
|---|---|
| ![Curvas de fluxo projetado e mapa de calor de recorrências/parcelas](assets/pt/projections.png) | ![Contas com patrimônio consolidado entre moedas](assets/pt/accounts.png) |

Os cartões de crédito têm a própria visão também: faturas abertas, fechadas e pagas, parcelas, e "o que tem na minha fatura?" respondido antes do vencimento, não depois.

## Crie o seu próprio dashboard

As visões embutidas são só o começo. O PATTY traz uma **skill `patty-dashboard`** (instalada junto com o plugin) que ensina a sua IA a criar um dashboard para a *sua* pergunta — você descreve em conversa, o agente tagueia os dados, constrói a visão, e ela aparece na mesma interface, atualizando ao vivo:

> *"Tagueia tudo da minha viagem como travel e monta um dashboard de despesas da viagem."*

![Um dashboard customizado de despesas de viagem, criado pedindo à IA — total da viagem, quebra por categoria e lançamentos](assets/pt/travel.png)

*Um dashboard customizado criado exatamente assim sobre os dados do demo: o agente tagueou os lançamentos da viagem e criou esta visão. O mesmo truque funciona para o orçamento de um casamento, um negócio paralelo, uma reforma — o que merecer a própria tela.*

Por baixo dos panos, um dashboard customizado é um pequeno fragmento HTML que a sua IA escreve pela ferramenta `save_dashboard`, guiada pela skill e por um guia de design embutido. Ele nunca contém os seus dados — busca tudo ao vivo na API local do PATTY cada vez que abre, então está sempre atual.

## Seus dados continuam seus

O PATTY é **local-first por design**: sem servidor de banco de dados, sem containers obrigatórios, sem conta na nuvem. Tudo vive num único arquivo libSQL (SQLite) criptografado na sua máquina; a chave de criptografia fica no cofre do seu sistema operacional, então um arquivo copiado sozinho não serve para nada. Seu assistente de IA acessa o PATTY via MCP com um login que você controla — somente leitura ou leitura e escrita, com expiração que você escolhe, revogável a qualquer momento. À medida que os bancos expõem dados da conta para agentes de IA via MCP, o PATTY é a camada privada e de longo prazo do seu lado que organiza tudo — entre bancos e moedas, sob as suas regras.

## Comece agora — instale pelo marketplace

O caminho fácil é o que o seu cliente de IA já usa para instalar plugins: adicione o
[marketplace do PATTY](https://github.com/RafaelFCarneiro/patty-marketplace) e instale o `patty` — o servidor e as
duas skills dele vêm juntos, e o cliente sobe tudo para você. Sem editar arquivos de configuração, sem gerenciar portas.

> **Um requisito:** o PATTY roda em **Node.js 26** (com npm 11+), de [nodejs.org](https://nodejs.org/) ou do seu
> gerenciador de versões (`node -v` confere), até existir um build standalone. Por baixo, é um **servidor MCP** — a
> interface principal — com REST como superfície secundária. Stack: TypeScript · Fastify · zod · neverthrow ·
> remeda · libSQL + Drizzle ORM.

### Claude Code

```bash
claude plugin marketplace add RafaelFCarneiro/patty-marketplace
claude plugin install patty@patty
```

Dentro de uma sessão, os mesmos dois passos são `/plugin marketplace add RafaelFCarneiro/patty-marketplace` e `/plugin install patty@patty`.

### Claude Desktop

#### Cowork

1. Abra **Customize → Plugins → Add marketplace**.
2. Informe `RafaelFCarneiro/patty-marketplace`.
3. Selecione **Install** no `patty`.

#### Code

Plugins instalados pelo **Customize** (passos do Cowork acima) também chegam ao Code. Ou, numa sessão Code:

```text
/plugin marketplace add RafaelFCarneiro/patty-marketplace
/plugin install patty@patty
```

> [!NOTE]
> O **Chat** não roda o servidor MCP local de um plugin. Conecte-o com `setup`: veja [Outras formas de conectar](#outras-formas-de-conectar).

### Copilot CLI

```bash
copilot plugin marketplace add RafaelFCarneiro/patty-marketplace
copilot plugin install patty@patty
```

### VS Code

1. Adicione às suas configurações:

   ```json
   "chat.plugins.enabled": true,
   "chat.plugins.marketplaces": ["RafaelFCarneiro/patty-marketplace"]
   ```

2. Abra **Agent Customizations → Browse**, escolha `patty` e selecione **Install**.

### Codex

1. Adicione o marketplace:

   ```bash
   codex plugin marketplace add RafaelFCarneiro/patty-marketplace
   ```

2. No `codex`, digite `/plugins`, abra a aba **PATTY**, escolha `patty` e instale.

> [!NOTE]
> **Já configurou o PATTY com `setup`?** Remova essa configuração antes, ou o cliente roda dois servidores PATTY e lista cada ferramenta duas vezes. Isso remove só a entrada de configuração e as skills do próprio PATTY:
>
> ```bash
> npx @rfc0/patty@latest setup <client> --remove-config
> ```

## Primeiro uso

Reinicie o cliente e pergunte qualquer coisa sobre o seu dinheiro. Na primeira vez, o PATTY abre uma página no seu navegador e a resposta diz: *"PATTY: vamos criar seu login. Uma página abriu no seu navegador: escolha um usuário e uma senha lá, depois pergunte de novo."* Nessa página, escolha usuário e senha (12+ caracteres, duas vezes), mantenha "Connect" marcado (nomeia o seu cliente), escolha somente leitura ou leitura e escrita e por quanto tempo (só esta sessão, 24 horas, 7 dias ou 30 dias), e clique em **Create login and connect**. Depois pergunte de novo: a chamada passa. Entre no dashboard (`/ui`) com o mesmo usuário e senha.

Reiniciar o cliente entra silenciosamente até o prazo escolhido acabar (um login "só esta sessão" acaba com a sessão); liste e revogue logins em `/ui/access/tokens`. Quando um login expira, a resposta traz um link e um código: abra, entre, confira o código e aprove. Detalhes: [`docs/auth.md`](auth.md#signing-in-claude-stdio). Depois, converse com as suas finanças naturalmente: veja [Converse com as suas finanças](#converse-com-as-suas-finanças) abaixo.

> **Atualizações:** o plugin e as entradas de configuração rodam `@rfc0/patty@latest`, então reiniciar o cliente busca a versão publicada mais nova.

---

## Converse com as suas finanças

Depois de conectado, linguagem natural é a interface — seja como for que os dados cheguem ao agente:

- **Só falar** — "Paguei 32,50 de Uber ontem"
- **Mandar um print ou arquivo** — "Aqui está um print da fatura do cartão / o CSV do meu banco — importa aí"
- **Usar o MCP do seu banco** — "Busca as transações desta semana no meu banco e organiza"
- **Resumo mensal** — "Quanto gastei em junho? Quebra por categoria."
- **O que vem aí** — "O que ainda está pendente este mês, e os próximos seis meses ficam positivos?"
- **Fatura do cartão** — "O que tem na fatura do meu Itaú de junho? Marca como paga."
- **Criar um dashboard** — "Tagueia tudo da minha viagem como travel e monta um dashboard da viagem."

---

## Só quer olhar? Experimente o demo

Prefere olhar antes de instalar? Se você já tem Node, um comando serve o PATTY com quatro meses de finanças de exemplo, sem login — nada toca nos seus dados reais:

```bash
npx @rfc0/patty@latest demo --country br
```

Ele serve os dashboards em `http://127.0.0.1:51738` sem login (escolha o conjunto de dados com `--country br|us|mx|co`). Para também conversar com o demo pelo seu cliente de IA, rode `npx @rfc0/patty@latest setup <client> --demo` e peça o prompt **`tour`**: um passeio guiado por saldos, gastos, orçamento e criação de um dashboard. Detalhes em [`docs/demo.md`](demo.md).

## Outras formas de conectar

O chat do Claude Desktop, o Google Antigravity e o OpenCode — ou um cliente de plugin com plugins desligados — conectam por um arquivo de configuração que o `setup` escreve (na primeira vez ele também cria o dono e oferece conectar o cliente; seguro rodar de novo):

```bash
npx @rfc0/patty@latest setup claude-desktop   # chat do Claude Desktop
npx @rfc0/patty@latest setup antigravity      # Google Antigravity
npx @rfc0/patty@latest setup opencode         # OpenCode (seguro com JSONC)
npx @rfc0/patty@latest setup <claude-code|copilot|vscode|codex> --config   # plugins desligados
npx @rfc0/patty@latest setup                  # todas as opções
```

**Pelo terminal** (sem navegador na máquina, ou por preferência): `npx @rfc0/patty@latest auth setup` cria o login do dono (a senha duas vezes, nunca ecoada); numa atualização de versão anterior, ele reivindica o dono dos seus dados existentes, e nada é copiado ou perdido. `npx @rfc0/patty@latest login` / `logout` conectam e desconectam um cliente; para clientes headless, defina `PATTY_TOKEN`. Esqueceu a senha: `npx @rfc0/patty@latest auth reset-password`. Detalhes: [`docs/auth.md`](auth.md#first-setup). Instalações scriptadas, caminhos por cliente e detalhes: [`docs/mcp-clients.md`](mcp-clients.md#config-files).

---

## Transportes

| Modo | Quando | Como |
|---|---|---|
| **stdio** (padrão) | Um cliente inicia o PATTY direto — sem porta, sem conflitos. | A configuração do cliente aponta para `npx @rfc0/patty@latest` |
| **http** (`MCP_TRANSPORT=http`) | API REST, vários clientes, ou depurar pelo Inspector. | `http://127.0.0.1:51737` (`/mcp`, `/api`) — `:3001` via `npm run dev` |

---

## Configuração manual e modo HTTP

Prefira o plugin ou o comando `setup` acima. Se precisar configurar manualmente ou usar o modo HTTP, veja [`docs/mcp-clients.md`](mcp-clients.md) para snippets JSON por cliente, ChatGPT, Ollama, detalhes de portas e depuração. Em resumo: suba o servidor com `MCP_TRANSPORT=http npx @rfc0/patty@latest` (pacote publicado → `:51737`), reivindique o dono primeiro (`setup`/`auth setup`), entre em `/ui` e envie um [token de acesso pessoal](auth.md#personal-access-tokens) (`Authorization: Bearer ptk_…`) do seu cliente — ou, só para desenvolvimento, `PATTY_AUTH=disabled` (somente loopback) desliga o login. Use `127.0.0.1`, não `localhost` — o VS Code resolve `localhost` para IPv6 `::1`.

---

## Docker

Rode o PATTY como container em vez de via npm: dashboards (`/ui`), REST (`/api`) e o endpoint MCP (`/mcp`) servidos numa porta só, com os dados num volume Docker. A imagem publicada `ghcr.io/rafaelfcarneiro/patty` é pública. O primeiro uso imprime um **código de setup** de uso único no log do container; reivindique a instância em <http://127.0.0.1:51737/ui/setup>. Conecte clientes MCP ou scripts com um **token de acesso pessoal** criado em `/ui/access/tokens`. Mantenha a publicação em loopback (`127.0.0.1:51737:51737`) — o container fala HTTP puro. Backup = o volume **e** a chave; sem a chave, os dados são irrecuperáveis. Passo a passo completo, compartilhamento com outras pessoas e migração de uma instalação npm: [README em inglês](../README.md#docker) e [`docs/auth.md`](auth.md).

---

## Desenvolvimento (a partir do código-fonte)

```bash
npm install
npm run dev          # servidor MCP stdio (lê stdin)
```

```bash
MCP_TRANSPORT=http npm run dev   # REST + MCP em http://127.0.0.1:3001
npm run mcp:inspect              # MCP Inspector → http://127.0.0.1:3001/mcp
```

Rode `npx ntl` para uma lista interativa e descrita de todos os scripts. Na primeira execução (qualquer modo), o PATTY cria `~/.patty/patty.db` e gera a chave de criptografia no cofre do seu sistema operacional.

---

## Testes

```bash
npm test                  # testes unitários (vitest)
npm run test:integration  # testes de integração MCP — banco libSQL em processo, sem Docker
npm run test:all          # os dois
```

Os testes de integração rodam contra um banco libSQL efêmero em processo, exercitam toda a suíte de ferramentas MCP e nunca tocam no seu `~/.patty/patty.db` real.

---

## Documentação

A documentação técnica completa (em inglês) vive em [`docs/`](./): arquitetura, setup, demo, contrato das ferramentas MCP, clientes MCP, releases, princípios canônicos, [ADRs](adr/), convenções para agentes em [`CLAUDE.md`](../CLAUDE.md), como contribuir em [`CONTRIBUTING.md`](../CONTRIBUTING.md) e o loop de desenvolvimento em [`docs/process/workflow.md`](process/workflow.md). A tabela detalhada está no [README em inglês](../README.md#docs).

---

## Contribuindo

Issues e ideias são bem-vindas. Código de fora ainda não pode ser incorporado enquanto não houver um acordo de
contribuição; o motivo e como uma mudança é feita estão no [`CONTRIBUTING.md`](../CONTRIBUTING.md) (em inglês). Problemas
de segurança vão pelo [`SECURITY.md`](../SECURITY.md), nunca em uma issue pública.

---

## Licença

[AGPL-3.0](../LICENSE). Há uma licença paga para versões fechadas, e as versões publicadas antes da mudança para a AGPL continuam sob Apache-2.0. O que isso significa, em palavras simples (em inglês): [`LICENSING.md`](../LICENSING.md).
