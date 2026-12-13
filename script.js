"use strict";

/* ==========================================================
   Inglês em jogo
    1. Configuração        5. Voz (pronúncia)
    2. Utilidades          6. Sons
    3. Salvamento          7. Rodada
    4. Palavras, memória   8. Respostas e dicas
       e sorteio           9. Cadastro de palavras
                          10. Painéis, eventos e início

   O jogo não traz palavras prontas: usa só as que o jogador cadastra
   na própria página, guardadas no navegador.
   ========================================================== */

/* ---------- 1. Configuração ---------- */
// "de" e "para" são os idiomas da pergunta e da resposta
const EN_PT = { id: "en-pt", nome: "Inglês → Português", de: "en", para: "pt" };
const PT_EN = { id: "pt-en", nome: "Português → Inglês", de: "pt", para: "en" };
const MISTURADO = { id: "misturado", nome: "Misturado" }; // sorteia uma direção por palavra
const DIRECOES = [EN_PT, PT_EN, MISTURADO];

const NOME_IDIOMA = { en: "inglês", pt: "português" };
const CODIGO_IDIOMA = { en: "en", pt: "pt-BR" };

const TAMANHO_RODADA = 10;
const ACERTOS_PARA_DOMINAR = 3;
const PONTOS_DE_PRIMEIRA = 10;
const PONTOS_COM_ERRO = 5;
const ESPERA_ACERTO = 1600; // tempo mínimo (ms) antes de avançar sozinho
const CHAVE_SALVA = "ingles-em-jogo";

/* ---------- 2. Utilidades ---------- */
const $ = (id) => document.getElementById(id);

/** Escapa texto antes de colocá-lo no HTML (evita XSS). */
function escapar(texto) {
  const trocas = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(texto).replace(/[&<>"']/g, (c) => trocas[c]);
}

/** Simplifica um texto para comparar: sem maiúsculas, acentos nem pontuação.
    Em inglês, também tira o "to " dos verbos (em português, "tô" precisa ficar). */
function normalizar(texto, idioma) {
  const simples = String(texto)
    .toLowerCase()
    .normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/['’‘`´]/g, "")            // don't -> dont
    .replace(/[^\p{L}\p{N}]+/gu, " ")   // demais sinais viram espaço
    .trim();
  return idioma === "en" ? simples.replace(/^to\s+/, "") : simples;
}

/** Separa "obrigado/obrigada/valeu" em uma lista, descartando partes vazias. */
const alternativas = (texto) => texto.split("/").map((t) => t.trim()).filter((t) => normalizar(t));
const principal = (texto) => alternativas(texto)[0];
/** Tira as explicações entre parênteses, a menos que não sobre nada para digitar. */
function semParenteses(texto) {
  const curto = texto.replace(/\s*\([^)]*\)/g, "").trim();
  return normalizar(curto) ? curto : texto;
}

/** Todas as formas aceitas de um texto, já normalizadas. */
function formasAceitas(texto, idioma) {
  return new Set(alternativas(texto)
    .flatMap((t) => [t, semParenteses(t)])
    .map((t) => normalizar(t, idioma)));
}

const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));
const limitar = (n, min, max) => Math.min(max, Math.max(min, n));

/* ---------- 3. Salvamento ---------- */
const estado = {
  pontos: 0,
  recorde: 0,
  // chave da palavra -> { nivel, seguidos }. Sem protótipo, para palavras como "constructor"
  memoria: Object.create(null),
  minhas: [],     // [{ en, pt }]; "/" separa respostas alternativas
  voz: "",        // voiceURI escolhida; vazio = automática
  velocidade: 0.9,
};
let sequencia = 0; // sequência atual: vale só enquanto a página está aberta

