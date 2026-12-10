"use strict";

// Shared interpretation only. Commercial facts always come from this profile's
// saved configuration; no network, generated prices or cross-tenant knowledge.
const normalizar = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim().slice(0, 1000);
const ALIASES = Object.freeze({vc:"voce",vcs:"voces",vce:"voce",q:"que",oq:"o que",eh:"e",tb:"tambem",tbm:"tambem",
  obg:"obrigado",obgd:"obrigado",vlw:"valeu",pfv:"por favor",pf:"por favor",blz:"beleza",bomdia:"bom dia",boanoite:"boa noite",
  precos:"preco",valores:"valor",pagto:"pagamento",pgto:"pagamento",qto:"quanto",qt:"quanto",entregam:"entrega",entregas:"entrega"});
const normalizarFrase = value => normalizar(value).split(" ").map(word => ALIASES[word] || word).join(" ");
const BIBLIOTECA = Object.freeze([
  ["humano", ["falar com atendente", "falar com uma pessoa", "falar com humano", "atendimento humano", "quero um atendente", "atendente", "humano"]],
  ["saudacao", ["bom dia", "boa tarde", "boa noite", "oi", "ola", "e ai", "opa", "oie", "alo", "tudo bem", "tudo bom", "como vai"]],
  ["apresentacao", ["qual seu nome", "quem esta falando", "quem e voce", "me chamo", "meu nome e", "sou o", "sou a", "sou"]],
  ["preco", ["quanto custa", "qual o preco", "qual valor", "qual e o valor", "quanto fica", "preco", "valor"]],
  ["desconto", ["tem desconto", "tem promocao", "faz desconto", "algum cupom", "desconto", "promocao", "oferta", "cupom"]],
  ["disponibilidade", ["tem disponivel", "tem estoque", "ainda tem", "esta disponivel", "disponibilidade", "disponivel", "em estoque"]],
  ["pagamento", ["como pagar", "aceita pix", "aceita cartao", "formas de pagamento", "forma de pagamento", "parcela", "parcelamento", "pagamento", "boleto"]],
  ["entrega", ["faz entrega", "entrega para", "qual o frete", "prazo de entrega", "envia para", "entrega", "frete", "retirada"]],
  ["localizacao", ["onde fica", "qual endereco", "qual a localizacao", "endereco", "localizacao", "horario de funcionamento", "que horas abre"]],
  ["interesse", ["tenho interesse", "quero comprar", "quero contratar", "estou procurando", "preciso de", "quero esse", "quero essa", "me interessa"]],
  ["catalogo", ["quais produtos", "quais servicos", "o que vende", "o que voces fazem", "ver produtos", "ver catalogo", "catalogo", "servicos", "produtos"]],
  ["link", ["manda o link", "envia o link", "qual o link", "link", "site"]],
  ["duvida", ["tenho uma duvida", "como funciona", "pode explicar", "preciso de ajuda", "nao entendi", "duvida", "ajuda"]],
  ["agradecimento", ["muito obrigado", "muito obrigada", "obrigado", "obrigada", "valeu", "agradeco"]],
  ["despedida", ["ate mais", "ate logo", "ate amanha", "tchau", "falou"]],
  ["confirmacao", ["sim", "claro", "pode ser", "quero sim", "isso mesmo", "beleza", "certo", "ok", "pode mandar"]],
  ["negativa", ["nao", "agora nao", "nao quero", "nao obrigado", "nao obrigada"]],
  ["continuidade", ["e esse", "e essa", "e sobre isso", "mais detalhes", "me fala mais", "esse mesmo", "essa mesma"]]
]);
const TERMOS_INTENCAO = new Set(BIBLIOTECA.flatMap(([,frases])=>frases.flatMap(frase=>normalizarFrase(frase).split(" "))));
const STOP = new Set("a o as os de da do das dos um uma e que eu voce voces quero gostaria saber sobre para por com me esse essa isso qual quanto tem esta no na em".split(" "));
function erroPequeno(a,b) {
  if(a===b)return true;if(a.length<4 || Math.abs(a.length-b.length)>1)return false;
  let i=0,j=0,erros=0;while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;continue;}if(++erros>1)return false;if(a.length>=b.length)i++;if(b.length>=a.length)j++;}
  return erros+Number(i<a.length||j<b.length)<=1;
}
function contem(frase,expressao) {
  const a=normalizarFrase(frase).split(" "),b=normalizarFrase(expressao).split(" ");
  if(!b[0]||b.length>a.length)return false;
  for(let i=0;i<=a.length-b.length;i++)if(b.every((word,j)=>erroPequeno(a[i+j],word)))return true;
  return false;
}
function interpretar(texto,contexto={}) {
  const frase=normalizarFrase(texto);if(!frase)return {intencao:"desconhecida"};
  let melhor={intencao:"desconhecida",score:0};
  for(const [intencao,expressoes] of BIBLIOTECA)for(const expressao of expressoes){
    const valor=normalizarFrase(expressao),exato=frase===valor;
    // A short acknowledgement only carries intent when it is the complete reply.
    if(["saudacao","confirmacao","negativa","despedida","agradecimento"].includes(intencao)&&!exato&&frase.split(" ").length>5)continue;
    if(contem(frase,valor)){const social=["saudacao","apresentacao","agradecimento","despedida"].includes(intencao);const score=(social&&!exato?1:valor.split(" ").length*5+Number(exato)*10)+(intencao==="humano"?30:0);if(score>melhor.score)melhor={intencao,score};}
  }
  if(["confirmacao","continuidade"].includes(melhor.intencao))return {...melhor,assunto:contexto.assunto||"",produtoId:contexto.produtoId||""};
  if(melhor.intencao==="humano" && /\bnao (quero|preciso de|desejo) (um |uma )?(atendente|humano|pessoa)\b/.test(frase))return {intencao:"negativa"};
  return melhor;
}
const textoCurto=(v,max=2000)=>typeof v==="string"?v.trim().slice(0,max):"";
function normalizarInteligencia(value={}) {
  const v=value&&typeof value==="object"&&!Array.isArray(value)?value:{};
  const catalogo=(Array.isArray(v.catalogo)?v.catalogo:[]).slice(0,50).map((p,i)=>({
    id:textoCurto(p?.id,80)||`item_${i}`,nome:textoCurto(p?.nome,150),tipo:p?.tipo==="servico"?"servico":"produto",
    descricao:textoCurto(p?.descricao),preco:textoCurto(p?.preco,150),disponibilidade:textoCurto(p?.disponibilidade,250),
    link:/^https?:\/\/[^\s]+$/i.test(p?.link||"")?textoCurto(p.link,1500):""
  })).filter(p=>p.nome);
  const respostas=v.respostas&&typeof v.respostas==="object"?v.respostas:{};
  return {nomeEmpresa:textoCurto(v.nomeEmpresa,150),segmento:textoCurto(v.segmento,150),informacoes:textoCurto(v.informacoes,4000),
    tom:["cordial","objetivo","informal"].includes(v.tom)?v.tom:"cordial",catalogo,
    respostas:Object.fromEntries(["pagamento","entrega","localizacao","desconto","disponibilidade"].map(k=>[k,textoCurto(respostas[k])]))};
}
function produtoDaConversa(texto,config,contexto={}) {
  const tokens=normalizarFrase(texto).split(" ").filter(x=>x.length>2&&!STOP.has(x)&&!TERMOS_INTENCAO.has(x));
  const candidatos=config.catalogo.map(p=>({p,score:normalizarFrase(p.nome).split(" ").filter(x=>!STOP.has(x)&&tokens.includes(x)).length})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score);
  if(candidatos.length&&(!candidatos[1]||candidatos[0].score>candidatos[1].score))return candidatos[0].p;
  if(candidatos.length)return null;
  if(tokens.length)return null;
  return config.catalogo.find(p=>p.id===contexto.produtoId)||null;
}
function responderLocal(texto,valor={},contexto={}) {
  const config=normalizarInteligencia(valor),leitura=interpretar(texto,contexto),intencao=leitura.intencao;
  const produto=produtoDaConversa(texto,config,contexto),nome=config.nomeEmpresa;
  const base={intencao,produtoId:produto?.id||contexto.produtoId||"",assunto:intencao};
  const resposta=(conteudo,patch={})=>({...base,respostas:[{tipo:"texto",conteudo,delaySegundos:0}],...patch});
  const humano=()=>resposta("Não tenho essa informação confirmada. Vou deixar esta conversa para um atendente.",{humano:true});
  if(intencao==="humano")return resposta("Claro. Vou deixar esta conversa para um atendente.",{humano:true});
  if(intencao==="saudacao"||intencao==="apresentacao")return resposta(`${config.tom==="informal"?"Oi!":"Olá!"}${nome?` Você está falando com o atendimento de ${nome}.`:""} Como posso ajudar?`);
  if(intencao==="agradecimento")return resposta(config.tom==="objetivo"?"À disposição.":"Por nada! Se precisar de mais alguma informação, estou à disposição.");
  if(intencao==="despedida")return resposta("Até mais! Obrigado pelo contato.",{produtoId:"",assunto:""});
  if(intencao==="negativa")return resposta("Tudo bem. Como posso ajudar?",{produtoId:"",assunto:""});
  if(intencao==="catalogo")return config.catalogo.length?resposta(`Temos estas opções cadastradas:\n${config.catalogo.map(p=>`• ${p.nome}`).join("\n")}\nSobre qual você gostaria de saber?`,{assunto:"produto"}):humano();
  if(intencao==="confirmacao" && contexto.assunto && contexto.assunto!=="produto")
    return resposta("Certo. Posso ajudar com mais alguma informação?",{assunto:contexto.assunto});
  if(["preco","disponibilidade","link","interesse","continuidade","confirmacao"].includes(intencao)){
    if(!produto){
      if(config.catalogo.length)return resposta("Sobre qual produto ou serviço você gostaria de conversar?",{assunto:"produto"});
      return humano();
    }
    const assunto=["confirmacao","continuidade"].includes(intencao)?contexto.assunto:intencao;
    if(assunto==="preco")return produto.preco?resposta(`${produto.nome}: ${produto.preco}.`,{assunto:"preco"}):humano();
    if(assunto==="disponibilidade")return produto.disponibilidade?resposta(`${produto.nome}: ${produto.disponibilidade}.`,{assunto:"disponibilidade"}):humano();
    if(assunto==="link")return produto.link?resposta(`${produto.nome}\n${produto.link}`,{assunto:"link"}):humano();
    return resposta(`${produto.nome}${produto.descricao?`: ${produto.descricao}`:""}. O que você gostaria de saber?`,{assunto:"produto"});
  }
  if(config.respostas[intencao])return resposta(config.respostas[intencao]);
  if(produto)return resposta(`${produto.nome}${produto.descricao?`: ${produto.descricao}`:""}. Quer saber preço, disponibilidade ou receber o link?`,{assunto:"produto"});
  if(intencao==="duvida"&&config.informacoes)return resposta(config.informacoes);
  return humano();
}
function encontrarFaqLocal(texto,gatilhos=[],contexto={}) {
  const leitura=interpretar(texto,contexto);
  if(leitura.intencao==="desconhecida")return null;
  const encontrados=gatilhos.filter(g=>g?.ativo!==false&&g.categoria==="faq").map(g=>{
    const frases=[...(g.palavrasObrigatorias||[]),...(g.palavrasOpcionais||[])];
    const match=frases.filter(frase=>interpretar(frase).intencao===leitura.intencao);
    const entidades=frases.flatMap(frase=>normalizarFrase(frase).split(" ")).filter(x=>x.length>2&&!STOP.has(x)&&!TERMOS_INTENCAO.has(x));
    const aceitas=entidades.every(x=>normalizarFrase(texto).split(" ").some(t=>erroPequeno(t,x)));
    return {g,score:aceitas?match.length+entidades.length*3:0};
  }).filter(x=>x.score>0).sort((a,b)=>b.score-a.score);
  return encontrados.length&&(!encontrados[1]||encontrados[0].score>encontrados[1].score)?encontrados[0].g:null;
}
module.exports={BIBLIOTECA,normalizarFrase,interpretar,responderLocal,normalizarInteligencia,contem,encontrarFaqLocal};
