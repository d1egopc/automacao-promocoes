"use strict";

const { createHash } = require("node:crypto");
const janelasTraceIngresso = new Map();

function listenerCountSeguro(ev, evento) {
  if (!ev || !evento) return null;
  if (typeof ev.listenerCount === "function") return ev.listenerCount(evento);
  if (typeof ev.listeners === "function") return ev.listeners(evento).length;
  return null;
}

function criarEstadoListeners(sock) {
  if (!sock || typeof sock !== "object") return {};
  if (!sock.__optimusListeners || typeof sock.__optimusListeners !== "object") {
    Object.defineProperty(sock, "__optimusListeners", {
      value: {},
      enumerable: false,
      configurable: true,
      writable: true
    });
  }
  return sock.__optimusListeners;
}

// Baileys 6.7.22 schedules encrypted CB:message work synchronously on its
// processingMutex. That FIFO outlives ws.close(). Mark only this dispatch,
// never receipts, app state, notifications or work already running.
const guardedSockets = new WeakSet();
function protegerFilaDeEntrada(sock, isCurrent, sessaoId, socketGeracao, logger) {
  const { ws, processingMutex: queue } = sock;
  const event = "CB:message";
  if (guardedSockets.has(sock) || typeof ws?.emit !== "function" ||
      typeof ws.listeners !== "function" || typeof queue?.mutex !== "function") return;
  if (!Object.isExtensible(ws) || Object.getOwnPropertyDescriptor(queue, "mutex")?.writable !== true ||
      Object.getOwnPropertyDescriptor(ws, "emit")?.writable === false) return;
  const listeners = ws.listeners(event);
  if (listeners.length !== 1) return;
  const native = listeners[0], emit = ws.emit, mutex = queue.mutex;
  let dispatch = false, cancelled = 0;
  function scopedEmit(name, ...args) {
    const previous = dispatch;
    try {
      dispatch = false;
      if (this === ws && name === event && Array.isArray(args[0]?.content)) {
        const current = ws.listeners(event);
        dispatch = current.length === 1 && current[0] === native &&
          args[0].content.some(part => part?.tag === "enc" &&
            ["msg", "pkmsg", "skmsg"].includes(part.attrs?.type));
      }
      return emit.call(this, name, ...args);
    } finally {
      dispatch = previous;
    }
  }
  function scopedMutex(work, ...args) {
    if (!dispatch || this !== queue || typeof work !== "function")
      return mutex.call(this, work, ...args);
    dispatch = false;
    return mutex.call(this, function (...params) {
      if (ws.isClosed !== true || isCurrent()) return work.apply(this, params);
      // No ACK, retry, synthetic ciphertext error or state write on a dead
      // transport. Return through Baileys' normal completion/buffer flush.
      if (++cancelled === 1) setImmediate(() => {
        const sessionRef = createHash("sha256").update(String(sessaoId)).digest("hex").slice(0, 12);
        logger?.log?.("[WHATSAPP-CLOSED-QUEUE]", JSON.stringify({ sessionRef, socketGeracao, cancelled }));
        cancelled = 0;
      });
    }, ...args);
  }
  queue.mutex = scopedMutex;
  ws.emit = scopedEmit;
  guardedSockets.add(sock);
}

function marcarSocketAtual({ sessoes = {}, geracoes = {}, sessaoId = "", sock, logger = console, motivo = "" } = {}) {
  if (!sessaoId || !sock) {
    return { ok: false, motivo: "sessao_ou_socket_ausente" };
  }

  const socketGeracao = Number(geracoes[sessaoId] || 0) + 1;
  geracoes[sessaoId] = socketGeracao;

  Object.defineProperty(sock, "__optimusSocketGeracao", {
    value: socketGeracao,
    enumerable: false,
    configurable: true,
    writable: true
  });

  sessoes[sessaoId] = sock;
  protegerFilaDeEntrada(sock, () => socketEhAtual(sessoes, sessaoId, sock), sessaoId, socketGeracao, logger);

  logger?.log?.("[WHATSAPP-SOCKET-ATUAL]", JSON.stringify({
    sessaoId,
    socketGeracao,
    motivo: motivo || "socket_atualizado"
  }));

  return { ok: true, socketGeracao };
}

function socketEhAtual(sessoes = {}, sessaoId = "", sock) {
  return Boolean(sessaoId && sock && sessoes[sessaoId] === sock);
}

