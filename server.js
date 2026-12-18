import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { Chess } from 'chess.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STATIC_DIR = path.join(__dirname, 'public');

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const TIME_CONTROLS = {
  unlimited: { key: 'unlimited', initialMs: 0, incrementMs: 0, label: 'Sem limite' },
  '3+2': { key: '3+2', initialMs: 3 * 60 * 1000, incrementMs: 2 * 1000, label: '3+2 Blitz' },
  '5+0': { key: '5+0', initialMs: 5 * 60 * 1000, incrementMs: 0, label: '5+0 Blitz' },
  '10+0': { key: '10+0', initialMs: 10 * 60 * 1000, incrementMs: 0, label: '10+0 Rápida' },
  '15+10': { key: '15+10', initialMs: 15 * 60 * 1000, incrementMs: 10 * 1000, label: '15+10 Clássica' },
};

const PIECE_VALUES = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const PIECE_SORT_ORDER = { q: 1, r: 2, b: 3, n: 4, p: 5 };

function resolveCloudflaredBin(rawPath) {
  if (rawPath.includes('app.asar.unpacked')) {
    return rawPath;
  }
  return rawPath.replace('app.asar', 'app.asar.unpacked');
}

function sanitizeName(raw, fallback = 'Jogador') {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 24);
  return cleaned || fallback;
}

function sanitizePassword(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 32);
}

function resolveTimeControl(key) {
  if (typeof key === 'string' && TIME_CONTROLS[key]) {
    return { ...TIME_CONTROLS[key] };
  }
  return { ...TIME_CONTROLS.unlimited };
}

function createInitialClocks(tc) {
  if (!tc.initialMs) {
    return { w: null, b: null, lastTick: null };
  }
  return { w: tc.initialMs, b: tc.initialMs, lastTick: null };
}

function getLiveClocks(room) {
  if (!room.timeControl.initialMs) {
    return { w: null, b: null };
  }
  let w = room.clocks.w;
  let b = room.clocks.b;
  const historyLen = room.chess.history().length;
  if (room.status === 'playing' && historyLen > 0 && room.clocks.lastTick !== null) {
    const elapsed = Math.max(0, Date.now() - room.clocks.lastTick);
    const turn = room.chess.turn();
    if (turn === 'w') {
      w = Math.max(0, w - elapsed);
    } else {
      b = Math.max(0, b - elapsed);
    }
  }
  return { w, b };
}

function computeCapturedAndMaterial(chess) {
  const captured = { w: [], b: [] };
  let wCapturedValue = 0;
  let bCapturedValue = 0;

  const verboseHistory = chess.history({ verbose: true });
  for (const move of verboseHistory) {
    if (move.captured) {
      const piece = move.captured;
      if (move.color === 'w') {
        captured.w.push(piece);
        wCapturedValue += PIECE_VALUES[piece] || 0;
      } else {
        captured.b.push(piece);
        bCapturedValue += PIECE_VALUES[piece] || 0;
      }
    }
  }

  captured.w.sort((a, b) => (PIECE_SORT_ORDER[a] || 9) - (PIECE_SORT_ORDER[b] || 9));
  captured.b.sort((a, b) => (PIECE_SORT_ORDER[a] || 9) - (PIECE_SORT_ORDER[b] || 9));

  return {
    captured,
    materialDiff: wCapturedValue - bCapturedValue,
  };
}

function computeLegalMoves(room) {
  if (room.status !== 'playing') return {};
  const moves = room.chess.moves({ verbose: true });
  const map = {};
  for (const move of moves) {
    if (!map[move.from]) {
      map[move.from] = [];
    }
    const existing = map[move.from].find((item) => item.to === move.to);
    if (existing) {
      if (move.promotion) existing.promotion = true;
    } else {
      map[move.from].push({
        to: move.to,
        promotion: Boolean(move.promotion),
      });
    }
  }
  return map;
}