/** Lê o que foi salvo, conferindo cada campo (os dados podem estar corrompidos). */
function carregar() {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE_SALVA));
    if (!salvo || typeof salvo !== "object") return;

    const inteiro = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
    estado.pontos = inteiro(salvo.pontos);
    estado.recorde = inteiro(salvo.recorde);
    if (typeof salvo.voz === "string") estado.voz = salvo.voz;
    if (Number.isFinite(salvo.velocidade)) estado.velocidade = limitar(salvo.velocidade, 0.6, 1.2);
    if (Array.isArray(salvo.minhas)) {
      estado.minhas = salvo.minhas
        .filter((p) => p && typeof p.en === "string" && typeof p.pt === "string" && principal(p.en) && principal(p.pt))
        .map(({ en, pt }) => ({ en, pt }));
    }
    const memoria = salvo.memoria || {};
    for (const palavra of estado.minhas) {
      const chave = chaveDe(palavra);
      // "Minhas|..." é o formato usado quando o jogo ainda tinha categorias
      const m = memoria[chave] || memoria[`Minhas|${principal(palavra.en)}`];
      if (m && Number.isFinite(m.nivel) && Number.isFinite(m.seguidos)) {
        estado.memoria[chave] = { nivel: m.nivel, seguidos: m.seguidos };
      }
    }
  } catch (erro) {
    console.warn("Não foi possível ler o progresso salvo.", erro);
  }
}

function salvar() {
  try {
    localStorage.setItem(CHAVE_SALVA, JSON.stringify(estado));
  } catch (erro) {
    console.warn("Não foi possível salvar o progresso.", erro);
  }
}

/* ---------- 4. Palavras, memória e sorteio ---------- */

/** Identifica a palavra pela forma principal em inglês. O "to " conta aqui,
    para "book" (livro) e "to book" (reservar) serem palavras diferentes. */
const chaveDe = (palavra) => normalizar(principal(palavra.en));

const memoriaDe = (palavra) => estado.memoria[chaveDe(palavra)] || { nivel: 0, seguidos: 0 };
const dominada = (palavra) => memoriaDe(palavra).seguidos >= ACERTOS_PARA_DOMINAR;

/** Acerto de primeira soma 1 ao nível; erro devolve o nível para -1 e zera os acertos seguidos. */
function registrarMemoria(palavra, acertou) {
  const { nivel, seguidos } = memoriaDe(palavra);
  estado.memoria[chaveDe(palavra)] = acertou
    ? { nivel: nivel + 1, seguidos: seguidos + 1 }
    : { nivel: -1, seguidos: 0 };
}

/** Peso no sorteio: quanto maior, mais a palavra aparece. */
function pesoDe(palavra) {
  if (dominada(palavra)) return 0.4;
  const { nivel } = memoriaDe(palavra);
  if (nivel < 0) return 6;
  if (nivel === 0) return 3;
  return 1.8;
}

/** Sorteia palavras com peso, sem repetir. */
function sortearRodada(palavras) {
  const restantes = palavras.map((palavra) => ({ palavra, peso: pesoDe(palavra) }));
  const sorteadas = [];
  while (restantes.length && sorteadas.length < TAMANHO_RODADA) {
    let alvo = Math.random() * restantes.reduce((soma, r) => soma + r.peso, 0);
    let i = restantes.findIndex((r) => (alvo -= r.peso) < 0);
    if (i < 0) i = restantes.length - 1; // segurança contra arredondamento
    sorteadas.push(restantes.splice(i, 1)[0].palavra);
  }
  return sorteadas;
}

/* ---------- 5. Voz (pronúncia) ---------- */
const temVoz = "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
const VOZES_NATURAIS = /natural|neural|online|premium|enhanced|google/i;
const VOZES_BOAS = /\b(samantha|ava|aria|jenny)\b/i;
const VOZES_RUINS = new RegExp(
  "espeak|\\b(zarvox|bells|bubbles|trinoids|whisper|albert|bad news|good news|boing|cellos|" +
  "organ|jester|superstar|wobble|bahh|deranged|hysterical|fred|junior|kathy|ralph|" +
  "grandma|grandpa|eddy|flo|reed|rocko|sandy|shelley)\\b", "i");

let vozes = [];       // vozes em inglês, da melhor para a pior
let falaAtual = null; // guarda a fala: sem referência, o Chrome pode descartá-la antes do fim

function notaDaVoz(voz) {
  return (VOZES_NATURAIS.test(voz.name) ? 100 : 0)
    + (VOZES_BOAS.test(voz.name) ? 50 : 0)
    + (/^en[-_]US/i.test(voz.lang) ? 30 : 0);
}

