(() => {
  const STORAGE_TOKEN_KEY = 'vito_chess_token';
  const STORAGE_NAME_KEY = 'vito_chess_name';
  const STORAGE_SOUND_KEY = 'vito_chess_sound';
  const STORAGE_BG_KEY = 'vito_chess_bg';

  const BG_THEMES = [
    { id: 'ulquiorra-1', label: 'Ulquiorra I', url: 'assets/ulquiorra-1.png' },
    { id: 'ulquiorra-2', label: 'Ulquiorra II', url: 'assets/ulquiorra-2.jpg' },
    { id: 'ulquiorra-3', label: 'Ulquiorra III', url: 'assets/ulquiorra-3.png' },
    { id: 'pure-black', label: 'Preto Puro', url: null },
  ];

  const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const PROMO_NAMES = {
    q: 'Rainha',
    r: 'Torre',
    b: 'Bispo',
    n: 'Cavalo',
  };

  function getOrCreateToken() {
    let token = localStorage.getItem(STORAGE_TOKEN_KEY);
    if (!token) {
      if (window.crypto?.randomUUID) {
        token = window.crypto.randomUUID();
      } else {
        token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      }
      localStorage.setItem(STORAGE_TOKEN_KEY, token);
    }
    return token;
  }

  const playerToken = getOrCreateToken();

  const CLOUD_SERVER_URL = 'https://vito-chess.onrender.com';

  // State
  let socket = null;
  let activeServerOrigin = window.location.origin;
  let activeTunnelSlug = null;
  let isCloudRoom = false;
  let selectedColorPref = 'random';
  let currentRoomCode = null;
  let currentRoomPassword = '';
  let myRole = null; // 'w' | 'b' | 'spectator'
  let roomState = null;
  let orientation = 'w'; // 'w' | 'b'
  let selectedSquare = null;
  let pendingPromotion = null; // { from, to }
  let dragSourceSquare = null;
  let soundEnabled = localStorage.getItem(STORAGE_SOUND_KEY) !== 'false';
  let lastClockSyncAt = Date.now();
  let audioCtx = null;
  let inVoice = false;
  let voiceMuted = false;
  let voiceDeafened = false;
  const speakingPeers = new Set();
  const speakingTimeouts = new Map();

  // Detect native Capacitor mobile app (Android)
  const isNativeMobile = Boolean(window.Capacitor?.isNativePlatform?.());

  // Detect if opened via web link on a trycloudflare tunnel
  if (window.location.hostname.endsWith('.trycloudflare.com')) {
    activeTunnelSlug = window.location.hostname.replace('.trycloudflare.com', '');
  }

  // DOM Elements
  const bgLayer = document.getElementById('bg-layer');
  const themeCycleBtn = document.getElementById('theme-cycle-btn');
  const lobbyView = document.getElementById('lobby-view');
  const lobbyGrid = document.getElementById('lobby-grid');
  const createRoomCard = document.getElementById('create-room-card');
  const roomView = document.getElementById('room-view');
  const nicknameInput = document.getElementById('nickname-input');
  const colorGroup = document.getElementById('create-color-group');
  const timeSelect = document.getElementById('create-time-select');
  const createPasswordInput = document.getElementById('create-password-input');
  const createOnlineBtn = document.getElementById('create-online-btn');
  const createLocalBtn = document.getElementById('create-local-btn');
  const joinInviteInput = document.getElementById('join-invite-input');
  const joinInviteHint = document.getElementById('join-invite-hint');
  const joinPasswordInput = document.getElementById('join-password-input');
  const joinPlayBtn = document.getElementById('join-play-btn');
  const joinSpectateBtn = document.getElementById('join-spectate-btn');

  const roomCodeDisplay = document.getElementById('room-code-display');
  const privacyBadge = document.getElementById('privacy-badge');
  const roleBadge = document.getElementById('role-badge');
  const timeBadge = document.getElementById('time-badge');
  const copyPlayLinkBtn = document.getElementById('copy-play-link-btn');
  const copySpecLinkBtn = document.getElementById('copy-spec-link-btn');
  const copyWebLinkBtn = document.getElementById('copy-web-link-btn');
  const flipBoardBtn = document.getElementById('flip-board-btn');
  const soundToggleBtn = document.getElementById('sound-toggle-btn');
  const leaveRoomBtn = document.getElementById('leave-room-btn');

  const statusBanner = document.getElementById('status-banner');
  const topPlayerBar = document.getElementById('top-player-bar');
  const bottomPlayerBar = document.getElementById('bottom-player-bar');
  const topClockEl = document.getElementById('top-clock');
  const bottomClockEl = document.getElementById('bottom-clock');
  const boardEl = document.getElementById('board');

  const controlsCard = document.getElementById('controls-card');
  const drawBtn = document.getElementById('draw-btn');
  const resignBtn = document.getElementById('resign-btn');
  const rematchBtn = document.getElementById('rematch-btn');

  const movesList = document.getElementById('moves-list');
  const moveCountBadge = document.getElementById('move-count-badge');
  const spectatorCountEl = document.getElementById('spectator-count');
  const spectatorsListEl = document.getElementById('spectators-list');
  const voiceCountEl = document.getElementById('voice-count');
  const voiceJoinBtn = document.getElementById('voice-join-btn');
  const voiceMuteBtn = document.getElementById('voice-mute-btn');
  const voiceDeafenBtn = document.getElementById('voice-deafen-btn');
  const voiceUsersListEl = document.getElementById('voice-users-list');
  const chatMessagesEl = document.getElementById('chat-messages');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');

  const promotionModal = document.getElementById('promotion-modal');
  const promotionOptionsEl = document.getElementById('promotion-options');
  const toastContainer = document.getElementById('toast-container');

  // Utilities
  function showToast(message, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    toastContainer.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3600);
  }

  function getSavedName() {
    return (nicknameInput.value || localStorage.getItem(STORAGE_NAME_KEY) || '').trim();
  }

  function saveName(name) {
    const clean = name.trim().slice(0, 24);
    if (clean) {
      localStorage.setItem(STORAGE_NAME_KEY, clean);
      nicknameInput.value = clean;
    }
    return clean;
  }

  function updateSoundButton() {
    soundToggleBtn.textContent = soundEnabled ? 'Som: Ligado' : 'Som: Mudo';
  }

  function playSound(type) {
    if (!soundEnabled) return;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!audioCtx) audioCtx = new AudioContextClass();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const now = audioCtx.currentTime;
      const playTone = (freq, duration, wave = 'sine', gainVal = 0.08, delay = 0) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, now + delay);
        gain.gain.setValueAtTime(gainVal, now + delay);
        gain.gain.exponentialRampToValueAtTime(0.001, now + delay + duration);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + delay);
        osc.stop(now + delay + duration);
      };

      if (type === 'move') {
        playTone(320, 0.07, 'triangle', 0.09);
      } else if (type === 'capture') {
        playTone(210, 0.09, 'sawtooth', 0.07);
        playTone(140, 0.08, 'triangle', 0.08, 0.02);
      } else if (type === 'check') {
        playTone(540, 0.11, 'sine', 0.1);
        playTone(680, 0.12, 'sine', 0.08, 0.07);
      } else if (type === 'gameover') {
        playTone(440, 0.14, 'triangle', 0.09, 0);
        playTone(554, 0.14, 'triangle', 0.09, 0.1);
        playTone(659, 0.24, 'triangle', 0.1, 0.2);
      }
    } catch {
      // Ignore audio failures
    }
  }

  function formatClock(ms) {
    if (ms === null || ms === undefined) return '--:--';
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => showToast(successMsg, 'success'),
        () => fallbackCopy(text, successMsg)
      );
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg = 'Copiado!') {
    const tmp = document.createElement('input');
    tmp.value = text;
    document.body.appendChild(tmp);
    tmp.select();
    try {
      document.execCommand('copy');
      showToast(successMsg, 'success');
    } catch {
      showToast('Não foi possível copiar.', 'error');
    }
    tmp.remove();
  }

  function copyInvite(asSpectator) {
    if (!currentRoomCode) return;
    if (isCloudRoom) {
      const code = asSpectator ? `${currentRoomCode}:spec` : currentRoomCode;
      copyText(
        code,
        asSpectator ? 'Convite de espectador copiado!' : 'Código da sala copiado!'
      );
      return;
    }

    if (activeTunnelSlug) {
      const code = asSpectator
        ? `${activeTunnelSlug}#${currentRoomCode}:spec`
        : `${activeTunnelSlug}#${currentRoomCode}`;
      copyText(
        code,
        asSpectator ? 'Convite de espectador copiado!' : 'Código de convite copiado!'
      );
      return;
    }

    copyText(currentRoomCode, 'Código da sala copiado!');
  }

  function copyWebLink() {
    if (!currentRoomCode) return;
    if (isCloudRoom) {
      copyText(`${CLOUD_SERVER_URL}/?sala=${currentRoomCode}`, 'Link web copiado!');
      return;
    }
    if (activeTunnelSlug) {
      copyText(
        `https://${activeTunnelSlug}.trycloudflare.com/?sala=${currentRoomCode}`,
        'Link web copiado!'
      );
    }
  }

  function updateUrlParams(code, role) {
    if (activeServerOrigin !== window.location.origin) return;
    const url = new URL(window.location.href);
    if (!code) {
      url.searchParams.delete('sala');
      url.searchParams.delete('espectador');
    } else {
      url.searchParams.set('sala', code);
      if (role === 'spectator') {
        url.searchParams.set('espectador', '1');
      } else {
        url.searchParams.delete('espectador');
      }
    }
    window.history.replaceState({}, '', url.toString());
  }

  // Dynamic Socket.IO Connection Management
  function attachSocketListeners(sock) {
    sock.on('room_state', (state) => {
      if (!currentRoomCode || state.code !== currentRoomCode) return;
      roomState = state;
      lastClockSyncAt = Date.now();
      renderAll();
    });

    sock.on('role_assigned', ({ role }) => {
      if (role === 'w' || role === 'b' || role === 'spectator') {
        myRole = role;
        if (role === 'w' || role === 'b') {
          orientation = role;
          showToast(
            role === 'w' ? 'Nova partida! Você joga de Brancas.' : 'Nova partida! Você joga de Pretas.',
            'info'
          );
        }
        renderAll();
      }
    });

    sock.on('chat_message', (msg) => {
      if (!currentRoomCode) return;
      appendChatMessage(msg);
    });

    sock.on('move_sound', ({ type }) => {
      playSound(type);
    });

    sock.on('voice_audio', ({ from, audio, sampleRate }) => {
      if (!currentRoomCode || !window.VitoVoice) return;
      window.VitoVoice.playChunk(from, audio, sampleRate || 16000);
      if (from) {
        setPeerSpeaking(from, true, 350);
      }
    });

    sock.on('connect', () => {
      if (currentRoomCode) {
        const name = getSavedName() || (myRole === 'spectator' ? 'Espectador' : 'Jogador');
        sock.emit(
          'join_room',
          {
            code: currentRoomCode,
            name,
            token: playerToken,
            password: currentRoomPassword,
            asSpectator: myRole === 'spectator',
          },
          (res) => {
            if (res?.ok) {
              myRole = res.role;
              roomState = res.state;
              lastClockSyncAt = Date.now();
              renderAll();
              if (inVoice) {
                sock.emit('voice_join', { code: currentRoomCode }, () => {
                  if (voiceMuted) {
                    sock.emit('voice_mute', { code: currentRoomCode, muted: true });
                  }
                });
              }
            }
          }
        );
      }
    });
  }

  function connectToServer(targetOrigin = window.location.origin) {
    return new Promise((resolve, reject) => {
      if (socket && activeServerOrigin === targetOrigin && socket.connected) {
        resolve(socket);
        return;
      }

      if (socket) {
        socket.removeAllListeners();
        socket.disconnect();
        socket = null;
      }

      activeServerOrigin = targetOrigin;
      const newSocket = io(targetOrigin, {
        transports: ['websocket', 'polling'],
      });
      socket = newSocket;
      attachSocketListeners(newSocket);

      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Tempo esgotado ao conectar no servidor.'));
        }
      }, 60000);

      newSocket.once('connect', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          resolve(newSocket);
        }
      });

      newSocket.once('connect_error', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(new Error('Não foi possível conectar. Verifique o código de convite.'));
        }
      });
    });
  }

  function parseInviteInput(raw) {
    const trimmed = (raw || '').trim();
    if (!trimmed) return null;

    // 1. Full URL (https://vito-chess.onrender.com/?sala=CODE or tunnel URL)
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const parsedUrl = new URL(trimmed);
        const code = (parsedUrl.searchParams.get('sala') || '').trim().toUpperCase();
        const spec = parsedUrl.searchParams.get('espectador') === '1';
        const slug = parsedUrl.hostname.endsWith('.trycloudflare.com')
          ? parsedUrl.hostname.replace('.trycloudflare.com', '')
          : null;
        return {
          origin: parsedUrl.origin,
          slug,
          code,
          spectator: spec,
          isCloud: parsedUrl.origin === CLOUD_SERVER_URL,
        };
      } catch {
        return null;
      }
    }

    // 2. Invite format: local#CODE, slug#CODE, or ...:spec
    const hashIdx = trimmed.indexOf('#');
    if (hashIdx > 0) {
      const prefix = trimmed.slice(0, hashIdx).trim().toLowerCase();
      const right = trimmed.slice(hashIdx + 1).trim();
      const [codePart, flagPart] = right.split(':');
      const code = (codePart || '').trim().toUpperCase();
      if (!/^[a-z0-9-]+$/i.test(prefix) || code.length < 4) {
        return null;
      }
      if (prefix === 'local') {
        return {
          origin: window.location.origin,
          slug: null,
          code,
          spectator: (flagPart || '').toLowerCase() === 'spec',
          isCloud: false,
        };
      }
      return {
        origin: `https://${prefix}.trycloudflare.com`,
        slug: prefix,
        code,
        spectator: (flagPart || '').toLowerCase() === 'spec',
        isCloud: false,
      };
    }

    // 3. Plain 6-char room code (or CODE:spec) -> connect to Render cloud server
    const [rawCodePart, rawFlagPart] = trimmed.split(':');
    const code = (rawCodePart || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length < 4) return null;

    const currentSlug = window.location.hostname.endsWith('.trycloudflare.com')
      ? window.location.hostname.replace('.trycloudflare.com', '')
      : null;

    return {
      origin: currentSlug ? window.location.origin : CLOUD_SERVER_URL,
      slug: currentSlug,
      code,
      spectator: (rawFlagPart || '').toLowerCase() === 'spec',
      isCloud: !currentSlug,
    };
  }

  // Room Entry / Exit
  function enterRoom(code, role, state, passwordUsed = '') {
    currentRoomCode = code;
    currentRoomPassword = passwordUsed;
    myRole = role;
    roomState = state;
    lastClockSyncAt = Date.now();
    selectedSquare = null;
    pendingPromotion = null;
    orientation = role === 'b' ? 'b' : 'w';

    lobbyView.classList.add('hidden');
    roomView.classList.remove('hidden');
    updateUrlParams(code, role);
    renderAll();
    renderChatList(state.chat || []);
  }

  async function exitToLobby() {
    leaveVoice(false);
    window.VitoVoice?.stopAll();

    if (currentRoomCode && socket?.connected) {
      socket.emit('leave_room', { code: currentRoomCode });
    }
    const wasRemote = activeServerOrigin !== window.location.origin;

    currentRoomCode = null;
    currentRoomPassword = '';
    myRole = null;
    roomState = null;
    selectedSquare = null;
    pendingPromotion = null;
    promotionModal.classList.add('hidden');
    roomView.classList.add('hidden');
    lobbyView.classList.remove('hidden');
    updateUrlParams(null, null);

    if (wasRemote) {
      activeTunnelSlug = window.location.hostname.endsWith('.trycloudflare.com')
        ? window.location.hostname.replace('.trycloudflare.com', '')
        : null;
      isCloudRoom = false;
      if (isNativeMobile) {
        if (socket) {
          socket.removeAllListeners();
          socket.disconnect();
          socket = null;
        }
      } else {
        connectToServer(window.location.origin).catch(() => {});
      }
    } else {
      isCloudRoom = false;
    }
  }

  function setCreateButtonsBusy(busy, onlineLabel = 'Criar Sala Online') {
    createOnlineBtn.disabled = busy;
    createLocalBtn.disabled = busy;
    createOnlineBtn.textContent = onlineLabel;
  }

  async function createRoom(useOnlineCloud) {
    const rawName = nicknameInput.value.trim();
    const name = saveName(rawName || 'Jogador 1');
    const password = (createPasswordInput.value || '').trim().slice(0, 32);

    setCreateButtonsBusy(
      true,
      useOnlineCloud ? 'Conectando ao servidor...' : 'Criando sala local...'
    );

    try {
      const targetOrigin = useOnlineCloud ? CLOUD_SERVER_URL : window.location.origin;
      activeTunnelSlug = window.location.hostname.endsWith('.trycloudflare.com')
        ? window.location.hostname.replace('.trycloudflare.com', '')
        : null;
      isCloudRoom = Boolean(useOnlineCloud);

      const sock = await connectToServer(targetOrigin);

      sock.emit(
        'create_room',
        {
          name,
          token: playerToken,
          colorPref: selectedColorPref,
          timeControl: timeSelect.value,
          password,
        },
        (res) => {
          setCreateButtonsBusy(false);
          if (!res?.ok) {
            showToast(res?.error || 'Erro ao criar sala.', 'error');
            return;
          }
          enterRoom(res.code, res.role, res.state, password);
          if (isCloudRoom) {
            showToast('Sala online criada! Envie o código acima para seu amigo.', 'success');
          } else {
            showToast(`Sala local ${res.code} criada!`, 'success');
          }
        }
      );
    } catch (err) {
      setCreateButtonsBusy(false);
      isCloudRoom = false;
      showToast(err?.message || 'Erro ao criar sala.', 'error');
    }
  }

  async function joinRoomFromInput(rawInput, forceSpectator) {
    const parsed = parseInviteInput(rawInput);
    if (!parsed) {
      showToast('Código ou link de convite inválido.', 'error');
      joinInviteInput.focus();
      return;
    }

    const asSpectator = forceSpectator || parsed.spectator;
    const fallback = asSpectator ? 'Espectador' : 'Jogador';
    const name = saveName(nicknameInput.value.trim() || fallback);
    const password = (joinPasswordInput.value || '').trim().slice(0, 32);

    joinPlayBtn.disabled = true;
    joinSpectateBtn.disabled = true;

    try {
      const sock = await connectToServer(parsed.origin);
      activeTunnelSlug = parsed.slug;
      isCloudRoom = Boolean(parsed.isCloud);

      sock.emit(
        'join_room',
        {
          code: parsed.code,
          name,
          token: playerToken,
          password,
          asSpectator,
        },
        (res) => {
          joinPlayBtn.disabled = false;
          joinSpectateBtn.disabled = false;

          if (!res?.ok) {
            showToast(res?.error || 'Não foi possível entrar na sala.', 'error');
            if (!isNativeMobile && parsed.origin !== window.location.origin) {
              connectToServer(window.location.origin).catch(() => {});
            }
            return;
          }

          enterRoom(res.code, res.role, res.state, password);
          if (res.role === 'spectator' && !asSpectator) {
            showToast('A sala já tinha 2 jogadores. Você entrou como espectador.', 'info');
          }
        }
      );
    } catch (err) {
      joinPlayBtn.disabled = false;
      joinSpectateBtn.disabled = false;
      showToast(err?.message || 'Falha ao conectar na sala.', 'error');
      if (!isNativeMobile && parsed.origin !== window.location.origin) {
        connectToServer(window.location.origin).catch(() => {});
      }
    }
  }

  // Board Interaction & Moves
  function canInteract() {
    return (
      roomState &&
      roomState.status === 'playing' &&
      (myRole === 'w' || myRole === 'b') &&
      myRole === roomState.turn
    );
  }

  function getPieceAt(squareName) {
    if (!roomState?.board) return null;
    const fileIdx = FILES.indexOf(squareName[0]);
    const rankNum = Number(squareName[1]);
    if (fileIdx < 0 || rankNum < 1 || rankNum > 8) return null;
    const rowIdx = 8 - rankNum;
    return roomState.board[rowIdx]?.[fileIdx] || null;
  }

  function getLegalTargets(fromSquare) {
    if (!roomState?.legalMoves) return [];
    return roomState.legalMoves[fromSquare] || [];
  }

  function submitMove(from, to, promotion) {
    selectedSquare = null;
    renderBoard();
    socket?.emit(
      'make_move',
      {
        code: currentRoomCode,
        from,
        to,
        promotion,
      },
      (res) => {
        if (!res?.ok && res?.error) {
          showToast(res.error, 'error');
        }
      }
    );
  }

  function tryAttemptMove(from, to) {
    const targets = getLegalTargets(from);
    const match = targets.find((t) => t.to === to);
    if (!match) return false;

    if (match.promotion) {
      openPromotionModal(from, to);
      return true;
    }

    submitMove(from, to);
    return true;
  }

  function handleSquareClick(squareName) {
    if (!canInteract()) return;

    const clickedPiece = getPieceAt(squareName);

    if (selectedSquare) {
      if (selectedSquare === squareName) {
        selectedSquare = null;
        renderBoard();
        return;
      }

      if (tryAttemptMove(selectedSquare, squareName)) {
        return;
      }
    }

    if (clickedPiece && clickedPiece.color === myRole && getLegalTargets(squareName).length > 0) {
      selectedSquare = squareName;
    } else {
      selectedSquare = null;
    }
    renderBoard();
  }

  function openPromotionModal(from, to) {
    pendingPromotion = { from, to };
    promotionOptionsEl.innerHTML = '';
    const colorPrefix = myRole === 'b' ? 'b' : 'w';

    ['q', 'r', 'b', 'n'].forEach((pieceType) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'promo-btn';
      btn.innerHTML = `${window.PIECE_SVGS[`${colorPrefix}${pieceType.toUpperCase()}`]}<span>${PROMO_NAMES[pieceType]}</span>`;
      btn.addEventListener('click', () => {
        const move = pendingPromotion;
        pendingPromotion = null;
        promotionModal.classList.add('hidden');
        if (move) {
          submitMove(move.from, move.to, pieceType);
        }
      });
      promotionOptionsEl.appendChild(btn);
    });

    promotionModal.classList.remove('hidden');
  }

  // Rendering
  function renderAll() {
    if (!roomState) return;
    renderTopBar();
    renderStatusBanner();
    renderPlayerBars();
    renderBoard();
    renderControls();
    renderMoves();
    renderSpectators();
    renderVoiceUsers();
  }

  function renderTopBar() {
    roomCodeDisplay.textContent = roomState.code;

    if (isCloudRoom || activeTunnelSlug) {
      privacyBadge.textContent = 'Online';
      privacyBadge.className = 'privacy-badge online-active';
      copyWebLinkBtn.classList.remove('hidden');
    } else {
      privacyBadge.textContent = 'Local';
      privacyBadge.className = 'privacy-badge';
      copyWebLinkBtn.classList.add('hidden');
    }

    roleBadge.className = 'role-badge';
    if (myRole === 'w') {
      roleBadge.textContent = 'Jogando de Brancas';
      roleBadge.classList.add('role-player');
    } else if (myRole === 'b') {
      roleBadge.textContent = 'Jogando de Pretas';
      roleBadge.classList.add('role-player');
    } else {
      roleBadge.textContent = 'Modo Espectador';
      roleBadge.classList.add('role-spectator');
    }

    if (roomState.timeControl?.label) {
      timeBadge.textContent = roomState.timeControl.label;
      timeBadge.classList.remove('hidden');
    } else {
      timeBadge.classList.add('hidden');
    }
  }

  function renderStatusBanner() {
    statusBanner.className = 'status-banner';
    statusBanner.innerHTML = '';

    if (roomState.status === 'waiting') {
      statusBanner.classList.add('waiting');
      const text = document.createElement('span');
      if (isCloudRoom) {
        text.textContent = `Aguardando outro jogador... Código da sala: ${roomState.code}`;
      } else if (activeTunnelSlug) {
        const inviteCode = `${activeTunnelSlug}#${roomState.code}`;
        text.textContent = `Aguardando outro jogador... Convite: ${inviteCode}`;
      } else {
        text.textContent = `Aguardando outro jogador entrar... Código local: ${roomState.code}`;
      }
      statusBanner.appendChild(text);
      return;
    }

    if (roomState.status === 'finished' && roomState.result) {
      statusBanner.classList.add('finished');
      const { winner, reason } = roomState.result;
      let headline = 'Empate';
      if (winner === 'w') {
        const name = roomState.players.w?.name || 'Brancas';
        headline = `Vitória das Brancas (${name})`;
      } else if (winner === 'b') {
        const name = roomState.players.b?.name || 'Pretas';
        headline = `Vitória das Pretas (${name})`;
      }
      const text = document.createElement('span');
      text.textContent = `Fim de jogo: ${headline} — ${reason}.`;
      statusBanner.appendChild(text);
      return;
    }

    if (roomState.status === 'playing' && roomState.drawOffer) {
      statusBanner.classList.add('draw-offer');
      const offerColorName = roomState.drawOffer === 'w' ? 'Brancas' : 'Pretas';
      const text = document.createElement('span');

      if (myRole === 'w' || myRole === 'b') {
        if (myRole === roomState.drawOffer) {
          text.textContent = 'Você pediu empate. Aguardando resposta do adversário...';
          statusBanner.appendChild(text);
        } else {
          text.textContent = `${offerColorName} pediram empate. Aceitar?`;
          statusBanner.appendChild(text);

          const actions = document.createElement('div');
          actions.className = 'status-banner-actions';

          const acceptBtn = document.createElement('button');
          acceptBtn.type = 'button';
          acceptBtn.className = 'btn btn-sm btn-success';
          acceptBtn.textContent = 'Aceitar';
          acceptBtn.addEventListener('click', () => {
            socket?.emit('respond_draw', { code: currentRoomCode, accept: true });
          });

          const declineBtn = document.createElement('button');
          declineBtn.type = 'button';
          declineBtn.className = 'btn btn-sm btn-secondary';
          declineBtn.textContent = 'Recusar';
          declineBtn.addEventListener('click', () => {
            socket?.emit('respond_draw', { code: currentRoomCode, accept: false });
          });

          actions.append(acceptBtn, declineBtn);
          statusBanner.appendChild(actions);
        }
      } else {
        text.textContent = `${offerColorName} propuseram empate.`;
        statusBanner.appendChild(text);
      }
      return;
    }

    statusBanner.classList.add('hidden');
  }

  function renderSinglePlayerBar(barEl, clockEl, color) {
    const player = roomState.players[color];
    const dot = barEl.querySelector('.conn-dot');
    const chip = barEl.querySelector('.player-color-chip');
    const nameEl = barEl.querySelector('.player-name');
    const turnPill = barEl.querySelector('.turn-pill');
    const capturedListEl = barEl.querySelector('.captured-list');
    const materialDiffEl = barEl.querySelector('.material-diff');

    chip.className = `player-color-chip ${color === 'w' ? 'white' : 'black'}`;

    if (player) {
      nameEl.textContent = player.name + (myRole === color ? ' (Você)' : '');
      dot.className = `conn-dot ${player.connected ? 'online' : 'offline'}`;
      dot.title = player.connected ? 'Conectado' : 'Desconectado';
    } else {
      nameEl.textContent = color === 'w' ? 'Aguardando Brancas...' : 'Aguardando Pretas...';
      dot.className = 'conn-dot';
      dot.title = 'Vaga aberta';
    }

    const isActiveTurn = roomState.status === 'playing' && roomState.turn === color;
    barEl.classList.toggle('active-turn', isActiveTurn);
    turnPill.classList.toggle('hidden', !isActiveTurn);
    if (isActiveTurn) {
      turnPill.textContent = myRole === color ? 'Sua vez' : 'Vez dele';
    }

    const oppColor = color === 'w' ? 'b' : 'w';
    const captured = roomState.captured?.[color] || [];
    capturedListEl.innerHTML = '';
    for (const p of captured) {
      const span = document.createElement('span');
      span.className = 'captured-icon';
      span.innerHTML = window.PIECE_SVGS[`${oppColor}${p.toUpperCase()}`] || '';
      capturedListEl.appendChild(span);
    }

    const diff = roomState.materialDiff || 0;
    const myAdv = color === 'w' ? diff : -diff;
    materialDiffEl.textContent = myAdv > 0 ? `+${myAdv}` : '';

    if (roomState.timeControl?.initialMs > 0) {
      clockEl.classList.remove('hidden');
      updateClockDisplay(clockEl, color);
    } else {
      clockEl.classList.add('hidden');
    }
  }

  function getComputedClockMs(color) {
    if (!roomState?.timeControl?.initialMs) return null;
    let ms = roomState.clocks?.[color] ?? roomState.timeControl.initialMs;
    if (
      roomState.status === 'playing' &&
      roomState.history.length > 0 &&
      roomState.turn === color
    ) {
      const elapsed = Math.max(0, Date.now() - lastClockSyncAt);
      ms = Math.max(0, ms - elapsed);
    }
    return ms;
  }

  function updateClockDisplay(clockEl, color) {
    const ms = getComputedClockMs(color);
    clockEl.textContent = formatClock(ms);
    const isRunning =
      roomState.status === 'playing' &&
      roomState.history.length > 0 &&
      roomState.turn === color;
    clockEl.classList.toggle('running', isRunning);
    clockEl.classList.toggle('low-time', ms !== null && ms <= 20000 && ms > 0);
  }

  function renderPlayerBars() {
    const topColor = orientation === 'w' ? 'b' : 'w';
    const bottomColor = orientation === 'w' ? 'w' : 'b';
    renderSinglePlayerBar(topPlayerBar, topClockEl, topColor);
    renderSinglePlayerBar(bottomPlayerBar, bottomClockEl, bottomColor);
  }

  function renderBoard() {
    if (!roomState?.board) return;
    boardEl.innerHTML = '';

    const legalTargets = selectedSquare ? getLegalTargets(selectedSquare) : [];
    const legalTargetSet = new Set(legalTargets.map((t) => t.to));
    const interactive = canInteract();

    const rowIndices = orientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
    const colIndices = orientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];

    for (let rPos = 0; rPos < 8; rPos += 1) {
      const rowIdx = rowIndices[rPos];
      const rankNum = 8 - rowIdx;

      for (let cPos = 0; cPos < 8; cPos += 1) {
        const colIdx = colIndices[cPos];
        const fileChar = FILES[colIdx];
        const squareName = `${fileChar}${rankNum}`;
        const piece = roomState.board[rowIdx][colIdx];

        const isLight = (rowIdx + colIdx) % 2 === 0;
        const sqEl = document.createElement('div');
        sqEl.className = `square ${isLight ? 'light' : 'dark'}`;
        sqEl.dataset.square = squareName;

        if (
          roomState.lastMove &&
          (roomState.lastMove.from === squareName || roomState.lastMove.to === squareName)
        ) {
          sqEl.classList.add('last-move');
        }

        if (selectedSquare === squareName) {
          sqEl.classList.add('selected');
        }

        if (
          roomState.inCheck &&
          piece &&
          piece.type === 'k' &&
          piece.color === roomState.turn
        ) {
          sqEl.classList.add('in-check');
        }

        if (legalTargetSet.has(squareName)) {
          sqEl.classList.add('can-move');
          sqEl.classList.add(piece ? 'legal-capture' : 'legal-empty');
        }

        if (cPos === 0) {
          const rankLabel = document.createElement('span');
          rankLabel.className = 'coord-rank';
          rankLabel.textContent = String(rankNum);
          sqEl.appendChild(rankLabel);
        }
        if (rPos === 7) {
          const fileLabel = document.createElement('span');
          fileLabel.className = 'coord-file';
          fileLabel.textContent = fileChar;
          sqEl.appendChild(fileLabel);
        }

        if (piece) {
          const pieceEl = document.createElement('div');
          pieceEl.className = 'piece';
          const key = `${piece.color}${piece.type.toUpperCase()}`;
          pieceEl.innerHTML = window.PIECE_SVGS[key] || '';

          const canDragThisPiece =
            interactive && piece.color === myRole && getLegalTargets(squareName).length > 0;

          if (canDragThisPiece) {
            pieceEl.classList.add('draggable');
            sqEl.classList.add('can-move');
            pieceEl.draggable = true;

            pieceEl.addEventListener('dragstart', (e) => {
              dragSourceSquare = squareName;
              selectedSquare = squareName;
              if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', squareName);
              }
              requestAnimationFrame(() => {
                document.querySelectorAll('.square').forEach((el) => {
                  const targetSq = el.dataset.square;
                  if (targetSq === squareName) el.classList.add('selected');
                  const targets = getLegalTargets(squareName);
                  if (targets.some((t) => t.to === targetSq)) {
                    el.classList.add('can-move');
                    el.classList.add(getPieceAt(targetSq) ? 'legal-capture' : 'legal-empty');
                  }
                });
              });
            });

            pieceEl.addEventListener('dragend', () => {
              dragSourceSquare = null;
              document.querySelectorAll('.square.drag-over').forEach((el) => {
                el.classList.remove('drag-over');
              });
            });
          }

          sqEl.appendChild(pieceEl);
        }

        sqEl.addEventListener('dragover', (e) => {
          if (!dragSourceSquare) return;
          const targets = getLegalTargets(dragSourceSquare);
          if (targets.some((t) => t.to === squareName)) {
            e.preventDefault();
            sqEl.classList.add('drag-over');
          }
        });

        sqEl.addEventListener('dragleave', () => {
          sqEl.classList.remove('drag-over');
        });

        sqEl.addEventListener('drop', (e) => {
          e.preventDefault();
          sqEl.classList.remove('drag-over');
          const from = dragSourceSquare || e.dataTransfer?.getData('text/plain');
          dragSourceSquare = null;
          if (from && from !== squareName) {
            tryAttemptMove(from, squareName);
          }
        });

        sqEl.addEventListener('click', () => handleSquareClick(squareName));
        boardEl.appendChild(sqEl);
      }
    }
  }

  function renderControls() {
    const isPlayer = myRole === 'w' || myRole === 'b';
    if (!isPlayer) {
      controlsCard.classList.add('hidden');
      return;
    }

    controlsCard.classList.remove('hidden');

    if (roomState.status === 'playing') {
      drawBtn.classList.remove('hidden');
      resignBtn.classList.remove('hidden');
      rematchBtn.classList.add('hidden');

      drawBtn.disabled = roomState.drawOffer === myRole;
      drawBtn.textContent =
        roomState.drawOffer === myRole ? 'Empate Pedido' : 'Pedir Empate';
    } else if (roomState.status === 'finished') {
      drawBtn.classList.add('hidden');
      resignBtn.classList.add('hidden');
      rematchBtn.classList.remove('hidden');

      const voted = roomState.rematchVotes?.includes(myRole);
      const count = roomState.rematchVotes?.length || 0;
      rematchBtn.disabled = voted;
      rematchBtn.textContent = voted
        ? `Revanche aceita (${count}/2)`
        : count > 0
          ? `Aceitar Revanche (${count}/2)`
          : 'Pedir Revanche';
    } else {
      drawBtn.classList.add('hidden');
      resignBtn.classList.add('hidden');
      rematchBtn.classList.add('hidden');
    }
  }

  function renderMoves() {
    const history = roomState.history || [];
    moveCountBadge.textContent = String(history.length);
    movesList.innerHTML = '';

    if (history.length === 0) {
      const hint = document.createElement('p');
      hint.className = 'empty-hint';
      hint.textContent = 'Nenhum lance ainda.';
      movesList.appendChild(hint);
      return;
    }

    for (let i = 0; i < history.length; i += 2) {
      const row = document.createElement('div');
      row.className = 'move-row';

      const numEl = document.createElement('span');
      numEl.className = 'move-num';
      numEl.textContent = `${Math.floor(i / 2) + 1}.`;

      const whiteMoveEl = document.createElement('span');
      whiteMoveEl.className = 'move-san';
      whiteMoveEl.textContent = history[i] || '';

      const blackMoveEl = document.createElement('span');
      blackMoveEl.className = 'move-san';
      blackMoveEl.textContent = history[i + 1] || '';

      row.append(numEl, whiteMoveEl, blackMoveEl);
      movesList.appendChild(row);
    }

    movesList.scrollTop = movesList.scrollHeight;
  }

  function renderSpectators() {
    const spectators = roomState.spectators || [];
    spectatorCountEl.textContent = String(roomState.spectatorCount || 0);
    spectatorsListEl.innerHTML = '';

    if (spectators.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-hint';
      li.textContent = 'Nenhum espectador na sala.';
      spectatorsListEl.appendChild(li);
      return;
    }

    for (const spec of spectators) {
      const li = document.createElement('li');
      li.className = 'spectator-chip';
      li.textContent = spec.name;
      spectatorsListEl.appendChild(li);
    }
  }

  function updateVoiceControlsUI() {
    if (!voiceJoinBtn) return;
    if (inVoice) {
      voiceJoinBtn.textContent = 'Sair da Voz';
      voiceJoinBtn.className = 'btn btn-danger-outline btn-sm';
      voiceMuteBtn.classList.remove('hidden');
      voiceDeafenBtn.classList.remove('hidden');
      voiceMuteBtn.textContent = voiceMuted ? 'Desmutar Mic' : 'Mutar Mic';
      voiceDeafenBtn.textContent = voiceDeafened ? 'Ativar Áudio' : 'Silenciar Áudio';
    } else {
      voiceJoinBtn.textContent = 'Entrar na Voz';
      voiceJoinBtn.className = 'btn btn-primary btn-sm';
      voiceMuteBtn.classList.add('hidden');
      voiceDeafenBtn.classList.add('hidden');
    }
  }

  function setPeerSpeaking(peerId, active, autoClearMs = 0) {
    const existingTimer = speakingTimeouts.get(peerId);
    if (existingTimer) {
      clearTimeout(existingTimer);
      speakingTimeouts.delete(peerId);
    }

    let changed = false;
    if (active) {
      if (!speakingPeers.has(peerId)) {
        speakingPeers.add(peerId);
        changed = true;
      }
      if (autoClearMs > 0) {
        const timer = setTimeout(() => {
          speakingTimeouts.delete(peerId);
          if (speakingPeers.delete(peerId)) {
            renderVoiceUsers();
          }
        }, autoClearMs);
        speakingTimeouts.set(peerId, timer);
      }
    } else if (speakingPeers.delete(peerId)) {
      changed = true;
    }

    if (changed) {
      renderVoiceUsers();
    }
  }

  function renderVoiceUsers() {
    if (!voiceUsersListEl || !voiceCountEl) return;
    updateVoiceControlsUI();

    const users = roomState?.voiceUsers || [];
    voiceCountEl.textContent = String(users.length);
    voiceUsersListEl.innerHTML = '';

    if (users.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty-hint';
      li.textContent = 'Ninguém no chat de voz.';
      voiceUsersListEl.appendChild(li);
      return;
    }

    for (const user of users) {
      const li = document.createElement('li');
      li.className = 'voice-chip';
      if (user.muted) {
        li.classList.add('muted');
      } else if (speakingPeers.has(user.id)) {
        li.classList.add('speaking');
      }
      const isMe = socket?.id && user.id === socket.id;
      const micState = user.muted ? ' (Mudo)' : '';
      li.textContent = `${user.name}${isMe ? ' (Você)' : ''}${micState}`;
      voiceUsersListEl.appendChild(li);
    }
  }

  async function joinVoice() {
    if (!currentRoomCode || !socket?.connected || !window.VitoVoice) return;
    voiceJoinBtn.disabled = true;
    voiceJoinBtn.textContent = 'Conectando voz...';

    try {
      await window.VitoVoice.startCapture({
        onChunk: (audio) => {
          if (inVoice && !voiceMuted && socket?.connected && currentRoomCode) {
            socket.volatile.emit('voice_audio', {
              code: currentRoomCode,
              audio,
              sampleRate: 16000,
            });
          }
        },
        onSpeaking: (active) => {
          if (socket?.id) {
            setPeerSpeaking(socket.id, active);
          }
        },
      });

      socket.emit('voice_join', { code: currentRoomCode }, (res) => {
        voiceJoinBtn.disabled = false;
        if (!res?.ok) {
          window.VitoVoice.stopCapture();
          showToast(res?.error || 'Não foi possível entrar no chat de voz.', 'error');
          updateVoiceControlsUI();
          return;
        }
        inVoice = true;
        voiceMuted = false;
        voiceDeafened = false;
        window.VitoVoice.setMuted(false);
        window.VitoVoice.setDeafened(false);
        renderVoiceUsers();
      });
    } catch (err) {
      voiceJoinBtn.disabled = false;
      inVoice = false;
      window.VitoVoice.stopCapture();
      updateVoiceControlsUI();
      showToast(err?.message || 'Não foi possível acessar o microfone.', 'error');
    }
  }

  function leaveVoice(notifyServer = true) {
    if (notifyServer && currentRoomCode && socket?.connected && inVoice) {
      socket.emit('voice_leave', { code: currentRoomCode });
    }
    inVoice = false;
    voiceMuted = false;
    voiceDeafened = false;
    speakingPeers.clear();
    for (const timer of speakingTimeouts.values()) {
      clearTimeout(timer);
    }
    speakingTimeouts.clear();
    window.VitoVoice?.setMuted(false);
    window.VitoVoice?.setDeafened(false);
    window.VitoVoice?.stopCapture();
    renderVoiceUsers();
  }

  function createChatMessageElement(msg) {
    const wrapper = document.createElement('div');
    wrapper.className = 'chat-msg';

    const header = document.createElement('div');
    header.className = 'chat-msg-header';

    const author = document.createElement('span');
    author.className = 'chat-author';
    author.textContent = msg.name;

    const tag = document.createElement('span');
    tag.className = `chat-role-tag ${msg.role}`;
    tag.textContent =
      msg.role === 'w' ? 'Brancas' : msg.role === 'b' ? 'Pretas' : 'Espectador';

    header.append(author, tag);

    const body = document.createElement('div');
    body.textContent = msg.text;

    wrapper.append(header, body);
    return wrapper;
  }

  function renderChatList(messages) {
    chatMessagesEl.innerHTML = '';
    if (!messages || messages.length === 0) {
      const hint = document.createElement('p');
      hint.className = 'empty-hint';
      hint.textContent = 'Converse com os jogadores e espectadores.';
      chatMessagesEl.appendChild(hint);
      return;
    }

    for (const msg of messages) {
      chatMessagesEl.appendChild(createChatMessageElement(msg));
    }
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  }

  function appendChatMessage(msg) {
    const emptyHint = chatMessagesEl.querySelector('.empty-hint');
    if (emptyHint) emptyHint.remove();
    chatMessagesEl.appendChild(createChatMessageElement(msg));
    chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  }

  // Event Listeners
  colorGroup.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      colorGroup.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      selectedColorPref = btn.dataset.value;
    });
  });

  createOnlineBtn.addEventListener('click', () => createRoom(true));
  createLocalBtn.addEventListener('click', () => createRoom(false));
  joinPlayBtn.addEventListener('click', () => joinRoomFromInput(joinInviteInput.value, false));
  joinSpectateBtn.addEventListener('click', () => joinRoomFromInput(joinInviteInput.value, true));

  joinInviteInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      joinRoomFromInput(joinInviteInput.value, false);
    }
  });

  copyPlayLinkBtn.addEventListener('click', () => copyInvite(false));
  copySpecLinkBtn.addEventListener('click', () => copyInvite(true));
  copyWebLinkBtn.addEventListener('click', copyWebLink);

  flipBoardBtn.addEventListener('click', () => {
    orientation = orientation === 'w' ? 'b' : 'w';
    renderPlayerBars();
    renderBoard();
  });

  soundToggleBtn.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    localStorage.setItem(STORAGE_SOUND_KEY, String(soundEnabled));
    updateSoundButton();
  });

  leaveRoomBtn.addEventListener('click', exitToLobby);

  voiceJoinBtn?.addEventListener('click', () => {
    if (inVoice) {
      leaveVoice(true);
    } else {
      joinVoice();
    }
  });

  voiceMuteBtn?.addEventListener('click', () => {
    if (!inVoice) return;
    voiceMuted = !voiceMuted;
    window.VitoVoice?.setMuted(voiceMuted);
    if (voiceMuted && socket?.id) {
      setPeerSpeaking(socket.id, false);
    }
    socket?.emit('voice_mute', { code: currentRoomCode, muted: voiceMuted });
    updateVoiceControlsUI();
  });

  voiceDeafenBtn?.addEventListener('click', () => {
    if (!inVoice) return;
    voiceDeafened = !voiceDeafened;
    window.VitoVoice?.setDeafened(voiceDeafened);
    updateVoiceControlsUI();
  });

  drawBtn.addEventListener('click', () => {
    socket?.emit('offer_draw', { code: currentRoomCode });
  });

  resignBtn.addEventListener('click', () => {
    if (window.confirm('Tem certeza que deseja desistir da partida?')) {
      socket?.emit('resign', { code: currentRoomCode });
    }
  });

  rematchBtn.addEventListener('click', () => {
    socket?.emit('request_rematch', { code: currentRoomCode });
  });

  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text || !currentRoomCode) return;
    socket?.emit('send_chat', { code: currentRoomCode, text });
    chatInput.value = '';
  });

  // Smooth client-side clock tick every 100ms
  setInterval(() => {
    if (!roomState || roomState.status !== 'playing' || !roomState.timeControl?.initialMs) return;
    if (roomState.history.length === 0) return;

    const topColor = orientation === 'w' ? 'b' : 'w';
    const bottomColor = orientation === 'w' ? 'w' : 'b';
    updateClockDisplay(topClockEl, topColor);
    updateClockDisplay(bottomClockEl, bottomColor);
  }, 100);

  function applyBackgroundTheme(themeId) {
    const idx = BG_THEMES.findIndex((t) => t.id === themeId);
    const theme = idx >= 0 ? BG_THEMES[idx] : BG_THEMES[0];
    if (bgLayer) {
      bgLayer.style.backgroundImage = theme.url ? `url("${theme.url}")` : 'none';
    }
    if (themeCycleBtn) {
      themeCycleBtn.textContent = `Fundo: ${theme.label}`;
    }
    localStorage.setItem(STORAGE_BG_KEY, theme.id);
    return theme;
  }

  themeCycleBtn?.addEventListener('click', () => {
    const currentId = localStorage.getItem(STORAGE_BG_KEY) || BG_THEMES[0].id;
    const currentIdx = BG_THEMES.findIndex((t) => t.id === currentId);
    const nextTheme = BG_THEMES[(currentIdx + 1) % BG_THEMES.length];
    applyBackgroundTheme(nextTheme.id);
  });

  // Initialization
  if (isNativeMobile) {
    createLocalBtn?.classList.add('hidden');
  }

  applyBackgroundTheme(localStorage.getItem(STORAGE_BG_KEY) || BG_THEMES[0].id);
  updateSoundButton();
  const savedName = localStorage.getItem(STORAGE_NAME_KEY);
  if (savedName) {
    nicknameInput.value = savedName;
  }

  if (!isNativeMobile) {
    connectToServer(window.location.origin).catch(() => {});
  }

  const params = new URLSearchParams(window.location.search);
  const urlCode = params.get('sala');
  const urlSpectator = params.get('espectador') === '1';

  if (urlCode) {
    const cleanCode = urlCode.trim().toUpperCase().slice(0, 6);
    joinInviteInput.value = cleanCode;
    if (savedName) {
      joinRoomFromInput(cleanCode, urlSpectator);
    } else {
      nicknameInput.focus();
      showToast(`Digite seu apelido para entrar na sala ${cleanCode}.`, 'info');
    }
  }
})();