function buildRoomState(room) {
  const { captured, materialDiff } = computeCapturedAndMaterial(room.chess);
  const clocks = getLiveClocks(room);
  const spectators = [...room.spectators.values()].map((s) => ({ name: s.name }));
  const voiceUsers = [...room.voiceUsers.entries()].map(([id, u]) => ({
    id,
    name: u.name,
    role: u.role,
    muted: u.muted,
  }));

  return {
    code: room.code,
    hasPassword: Boolean(room.password),
    board: room.chess.board(),
    fen: room.chess.fen(),
    turn: room.chess.turn(),
    inCheck: room.chess.inCheck(),
    history: room.chess.history(),
    legalMoves: computeLegalMoves(room),
    captured,
    materialDiff,
    clocks,
    players: {
      w: room.players.w
        ? { name: room.players.w.name, connected: room.players.w.connected }
        : null,
      b: room.players.b
        ? { name: room.players.b.name, connected: room.players.b.connected }
        : null,
    },
    spectators,
    spectatorCount: spectators.length,
    voiceUsers,
    status: room.status,
    result: room.result,
    drawOffer: room.drawOffer,
    rematchVotes: [...room.rematchVotes],
    lastMove: room.lastMove,
    timeControl: {
      key: room.timeControl.key,
      initialMs: room.timeControl.initialMs,
      incrementMs: room.timeControl.incrementMs,
      label: room.timeControl.label,
    },
    chat: room.chat,
  };
}

function checkRateLimit(socket, bucket, maxCount, windowMs) {
  if (!socket.data.rateLimits) {
    socket.data.rateLimits = new Map();
  }
  const now = Date.now();
  const prev = socket.data.rateLimits.get(bucket) || [];
  const recent = prev.filter((ts) => now - ts < windowMs);
  if (recent.length >= maxCount) {
    socket.data.rateLimits.set(bucket, recent);
    return false;
  }
  recent.push(now);
  socket.data.rateLimits.set(bucket, recent);
  return true;
}