const vozEscolhida = () => vozes.find((v) => v.voiceURI === estado.voz) || vozes[0] || null;

/** Recarrega a lista de vozes e preenche o select. */
function carregarVozes() {
  const select = $("voz");
  vozes = temVoz
    ? speechSynthesis.getVoices()
        .filter((v) => /^en([-_]|$)/i.test(v.lang) && !VOZES_RUINS.test(v.name))
        .sort((a, b) => notaDaVoz(b) - notaDaVoz(a))
    : [];

  select.disabled = vozes.length === 0;
  if (!vozes.length) {
    select.innerHTML = `<option>${temVoz ? "Voz padrão do sistema" : "Voz indisponível neste navegador"}</option>`;
    return;
  }
  select.innerHTML = vozes.map((v, i) =>
    `<option value="${escapar(v.voiceURI)}">${i === 0 ? "★ " : ""}${escapar(v.name)} (${escapar(v.lang)})</option>`
  ).join("");
  select.value = vozEscolhida().voiceURI;
}

function calar() {
  if (temVoz) speechSynthesis.cancel();
}

/** Fala um texto em inglês. A promessa termina junto com a fala (ou após 5 s, por segurança). */
function falar(texto) {
  if (!temVoz) return Promise.resolve();
  calar();
  const fala = new SpeechSynthesisUtterance(texto);
  const voz = vozEscolhida();
  if (voz) fala.voice = voz;
  fala.lang = voz ? voz.lang.replace("_", "-") : "en-US";
  fala.rate = estado.velocidade;
  falaAtual = fala;

  const fim = new Promise((resolver) => { fala.onend = fala.onerror = resolver; });
  // Pequena pausa: alguns navegadores ignoram speak() logo depois de cancel()
  setTimeout(() => { if (falaAtual === fala) speechSynthesis.speak(fala); }, 60);
  return Promise.race([fim, esperar(5000)]);
}

/* ---------- 6. Sons ---------- */
let audio = null;

function tocarNota(frequencia, inicio, duracao, tipo) {
  const oscilador = audio.createOscillator();
  const volume = audio.createGain();
  const t = audio.currentTime + inicio;
  oscilador.type = tipo;
  oscilador.frequency.value = frequencia;
  volume.gain.setValueAtTime(0.18, t);
  volume.gain.exponentialRampToValueAtTime(0.001, t + duracao);
  oscilador.connect(volume).connect(audio.destination);
  oscilador.start(t);
  oscilador.stop(t + duracao);
}

/** Som agudo no acerto, grave no erro. */
function tocarSom(acertou) {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === "suspended") audio.resume();
    if (acertou) {
      tocarNota(880, 0, 0.12, "triangle");
      tocarNota(1319, 0.09, 0.2, "triangle");
    } else {
      tocarNota(175, 0, 0.18, "square");
      tocarNota(117, 0.14, 0.28, "square");
    }
  } catch (erro) {
    console.warn("Som indisponível.", erro);
  }
}

/* ---------- 7. Rodada ---------- */
let direcao = EN_PT;
let rodada = criarRodada([]);

/** Cada pergunta guarda a palavra e a direção sorteada (que varia no modo Misturado). */
function criarRodada(palavras) {
  const perguntas = palavras.map((palavra) => ({
    palavra,
    ...(direcao === MISTURADO ? (Math.random() < 0.5 ? EN_PT : PT_EN) : direcao),
  }));
  return { perguntas, atual: 0, dePrimeira: 0, erros: 0, respondida: false, terminou: false };
}

/** Começa uma rodada nova. Trocar o objeto `rodada` também cancela avanços pendentes da antiga. */
function iniciarRodada({ focar = false } = {}) {
  calar();
  falaAtual = null;
  rodada = criarRodada(sortearRodada(estado.minhas));
  if (rodada.perguntas.length) mostrarPergunta();
  else mostrarVazio();
  if (focar && rodada.perguntas.length) $("resposta").focus({ preventScroll: true });
}

const perguntaAtual = () => rodada.perguntas[rodada.atual];

/** Alterna entre a pergunta e o painel de fim de rodada (ou de lista vazia). */
function mostrarPainel(id) {
  $("pergunta").hidden = id !== "pergunta";
  $("resultado").hidden = id !== "resultado";
  $("andamento").hidden = id !== "pergunta";
}