function diagnosticarEntradaUpsert({ workspaceId = "", sessaoId = "", socketGeracao = "", messages = [], type = "", logger = console, env = process.env, agoraMs = Date.now() } = {}) {
  if (!workspaceId || !sessaoId || env.OPTIMUS_MENSAGEIRO_V3_DIAGNOSTIC_WORKSPACE !== workspaceId ||
      env.OPTIMUS_MENSAGEIRO_V3_DIAGNOSTIC_SESSION !== sessaoId) return 0;

  const chave = `${workspaceId}:${sessaoId}`;
  let janela = janelasTraceIngresso.get(chave);
  if (!janela || agoraMs - janela.inicio >= 60_000) {
    janela = { inicio: agoraMs, emitidos: 0 };
    janelasTraceIngresso.set(chave, janela);
  }

  const lote = Array.isArray(messages) ? messages : [];
  const tipoEvento = type === "notify" || type === "append" ? type : "outro";
  const totalMensagens = lote.length;
  let registrados = 0;
  for (const mensagem of lote.length ? lote : [null]) {
    if (janela.emitidos >= 120) break;
    try {
      const grupoId = String(mensagem?.key?.remoteJid || "");
      const groupHash = grupoId.endsWith("@g.us")
        ? createHash("sha256").update(grupoId).digest("hex").slice(0, 12)
        : "";
      const messageId = String(mensagem?.key?.id || "");
      const messageHash = messageId
        ? createHash("sha256").update(messageId).digest("hex").slice(0, 12)
        : "";
      logger?.warn?.("[MENSAGEIRO-V3-UPSERT-INGRESS]", JSON.stringify({
        at: new Date(agoraMs).toISOString(),
        workspaceId,
        sessaoId,
        socketGeracao,
        tipoEvento,
        totalMensagens,
        groupHash,
        messageHash,
        fromMe: typeof mensagem?.key?.fromMe === "boolean" ? mensagem.key.fromMe : null,
        stage: "listener_entry",
        reason: "before_filters"
      }));
      registrados++;
    } catch (_) {
      // A telemetria nunca pode bloquear o despacho de mensagens.
    } finally {
      janela.emitidos++;
    }
  }
  return registrados;
}

function registrarListenerUnicoSocket({
  sock,
  evento = "",
  chave = "",
  handler,
  logger = console,
  sessaoId = "",
  socketGeracao = "",
  motivoRegistro = "",
  onInvoke
} = {}) {
  if (!sock?.ev || typeof sock.ev.on !== "function" || !evento || typeof handler !== "function") {
    return { ok: false, registrado: false, motivo: "socket_ou_handler_invalido" };
  }

  const estado = criarEstadoListeners(sock);
  const chaveListener = chave || evento;
  const totalAntes = listenerCountSeguro(sock.ev, evento);
  const anterior = estado[chaveListener];
  const mesmoRegistro = anterior?.emissor === sock.ev && anterior?.evento === evento;
  const listaDisponivel = typeof sock.ev.listeners === "function";
  const handlerPresente = listaDisponivel && mesmoRegistro
    ? sock.ev.listeners(evento).includes(anterior.handler)
    : null;

  if (anterior && anterior.evento !== evento) {
    return { ok: false, registrado: false, motivo: "chave_listener_em_uso" };
  }

  if (mesmoRegistro && handlerPresente === true) {
    logger?.log?.("[WHATSAPP-LISTENER-UPSERT]", JSON.stringify({
      sessaoId,
      socketGeracao,
      evento,
      listenerUpsertRegistrado: false,
      motivoRegistro: motivoRegistro || "ja_registrado",
      totalListeners: totalAntes,
      contagemDisponivel: totalAntes !== null
    }));
    return { ok: true, registrado: false, totalListeners: totalAntes };
  }

  // Baileys 6.7.22 nao expoe listeners/listenerCount. Reinstalar somente o
  // nosso callback com off/on permite recuperar removeAllListeners sem duplicar.
  // Ambos sao sincronicos; nenhum evento pode intercalar a troca neste tick.
  if (anterior && typeof anterior.emissor?.off !== "function") {
    return { ok: false, registrado: false, motivo: "remocao_listener_indisponivel" };
  }
  const emissor = sock.ev;
  const handlerAtual = (...args) => {
    const emitterCurrent = sock.ev === emissor;
    const callbackCurrent = estado[chaveListener]?.handler === handlerAtual;
    // Optional metadata hook on the existing wrapper, before its own fences.
    // Never forward payloads or let observability change listener behavior.
    if (typeof onInvoke === "function") {
      try { onInvoke({ emitter: emissor, emitterCurrent, callbackCurrent }); } catch (_) {}
    }
    if (!emitterCurrent || !callbackCurrent) return;
    return handler(...args);
  };
  try {
    if (anterior) anterior.emissor.off(anterior.evento, anterior.handler);
    emissor.on(evento, handlerAtual);
  } catch (_) {
    delete estado[chaveListener];
    return { ok: false, registrado: false, motivo: "falha_registro_listener" };
  }
  estado[chaveListener] = { emissor, evento, handler: handlerAtual };

  const totalDepois = listenerCountSeguro(emissor, evento);
  logger?.log?.("[WHATSAPP-LISTENER-UPSERT]", JSON.stringify({
    sessaoId,
    socketGeracao,
    evento,
    listenerUpsertRegistrado: true,
    motivoRegistro: motivoRegistro || "registrado",
    totalListeners: totalDepois,
    contagemDisponivel: totalDepois !== null
  }));

  return { ok: true, registrado: true, totalListeners: totalDepois };
}

module.exports = {
  listenerCountSeguro,
  marcarSocketAtual,
  registrarListenerUnicoSocket,
  socketEhAtual,
  diagnosticarEntradaUpsert
};