function isLocalhostRequest(req) {
  if (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']) {
    return false;
  }
  const addr = req.socket?.remoteAddress || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

export async function startVitoServer({ port = 0, host = '127.0.0.1' } = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: '*' },
  });

  const rooms = new Map();
  let activePort = Number(port) || 0;

  let tunnelProcess = null;
  let tunnelUrl = null;
  let tunnelSlug = null;
  let tunnelStartPromise = null;

  function generateRoomCode() {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let code = '';
      for (let i = 0; i < 6; i += 1) {
        code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
      }
      if (!rooms.has(code)) return code;
    }
    return `${Date.now().toString(36).toUpperCase().slice(-6)}`;
  }

  function broadcastRoomState(room) {
    io.to(room.code).emit('room_state', buildRoomState(room));
  }

  function getSocketRole(room, socket) {
    if (room.players.w && room.players.w.socketId === socket.id) return 'w';
    if (room.players.b && room.players.b.socketId === socket.id) return 'b';
    if (room.spectators.has(socket.id)) return 'spectator';
    return null;
  }

  function removeSocketFromCurrentRoom(socket) {
    const currentCode = socket.data.roomCode;
    if (!currentCode) return;

    const room = rooms.get(currentCode);
    socket.leave(currentCode);
    socket.data.roomCode = null;

    if (!room) return;

    let changed = false;
    if (room.players.w && room.players.w.socketId === socket.id) {
      room.players.w.connected = false;
      room.players.w.socketId = null;
      changed = true;
    } else if (room.players.b && room.players.b.socketId === socket.id) {
      room.players.b.connected = false;
      room.players.b.socketId = null;
      changed = true;
    } else if (room.spectators.delete(socket.id)) {
      changed = true;
    }

    if (room.voiceUsers.delete(socket.id)) {
      changed = true;
    }

    if (changed) {
      room.lastActivity = Date.now();
      broadcastRoomState(room);
    }
  }

  function getTunnelStatus() {
    return {
      active: Boolean(tunnelUrl),
      url: tunnelUrl,
      slug: tunnelSlug,
    };
  }

  function stopTunnel() {
    if (tunnelProcess) {
      try {
        tunnelProcess.kill();
      } catch {
        // ignore kill error
      }
      tunnelProcess = null;
    }
    tunnelUrl = null;
    tunnelSlug = null;
    tunnelStartPromise = null;
  }

  async function startTunnel() {
    if (tunnelProcess && tunnelUrl) {
      return { ok: true, url: tunnelUrl, slug: tunnelSlug };
    }
    if (tunnelStartPromise) {
      return tunnelStartPromise;
    }

    tunnelStartPromise = (async () => {
      const { bin: rawCloudflaredBin } = await import('cloudflared');
      const binPath = resolveCloudflaredBin(rawCloudflaredBin);

      return new Promise((resolve, reject) => {
        const child = spawn(
          binPath,
          ['tunnel', '--url', `http://127.0.0.1:${activePort}`, '--no-autoupdate'],
          {
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
          }
        );

        tunnelProcess = child;
        let settled = false;
        let outputBuffer = '';

        const timeout = setTimeout(() => {
          if (!settled) {
            settled = true;
            stopTunnel();
            reject(new Error('Tempo esgotado ao abrir túnel seguro Cloudflare.'));
          }
        }, 25000);

        const handleChunk = (chunk) => {
          if (settled) return;
          outputBuffer += chunk.toString();
          const match = outputBuffer.match(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com/i);
          if (match) {
            settled = true;
            clearTimeout(timeout);
            tunnelSlug = match[1];
            tunnelUrl = `https://${tunnelSlug}.trycloudflare.com`;
            resolve({ ok: true, url: tunnelUrl, slug: tunnelSlug });
          }
        };

        child.stdout.on('data', handleChunk);
        child.stderr.on('data', handleChunk);

        child.on('error', (err) => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            stopTunnel();
            reject(new Error(`Falha ao iniciar cloudflared: ${err.message}`));
          }
        });

        child.on('exit', (code) => {
          if (tunnelProcess === child) {
            tunnelProcess = null;
            tunnelUrl = null;
            tunnelSlug = null;
            tunnelStartPromise = null;
          }
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            reject(new Error(`cloudflared encerrou inesperadamente (código ${code ?? 'desconhecido'}).`));
          }
        });
      });
    })();

    try {
      return await tunnelStartPromise;
    } catch (err) {
      tunnelStartPromise = null;
      throw err;
    }
  }

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.use(express.static(STATIC_DIR));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  function requireLocalhost(req, res, next) {
    if (!isLocalhostRequest(req)) {
      res.status(403).json({ ok: false, error: 'Acesso permitido apenas localmente.' });
      return;
    }
    next();
  }

  app.get('/api/tunnel/status', requireLocalhost, (_req, res) => {
    res.json(getTunnelStatus());
  });

  app.post('/api/tunnel/start', requireLocalhost, async (_req, res) => {
    try {
      const result = await startTunnel();
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: err?.message || 'Erro ao iniciar túnel.' });
    }
  });

  app.post('/api/tunnel/stop', requireLocalhost, (_req, res) => {
    stopTunnel();
    res.json({ ok: true });
  });

  io.on('connection', (socket) => {
    socket.on('create_room', (payload = {}, cb) => {
      if (!checkRateLimit(socket, 'room_ops', 5, 10000)) {
        cb?.({ ok: false, error: 'Muitas tentativas. Aguarde alguns segundos.' });
        return;
      }

      removeSocketFromCurrentRoom(socket);

      const code = generateRoomCode();
      const name = sanitizeName(payload.name, 'Jogador 1');
      const token = typeof payload.token === 'string' && payload.token ? payload.token : socket.id;
      const password = sanitizePassword(payload.password);
      const tc = resolveTimeControl(payload.timeControl);

      let color = 'w';
      if (payload.colorPref === 'b') {
        color = 'b';
      } else if (payload.colorPref === 'random') {
        color = Math.random() < 0.5 ? 'w' : 'b';
      }

      const room = {
        code,
        password,
        chess: new Chess(),
        players: { w: null, b: null },
        spectators: new Map(),
        voiceUsers: new Map(),
        timeControl: tc,
        clocks: createInitialClocks(tc),
        status: 'waiting',
        result: null,
        drawOffer: null,
        rematchVotes: new Set(),
        lastMove: null,
        chat: [],
        lastActivity: Date.now(),
      };

      room.players[color] = {
        token,
        name,
        socketId: socket.id,
        connected: true,
      };

      rooms.set(code, room);
      socket.join(code);
      socket.data.roomCode = code;
      socket.data.token = token;

      cb?.({
        ok: true,
        code,
        role: color,
        state: buildRoomState(room),
      });
    });

    socket.on('join_room', (payload = {}, cb) => {
      if (!checkRateLimit(socket, 'room_ops', 5, 10000)) {
        cb?.({ ok: false, error: 'Muitas tentativas. Aguarde alguns segundos.' });
        return;
      }

      const code = typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : '';
      const room = rooms.get(code);
      if (!room) {
        cb?.({ ok: false, error: 'Sala não encontrada.' });
        return;
      }

      const token = typeof payload.token === 'string' && payload.token ? payload.token : socket.id;
      const isReturningWhite = Boolean(room.players.w && room.players.w.token === token);
      const isReturningBlack = Boolean(room.players.b && room.players.b.token === token);

      if (room.password && !isReturningWhite && !isReturningBlack) {
        const providedPassword = sanitizePassword(payload.password);
        if (providedPassword !== room.password) {
          cb?.({ ok: false, error: 'Senha da sala incorreta.' });
          return;
        }
      }

      removeSocketFromCurrentRoom(socket);

      const defaultName = payload.asSpectator ? 'Espectador' : 'Jogador';
      const name = sanitizeName(payload.name, defaultName);

      let role = 'spectator';

      if (isReturningWhite) {
        room.players.w.socketId = socket.id;
        room.players.w.connected = true;
        room.players.w.name = name;
        role = 'w';
      } else if (isReturningBlack) {
        room.players.b.socketId = socket.id;
        room.players.b.connected = true;
        room.players.b.name = name;
        role = 'b';
      } else if (!payload.asSpectator && (!room.players.w || !room.players.b)) {
        const openColor = !room.players.w ? 'w' : 'b';
        room.players[openColor] = {
          token,
          name,
          socketId: socket.id,
          connected: true,
        };
        role = openColor;
        if (room.players.w && room.players.b && room.status === 'waiting') {
          room.status = 'playing';
        }
      } else {
        room.spectators.set(socket.id, { token, name });
        role = 'spectator';
      }

      room.lastActivity = Date.now();
      socket.join(code);
      socket.data.roomCode = code;
      socket.data.token = token;

      const state = buildRoomState(room);
      broadcastRoomState(room);
      cb?.({ ok: true, code, role, state });
    });

    socket.on('make_move', (payload = {}, cb) => {
      const code =
        typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : socket.data.roomCode;
      const room = rooms.get(code);
      if (!room) {
        cb?.({ ok: false, error: 'Sala não encontrada.' });
        return;
      }

      if (room.status !== 'playing') {
        cb?.({ ok: false, error: 'A partida não está em andamento.' });
        return;
      }

      const role = getSocketRole(room, socket);
      const turn = room.chess.turn();
      if (role !== 'w' && role !== 'b') {
        cb?.({ ok: false, error: 'Espectadores não podem fazer lances.' });
        return;
      }
      if (role !== turn) {
        cb?.({ ok: false, error: 'Não é a sua vez.' });
        return;
      }

      const prevHistoryLen = room.chess.history().length;
      let move;
      try {
        move = room.chess.move({
          from: payload.from,
          to: payload.to,
          promotion: payload.promotion || 'q',
        });
      } catch {
        cb?.({ ok: false, error: 'Lance inválido.' });
        return;
      }

      if (!move) {
        cb?.({ ok: false, error: 'Lance inválido.' });
        return;
      }

      const now = Date.now();
      if (room.timeControl.initialMs > 0) {
        if (prevHistoryLen > 0 && room.clocks.lastTick !== null) {
          const elapsed = Math.max(0, now - room.clocks.lastTick);
          room.clocks[role] = Math.max(0, room.clocks[role] - elapsed);
        }
        if (room.timeControl.incrementMs > 0) {
          room.clocks[role] += room.timeControl.incrementMs;
        }
        room.clocks.lastTick = now;
      }

      room.drawOffer = null;
      room.lastMove = { from: move.from, to: move.to };
      room.lastActivity = now;

      let sound = move.captured ? 'capture' : 'move';
      if (room.chess.isCheckmate()) {
        room.status = 'finished';
        room.result = { winner: role, reason: 'Xeque-mate' };
        sound = 'gameover';
      } else if (room.chess.isStalemate()) {
        room.status = 'finished';
        room.result = { winner: 'draw', reason: 'Afogamento (empate)' };
        sound = 'gameover';
      } else if (room.chess.isThreefoldRepetition()) {
        room.status = 'finished';
        room.result = { winner: 'draw', reason: 'Empate por repetição' };
        sound = 'gameover';
      } else if (room.chess.isInsufficientMaterial()) {
        room.status = 'finished';
        room.result = { winner: 'draw', reason: 'Material insuficiente' };
        sound = 'gameover';
      } else if (room.chess.isDraw()) {
        room.status = 'finished';
        room.result = { winner: 'draw', reason: 'Empate pela regra dos 50 lances' };
        sound = 'gameover';
      } else if (room.chess.inCheck()) {
        sound = 'check';
      }

      broadcastRoomState(room);
      io.to(room.code).emit('move_sound', { type: sound });
      cb?.({ ok: true });
    });

    socket.on('resign', (payload = {}) => {
      const code =
        typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : socket.data.roomCode;
      const room = rooms.get(code);
      if (!room || room.status !== 'playing') return;

      const role = getSocketRole(room, socket);
      if (role !== 'w' && role !== 'b') return;

      room.status = 'finished';
      room.drawOffer = null;
      room.result = {
        winner: role === 'w' ? 'b' : 'w',
        reason: 'Desistência',
      };
      room.lastActivity = Date.now();
      broadcastRoomState(room);
      io.to(room.code).emit('move_sound', { type: 'gameover' });
    });

    socket.on('offer_draw', (payload = {}) => {
      const code =
        typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : socket.data.roomCode;
      const room = rooms.get(code);
      if (!room || room.status !== 'playing') return;

      const role = getSocketRole(room, socket);
      if (role !== 'w' && role !== 'b') return;

      if (room.drawOffer === role) return;
      room.drawOffer = role;
      room.lastActivity = Date.now();
      broadcastRoomState(room);
    });

    socket.on('respond_draw', (payload = {}) => {
      const code =
        typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : socket.data.roomCode;
      const room = rooms.get(code);
      if (!room || room.status !== 'playing' || !room.drawOffer) return;

      const role = getSocketRole(room, socket);
      if (role !== 'w' && role !== 'b') return;
      if (role === room.drawOffer) return;

      if (payload.accept) {
        room.status = 'finished';
        room.result = { winner: 'draw', reason: 'Empate por acordo' };
        io.to(room.code).emit('move_sound', { type: 'gameover' });
      }
      room.drawOffer = null;
      room.lastActivity = Date.now();
      broadcastRoomState(room);
    });

    socket.on('request_rematch', (payload = {}) => {
      const code =
        typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : socket.data.roomCode;
      const room = rooms.get(code);
      if (!room || room.status !== 'finished') return;

      const role = getSocketRole(room, socket);
      if (role !== 'w' && role !== 'b') return;

      room.rematchVotes.add(role);
      room.lastActivity = Date.now();

      if (room.rematchVotes.has('w') && room.rematchVotes.has('b')) {
        const prevW = room.players.w;
        const prevB = room.players.b;
        room.players.w = prevB;
        room.players.b = prevW;

        room.chess = new Chess();
        room.clocks = createInitialClocks(room.timeControl);
        room.lastMove = null;
        room.drawOffer = null;
        room.result = null;
        room.rematchVotes.clear();
        room.status = room.players.w && room.players.b ? 'playing' : 'waiting';

        if (room.players.w?.socketId) {
          const v = room.voiceUsers.get(room.players.w.socketId);
          if (v) v.role = 'w';
          io.to(room.players.w.socketId).emit('role_assigned', { role: 'w' });
        }
        if (room.players.b?.socketId) {
          const v = room.voiceUsers.get(room.players.b.socketId);
          if (v) v.role = 'b';
          io.to(room.players.b.socketId).emit('role_assigned', { role: 'b' });
        }
      }

      broadcastRoomState(room);
    });

    socket.on('send_chat', (payload = {}) => {
      if (!checkRateLimit(socket, 'chat', 10, 10000)) return;

      const code =
        typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : socket.data.roomCode;
      const room = rooms.get(code);
      if (!room) return;

      const role = getSocketRole(room, socket);
      if (!role) return;

      const text = typeof payload.text === 'string' ? payload.text.trim().slice(0, 300) : '';
      if (!text) return;

      let senderName = 'Anônimo';
      if (role === 'w' && room.players.w) senderName = room.players.w.name;
      else if (role === 'b' && room.players.b) senderName = room.players.b.name;
      else if (role === 'spectator') senderName = room.spectators.get(socket.id)?.name || 'Espectador';

      const message = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: senderName,
        role,
        text,
        timestamp: Date.now(),
      };

      room.chat.push(message);
      if (room.chat.length > 100) {
        room.chat.shift();
      }
      room.lastActivity = Date.now();

      io.to(room.code).emit('chat_message', message);
    });

    socket.on('voice_join', (payload = {}, cb) => {
      const code =
        typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : socket.data.roomCode;
      const room = rooms.get(code);
      if (!room) {
        cb?.({ ok: false, error: 'Sala não encontrada.' });
        return;
      }

      const role = getSocketRole(room, socket);
      if (!role) {
        cb?.({ ok: false, error: 'Você não está nesta sala.' });
        return;
      }

      let name = 'Anônimo';
      if (role === 'w' && room.players.w) name = room.players.w.name;
      else if (role === 'b' && room.players.b) name = room.players.b.name;
      else if (role === 'spectator') name = room.spectators.get(socket.id)?.name || 'Espectador';

      room.voiceUsers.set(socket.id, {
        name,
        role,
        muted: false,
      });
      room.lastActivity = Date.now();
      broadcastRoomState(room);
      cb?.({ ok: true });
    });

    socket.on('voice_leave', (payload = {}) => {
      const code =
        typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : socket.data.roomCode;
      const room = rooms.get(code);
      if (!room) return;

      if (room.voiceUsers.delete(socket.id)) {
        room.lastActivity = Date.now();
        broadcastRoomState(room);
      }
    });

    socket.on('voice_mute', (payload = {}) => {
      const code =
        typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : socket.data.roomCode;
      const room = rooms.get(code);
      if (!room) return;

      const entry = room.voiceUsers.get(socket.id);
      if (!entry) return;

      entry.muted = Boolean(payload.muted);
      room.lastActivity = Date.now();
      broadcastRoomState(room);
    });

    socket.on('voice_audio', (payload = {}) => {
      const code =
        typeof payload.code === 'string' ? payload.code.trim().toUpperCase() : socket.data.roomCode;
      const room = rooms.get(code);
      if (!room) return;

      const entry = room.voiceUsers.get(socket.id);
      if (!entry || entry.muted) return;

      const audio = payload.audio;
      const isValidBinary = Buffer.isBuffer(audio) || audio instanceof Uint8Array;
      if (!isValidBinary || audio.byteLength === 0 || audio.byteLength > 16384) {
        return;
      }

      socket.to(room.code).volatile.emit('voice_audio', {
        from: socket.id,
        name: entry.name,
        audio,
        sampleRate: 16000,
      });
    });

    socket.on('leave_room', () => {
      removeSocketFromCurrentRoom(socket);
    });

    socket.on('disconnect', () => {
      removeSocketFromCurrentRoom(socket);
    });
  });

  // Check timed clocks every 250ms
  const clockInterval = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (room.status !== 'playing') continue;
      if (!room.timeControl.initialMs) continue;
      if (room.chess.history().length === 0 || room.clocks.lastTick === null) continue;

      const turn = room.chess.turn();
      const elapsed = Math.max(0, now - room.clocks.lastTick);
      const remaining = room.clocks[turn] - elapsed;

      if (remaining <= 0) {
        room.clocks[turn] = 0;
        room.status = 'finished';
        room.drawOffer = null;
        room.result = {
          winner: turn === 'w' ? 'b' : 'w',
          reason: 'Tempo esgotado',
        };
        room.lastActivity = now;
        broadcastRoomState(room);
        io.to(room.code).emit('move_sound', { type: 'gameover' });
      }
    }
  }, 250);

  // Clean up abandoned rooms every 5 minutes (inactive > 30 min with nobody connected)
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    const maxIdleMs = 30 * 60 * 1000;
    for (const [code, room] of rooms.entries()) {
      const wOnline = Boolean(room.players.w?.connected);
      const bOnline = Boolean(room.players.b?.connected);
      const hasSpectators = room.spectators.size > 0;
      if (!wOnline && !bOnline && !hasSpectators && now - room.lastActivity > maxIdleMs) {
        rooms.delete(code);
      }
    }
  }, 5 * 60 * 1000);

  clockInterval.unref();
  cleanupInterval.unref();

  await new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(activePort, host);
  });

  activePort = server.address()?.port || activePort;

  async function close() {
    stopTunnel();
    clearInterval(clockInterval);
    clearInterval(cleanupInterval);
    io.close();
    await new Promise((resolve) => {
      server.close(() => resolve());
    });
  }

  return {
    server,
    io,
    port: activePort,
    close,
    startTunnel,
    stopTunnel,
    getTunnelStatus,
  };
}

// Standalone CLI execution (when run directly with `node server.js`)
const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectEntry) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || (process.env.RENDER ? '0.0.0.0' : '127.0.0.1');
  startVitoServer({ port, host })
    .then((srv) => {
      console.log(`Vito Chess rodando em http://${host}:${srv.port}`);
    })
    .catch((err) => {
      console.error('Erro ao iniciar Vito Chess:', err);
      process.exit(1);
    });
}