function atualizarAndamento() {
  const total = rodada.perguntas.length;
  const feitas = rodada.atual + (rodada.respondida ? 1 : 0);
  $("contador").textContent = `${rodada.atual + 1} / ${total}`;
  $("barra-cheia").style.width = `${(feitas / total) * 100}%`;
  $("barra").setAttribute("aria-valuemax", total);
  $("barra").setAttribute("aria-valuenow", feitas);
}

/** Preenche a pergunta. O campo de texto é sempre o mesmo elemento:
    recriá-lo fecharia o teclado do celular a cada palavra. */
function mostrarPergunta() {
  const { palavra, de, para } = perguntaAtual();
  const campo = $("resposta");
  rodada.erros = 0;
  rodada.respondida = false;

  mostrarPainel("pergunta");
  atualizarAndamento();
  $("pergunta").classList.remove("pulo", "tremida");
  $("instrucao").innerHTML = `Traduza para o <strong>${NOME_IDIOMA[para]}</strong>`;
  $("palavra").textContent = principal(palavra[de]);
  $("palavra").lang = CODIGO_IDIOMA[de];
  $("ouvir").hidden = de !== "en"; // de português para inglês, ouvir entregaria a resposta
  $("retorno").textContent = "";

  campo.value = "";
  campo.className = "";
  campo.lang = CODIGO_IDIOMA[para];
  campo.setAttribute("aria-label", `Sua resposta em ${NOME_IDIOMA[para]}`);
  $("conferir").setAttribute("aria-disabled", "false");
}

/** Fim da rodada. Como toda palavra termina certa, conta o que foi acertado de primeira. */
function mostrarResultado(focar) {
  rodada.terminou = true;
  const total = rodada.perguntas.length;
  const porcentagem = Math.round((rodada.dePrimeira / total) * 100);
  const mensagem =
    porcentagem === 100 ? "Perfeito!" :
    porcentagem >= 70 ? "Mandou bem!" :
    porcentagem >= 40 ? "Bom treino!" : "Continue praticando!";

  $("resultado").innerHTML = `
    <h2>${mensagem}</h2>
    <p class="porcentagem">${porcentagem}%</p>
    <p>Você acertou ${rodada.dePrimeira} de ${total} de primeira.</p>
    <button class="botao verde" type="button" data-acao="de-novo">Jogar de novo</button>`;
  mostrarPainel("resultado");
  if (focar) $("resultado").querySelector("button").focus({ preventScroll: true });
}

/** Aparece enquanto não há nenhuma palavra cadastrada. */
function mostrarVazio() {
  $("resultado").innerHTML = `
    <h2>Adicione suas palavras</h2>
    <p>O jogo usa só as palavras que você cadastrar.</p>
    <button class="botao azul" type="button" data-acao="adicionar">Adicionar palavras</button>`;
  mostrarPainel("resultado");
}

/* ---------- 8. Respostas e dicas ---------- */

/** Dica progressiva: 1º erro, a primeira letra; 2º, metade; 3º em diante, tudo.
    Espaços e pontuação ficam visíveis. O "to " dos verbos sai, pois não é exigido. */
function montarDica(texto, idioma, erros) {
  let resposta = semParenteses(principal(texto));
  if (idioma === "en") resposta = resposta.replace(/^to\s+/i, "");
  const total = resposta.match(/[\p{L}\p{N}]/gu).length;
  let visiveis = erros === 1 ? 1 : erros === 2 ? Math.ceil(total / 2) : total;
  return resposta.replace(/[\p{L}\p{N}]/gu, (letra) => (visiveis-- > 0 ? letra : "_"));
}

/** Mostra uma mensagem e, se já houve erro, a dica atual. */
function mostrarRetorno(mensagem) {
  const { palavra, para } = perguntaAtual();
  const dica = rodada.erros
    ? `<span class="dica" lang="${CODIGO_IDIOMA[para]}">${escapar(montarDica(palavra[para], para, rodada.erros))}</span>`
    : "";
  $("retorno").innerHTML = `<span>${mensagem}</span>${dica}`;
}

function conferirResposta(evento) {
  evento.preventDefault();
  if (rodada.respondida || rodada.terminou) return;
  const { palavra, para } = perguntaAtual();
  const digitado = normalizar($("resposta").value, para);

  if (!digitado) mostrarRetorno("Digite sua resposta."); // campo vazio não conta como erro
  else if (formasAceitas(palavra[para], para).has(digitado)) return acertar();
  else errar();
  $("resposta").focus({ preventScroll: true });
}

/** Erro: a palavra continua na tela, com uma dica maior a cada tentativa. */
function errar() {
  rodada.erros++;
  if (rodada.erros === 1) { // só o primeiro erro pesa na memória e na sequência
    sequencia = 0;
    registrarMemoria(perguntaAtual().palavra, false);
    salvar();
    atualizarPlacar();
    mostrarPalavras();
  }
  mostrarRetorno(rodada.erros < 3
    ? "Não é isso, tente de novo!"
    : "Não é isso, tente de novo! Digite a resposta para continuar:");
  $("resposta").className = "errada";
  $("resposta").select(); // basta digitar para substituir a tentativa
  animar(false);
  tocarSom(false);
}

/** Acerto: pontua, fala a palavra em inglês e avança sozinho. */
async function acertar() {
  const estaRodada = rodada;
  const { palavra } = perguntaAtual();
  const dePrimeira = rodada.erros === 0;
  const pontos = dePrimeira ? PONTOS_DE_PRIMEIRA : PONTOS_COM_ERRO;
  rodada.respondida = true;
  estado.pontos += pontos;

  if (dePrimeira) {
    rodada.dePrimeira++;
    sequencia++;
    estado.recorde = Math.max(estado.recorde, sequencia);
    registrarMemoria(palavra, true);
  }
  salvar();

  const listar = (texto) => escapar(alternativas(texto).slice(0, 3).join(" / "));
  $("retorno").innerHTML = `<span>${dePrimeira ? "Isso!" : "Agora sim!"} +${pontos} pontos</span>
    <span><span lang="en">${listar(palavra.en)}</span> = ${listar(palavra.pt)}</span>`;
  $("resposta").className = "certa";
  $("conferir").setAttribute("aria-disabled", "true");
  atualizarPlacar();
  atualizarAndamento();
  mostrarPalavras();
  animar(true);
  tocarSom(true);

  await Promise.all([esperar(ESPERA_ACERTO), falar(principal(palavra.en))]);
  if (rodada !== estaRodada) return; // o jogador começou outra rodada enquanto isso

  // Só mexe no foco se ele estava no jogo, para não atrapalhar outro campo
  const focar = $("jogo").contains(document.activeElement);
  rodada.atual++;
  if (rodada.atual === rodada.perguntas.length) return mostrarResultado(focar);
  mostrarPergunta();
  if (focar) $("resposta").focus({ preventScroll: true });
}

/** Faz a pergunta e o mascote pularem (acerto) ou tremerem (erro). */
function animar(acertou) {
  for (const elemento of [$("pergunta"), $("mascote")]) {
    elemento.classList.remove("pulo", "tremida");
    elemento.getBoundingClientRect(); // reinicia a animação se ela ainda estiver rodando
    elemento.classList.add(acertou ? "pulo" : "tremida");
  }
}

/* ---------- 9. Cadastro de palavras ---------- */

/** Cadastra uma palavra ou, se ela já existe em inglês, atualiza a tradução.
    Devolve "adicionada", "atualizada" ou "invalida". */
function cadastrar(en, pt) {
  const limpar = (texto) => texto.trim().replace(/\s+/g, " ");
  const nova = { en: limpar(en), pt: limpar(pt) };
  if (!principal(nova.en) || !principal(nova.pt)) return "invalida";

  const chave = chaveDe(nova);
  const existente = estado.minhas.find((p) => chaveDe(p) === chave)
    || estado.minhas.find((p) => alternativas(p.en).some((a) => normalizar(a) === chave));
  if (!existente) {
    estado.minhas.push(nova);
    return "adicionada";
  }

  existente.pt = nova.pt;
  // O inglês só muda se vieram alternativas novas; senão, as antigas seriam perdidas
  if (alternativas(nova.en).length > 1) {
    const memoria = memoriaDe(existente);
    delete estado.memoria[chaveDe(existente)];
    existente.en = nova.en;
    estado.memoria[chave] = memoria; // o nível de memória continua o mesmo
  }
  return "atualizada";
}

/** Salva e mostra o resultado do cadastro, encaixando as mudanças na rodada atual. */
function concluirCadastro() {
  salvar();
  mostrarPalavras();
  if (!rodada.perguntas.length) return iniciarRodada();
  if (rodada.terminou || rodada.respondida || rodada.erros) return;
  if (rodada.atual === 0) iniciarRodada(); // ainda não começou: inclui as palavras novas
  else mostrarPergunta();                  // a tradução na tela pode ter mudado
}

const avisar = (texto) => { $("aviso-palavra").textContent = texto; };
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

function adicionarUma(evento) {
  evento.preventDefault();
  const en = $("nova-en").value;
  const resultado = cadastrar(en, $("nova-pt").value);
  if (resultado === "invalida") return avisar("Preencha os dois campos com letras ou números.");

  concluirCadastro();
  avisar(resultado === "adicionada"
    ? `"${principal(en)}" foi adicionada.`
    : `"${principal(en)}" já existia: a tradução foi atualizada.`);
  evento.target.reset();
  $("nova-en").focus();
}

/** Lê uma palavra por linha, no formato "inglês = português".
    As linhas com problema ficam no campo, para o jogador corrigir. */
function adicionarVarias(evento) {
  evento.preventDefault();
  const total = { adicionada: 0, atualizada: 0 };
  const comProblema = [];
  for (const linha of $("varias").value.split(/\r?\n/).filter((l) => l.trim())) {
    const [en, ...resto] = linha.split("=");
    const resultado = cadastrar(en, resto.join("="));
    if (resultado === "invalida") comProblema.push(linha);
    else total[resultado]++;
  }

  const partes = [];
  if (total.adicionada) partes.push(`${plural(total.adicionada, "palavra adicionada", "palavras adicionadas")}.`);
  if (total.atualizada) partes.push(`${plural(total.atualizada, "tradução atualizada", "traduções atualizadas")}.`);
  if (comProblema.length) {
    partes.push(`${plural(comProblema.length, "linha ficou", "linhas ficaram")} no campo: use o formato "inglês = português".`);
  }
  if (total.adicionada || total.atualizada) concluirCadastro();
  avisar(partes.join(" ") || "Escreva pelo menos uma linha no formato \"inglês = português\".");
  $("varias").value = comProblema.join("\n");
}

function removerPalavra(evento) {
  const botao = evento.target.closest("[data-indice]");
  if (!botao) return;
  const indice = Number(botao.dataset.indice);
  const [removida] = estado.minhas.splice(indice, 1);
  delete estado.memoria[chaveDe(removida)];
  salvar();
  mostrarPalavras();
  $("aviso-lista").textContent = `"${principal(removida.en)}" foi removida.`;

  // O botão clicado deixou de existir: passa o foco ao vizinho ou, sem nenhum, ao formulário
  const botoes = $("lista-palavras").querySelectorAll(".remover");
  (botoes[Math.min(indice, botoes.length - 1)] || $("nova-en")).focus({ preventScroll: true });

  // Se a palavra estava na rodada em andamento, sorteia outra rodada
  if (!estado.minhas.length || (!rodada.terminou && rodada.perguntas.some((p) => p.palavra === removida))) {
    iniciarRodada();
  }
}

/** Lista as palavras com o nível em bolinhas e atualiza a barra de dominadas. */
function mostrarPalavras() {
  const listar = (texto) => escapar(alternativas(texto).join(" / "));
  const total = estado.minhas.length;
  const feitas = estado.minhas.filter(dominada).length;
  $("dominadas").textContent = `${feitas}/${total}`;
  $("dominadas-barra").style.width = total ? `${(feitas / total) * 100}%` : "0";

  $("lista-palavras").innerHTML = estado.minhas.map((p, i) => {
    const nivel = Math.min(memoriaDe(p).seguidos, ACERTOS_PARA_DOMINAR);
    const bolinhas = "●".repeat(nivel) + "○".repeat(ACERTOS_PARA_DOMINAR - nivel);
    return `<li>
      <div class="textos"><strong lang="en">${listar(p.en)}</strong><span>${listar(p.pt)}</span></div>
      <span class="nivel" role="img" aria-label="Nível ${nivel} de ${ACERTOS_PARA_DOMINAR}">${bolinhas}</span>
      <button class="remover" type="button" data-indice="${i}"
        aria-label="Remover ${escapar(principal(p.en))}">Remover</button>
    </li>`;
  }).join("") || `<li class="vazia">As palavras que você adicionar aparecem aqui.</li>`;
}

/* ---------- 10. Painéis, eventos e início ---------- */
function atualizarPlacar() {
  $("pontos").textContent = estado.pontos.toLocaleString("pt-BR");
  $("sequencia").textContent = sequencia;
  $("recorde").textContent = estado.recorde;
}

function mostrarDirecoes() {
  $("direcoes").innerHTML = DIRECOES.map((d) => `
    <button class="botao direcao" type="button" role="tab" id="aba-${d.id}" aria-controls="jogo"
      data-direcao="${d.id}">${d.nome}</button>`).join("");
}

function marcarDirecao() {
  for (const aba of $("direcoes").children) {
    const ativa = aba.dataset.direcao === direcao.id;
    aba.setAttribute("aria-selected", ativa);
    aba.tabIndex = ativa ? 0 : -1; // padrão de abas: Tab entra, as setas navegam
  }
}

/** Com mouse, já deixa o cursor no campo. No toque e no teclado, o foco fica onde está. */
const cliqueDeMouse = (evento) => evento.detail > 0 && matchMedia("(hover: hover) and (pointer: fine)").matches;

function trocarDirecao(nova, focar) {
  direcao = nova;
  marcarDirecao();
  iniciarRodada({ focar });
}

function mostrarVelocidade() {
  $("velocidade").value = estado.velocidade;
  $("velocidade-valor").textContent = `${estado.velocidade.toFixed(1)}x`;
}

function ligarEventos() {
  $("direcoes").addEventListener("click", (e) => {
    const aba = e.target.closest("[data-direcao]");
    if (aba) trocarDirecao(DIRECOES.find((d) => d.id === aba.dataset.direcao), cliqueDeMouse(e));
  });
  $("direcoes").addEventListener("keydown", (e) => {
    const passo = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!passo) return;
    e.preventDefault();
    trocarDirecao(DIRECOES[(DIRECOES.indexOf(direcao) + passo + DIRECOES.length) % DIRECOES.length]);
    $(`aba-${direcao.id}`).focus();
  });
  $("form-resposta").addEventListener("submit", conferirResposta);
  // Depois do acerto o campo trava; "readonly" fecharia o teclado do celular
  $("resposta").addEventListener("beforeinput", (e) => { if (rodada.respondida) e.preventDefault(); });
  $("resposta").addEventListener("input", (e) => e.target.classList.remove("errada"));
  $("ouvir").addEventListener("click", () => {
    if (!rodada.respondida) falar(principal(perguntaAtual().palavra.en));
  });
  $("resultado").addEventListener("click", (e) => {
    const acao = e.target.closest("[data-acao]")?.dataset.acao;
    if (acao === "de-novo") iniciarRodada({ focar: true });
    if (acao === "adicionar") $("nova-en").focus();
  });

  $("voz").addEventListener("change", (e) => {
    estado.voz = e.target.value;
    salvar();
  });
  $("velocidade").addEventListener("input", (e) => {
    estado.velocidade = Number(e.target.value);
    mostrarVelocidade();
    salvar();
  });
  $("testar-voz").addEventListener("click", () => falar("Hello! Let's learn English together."));

  $("form-palavra").addEventListener("submit", adicionarUma);
  $("form-varias").addEventListener("submit", adicionarVarias);
  $("lista-palavras").addEventListener("click", removerPalavra);

  // Em muitos navegadores as vozes chegam só depois que a página carrega
  if (temVoz) speechSynthesis.onvoiceschanged = carregarVozes;
}

carregar();
mostrarDirecoes();
marcarDirecao();
ligarEventos();
carregarVozes();
mostrarVelocidade();
atualizarPlacar();
mostrarPalavras();
iniciarRodada();
