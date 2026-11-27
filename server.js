const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const HTML_PATH = path.join(__dirname, 'shithead.html');

const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'];
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const RANK_LABELS = {
  '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7',
  '8': '8', '9': '9', '10': '10', 'J': 'נסיך', 'Q': 'מלכה', 'K': 'מלך', 'A': 'אס'
};

const rooms = new Map();

function createDeck(includeJokers = false) {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ id: `${rank}-${suit}-${crypto.randomUUID().slice(0, 6)}`, rank, suit, isJoker: false });
    }
  }
  if (includeJokers) {
    for (let i = 0; i < 2; i++) {
      deck.push({ id: `JOKER-${i}-${crypto.randomUUID().slice(0, 6)}`, rank: 'JOKER', suit: 'joker', isJoker: true });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function generateRoomCode() {
  let code = '';
  for (let attempt = 0; attempt < 20; attempt++) {
    const num = Math.floor(1000 + Math.random() * 9000);
    code = `SHIT-${num}`;
    if (!rooms.has(code)) return code;
  }
  return `SHIT-${crypto.randomInt(1000, 9999)}`;
}

function getEffectiveRank(card, declaredRank = null) {
  if (!card) return null;
  if (card.isJoker) return declaredRank || 'A';
  return card.rank;
}

function rankPower(rank) {
  const order = { '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, 'J': 11, 'Q': 12, 'K': 13, 'A': 14, '10': 15, '2': 16 };
  return order[rank] || 0;
}

function getTopEffectiveCard(pile) {
  for (let i = pile.length - 1; i >= 0; i--) {
    const entry = pile[i];
    const eff = entry.declaredRank || (entry.card.isJoker ? 'A' : entry.card.rank);
    if (eff !== '3') {
      return { entry, effRank: eff };
    }
  }
  return null;
}

function isLegalPlay(pile, cards, declaredRank = null) {
  if (!Array.isArray(cards) || cards.length === 0) return false;
  const firstEff = getEffectiveRank(cards[0], declaredRank);
  for (const c of cards) {
    const eff = getEffectiveRank(c, declaredRank);
    if (eff !== firstEff) return false;
  }

  const top = getTopEffectiveCard(pile);
  if (!top) return true;

  if (firstEff === '2' || firstEff === '10' || firstEff === '3') return true;
  if (top.effRank === '2') {
    return rankPower(firstEff) >= rankPower('2') || firstEff === '10' || firstEff === '2' || firstEff === '3';
  }
  if (top.effRank === '7') {
    return rankPower(firstEff) <= rankPower('7') || firstEff === '2' || firstEff === '10' || firstEff === '3';
  }
  return rankPower(firstEff) >= rankPower(top.effRank);
}

function checkFourOfAKindBurn(pile) {
  if (pile.length < 4) return false;
  const lastFour = pile.slice(-4).map(item => item.declaredRank || (item.card.isJoker ? null : item.card.rank));
  if (lastFour.some(r => !r)) return false;
  return lastFour.every(r => r === lastFour[0]);
}

function drawUpToThree(room, player) {
  while (player.hand.length < 3 && room.deck.length > 0) {
    player.hand.push(room.deck.pop());
  }
}

function getActivePlayers(room) {
  return room.players.filter(p => !p.finished);
}

function nextActiveIndex(room, fromIdx, steps = 1) {
  const n = room.players.length;
  if (n === 0) return 0;
  let idx = fromIdx;
  let moved = 0;
  let guard = 0;
  while (moved < steps && guard < n * 10) {
    idx = (idx + 1) % n;
    if (!room.players[idx].finished) {
      moved++;
    }
    guard++;
  }
  return idx;
}

function startGame(room) {
  room.deck = createDeck(false);
  room.pile = [];
  room.discardCount = 0;
  room.started = true;
  room.winnerId = null;
  room.lastMessage = 'המשחק התחיל! בהצלחה.';

  for (const p of room.players) {
    p.blind = [room.deck.pop(), room.deck.pop(), room.deck.pop()];
    p.faceUp = [room.deck.pop(), room.deck.pop(), room.deck.pop()];
    p.hand = [room.deck.pop(), room.deck.pop(), room.deck.pop()];
    p.finished = false;
  }

  room.turnIndex = 0;
  broadcastRoomState(room);
}

function serializePlayerForViewer(player, viewerId, room) {
  const isSelf = player.id === viewerId;
  return {
    id: player.id,
    name: player.name,
    isHost: player.id === room.hostId,
    connected: player.connected,
    finished: player.finished,
    blindCount: player.blind.length,
    blind: isSelf && player.hand.length === 0 && player.faceUp.length === 0
      ? player.blind.map((c, idx) => ({ id: c.id, index: idx, hidden: true }))
      : player.blind.map((c, idx) => ({ id: c.id, index: idx, hidden: true })),
    faceUp: player.faceUp,
    hand: isSelf ? player.hand : [],
    handCount: player.hand.length
  };
}

function broadcastRoomState(room) {
  for (const p of room.players) {
    if (!p.ws || p.ws.readyState !== 1) continue;
    const payload = {
      type: 'ROOM_STATE',
      code: room.code,
      started: room.started,
      maxPlayers: room.maxPlayers,
      deckCount: room.deck.length,
      pile: room.pile,
      discardCount: room.discardCount,
      turnPlayerId: room.started && room.players[room.turnIndex] ? room.players[room.turnIndex].id : null,
      winnerId: room.winnerId,
      message: room.lastMessage,
      youId: p.id,
      players: room.players.map(pl => serializePlayerForViewer(pl, p.id, room))
    };
    p.ws.send(JSON.stringify(payload));
  }
}

function sendError(ws, msg) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify({ type: 'ERROR', message: msg }));
  }
}

function handlePlayCards(room, player, msg) {
  if (!room.started || room.winnerId) return sendError(player.ws, 'המשחק אינו פעיל כרגע.');
  const currentPlayer = room.players[room.turnIndex];
  const cardIds = Array.isArray(msg.cardIds) ? msg.cardIds : [];
  if (cardIds.length === 0) return sendError(player.ws, 'לא נבחרו קלפים.');

  let sourceZone = null;
  let selectedCards = [];

  if (player.hand.length > 0) {
    selectedCards = player.hand.filter(c => cardIds.includes(c.id));
    sourceZone = 'hand';
  } else if (player.faceUp.length > 0) {
    selectedCards = player.faceUp.filter(c => cardIds.includes(c.id));
    sourceZone = 'faceUp';
  } else if (player.blind.length > 0) {
    if (cardIds.length !== 1) return sendError(player.ws, 'מהקלפים העיוורים ניתן לבחור קלף אחד בלבד.');
    const idx = msg.blindIndex;
    if (typeof idx !== 'number' || !player.blind[idx]) return sendError(player.ws, 'קלף עיוור לא תקין.');
    selectedCards = [player.blind[idx]];
    sourceZone = 'blind';
  }

  if (selectedCards.length !== cardIds.length) {
    return sendError(player.ws, 'חלק מהקלפים שנבחרו אינם זמינים.');
  }

  const isCutIn = currentPlayer.id !== player.id;
  if (isCutIn) {
    const top = getTopEffectiveCard(room.pile);
    const eff = getEffectiveRank(selectedCards[0], msg.declaredRank);
    const canCutIn = (eff === '4' && room.pile.length === 0) || (top && eff === top.effRank);
    if (!canCutIn) {
      return sendError(player.ws, 'התפרצות מותרת רק עם 4 על ערימה ריקה או השוואת ערך לערימה.');
    }
  }

  const legal = isLegalPlay(room.pile, selectedCards, msg.declaredRank);
  if (!legal) {
    if (sourceZone === 'blind') {
      player.blind = player.blind.filter(c => c.id !== selectedCards[0].id);
      player.hand.push(...room.pile.map(x => x.card), selectedCards[0]);
      room.pile = [];
      room.lastMessage = `${player.name} שלף קלף עיוור לא חוקי ואסף את כל הערימה!`;
      room.turnIndex = nextActiveIndex(room, room.players.indexOf(player), 1);
      broadcastRoomState(room);
      return;
    }
    return sendError(player.ws, 'מהלך לא חוקי לפי מצב הערימה הנוכחי.');
  }

  if (sourceZone === 'hand') {
    player.hand = player.hand.filter(c => !cardIds.includes(c.id));
  } else if (sourceZone === 'faceUp') {
    player.faceUp = player.faceUp.filter(c => !cardIds.includes(c.id));
  } else if (sourceZone === 'blind') {
    player.blind = player.blind.filter(c => c.id !== selectedCards[0].id);
  }

  for (const c of selectedCards) {
    room.pile.push({ card: c, playedBy: player.id, declaredRank: msg.declaredRank || null });
  }

  if (sourceZone === 'hand') {
    drawUpToThree(room, player);
  }

  if (player.hand.length === 0 && player.faceUp.length === 0 && player.blind.length === 0) {
    player.finished = true;
    const remaining = getActivePlayers(room);
    if (remaining.length <= 1) {
      room.winnerId = player.id;
      room.lastMessage = `${player.name} סיים את כל הקלפים וניצח!`;
      broadcastRoomState(room);
      return;
    }
  }

  const effRank = getEffectiveRank(selectedCards[0], msg.declaredRank);
  const burnedByFour = checkFourOfAKindBurn(room.pile);
  const burnedByTen = effRank === '10';

  if (burnedByTen || burnedByFour) {
    room.discardCount += room.pile.length;
    room.pile = [];
    room.turnIndex = room.players.indexOf(player);
    room.lastMessage = burnedByTen
      ? `${player.name} שרף את הערימה עם 10! התור נשאר אצלו.`
      : `${player.name} השלים רביעייה ושרף את הערימה! התור נשאר אצלו.`;
    broadcastRoomState(room);
    return;
  }

  if (effRank === '8') {
    const activeCount = getActivePlayers(room).length;
    const pIdx = room.players.indexOf(player);
    if (activeCount <= 2) {
      room.turnIndex = pIdx;
      room.lastMessage = `${player.name} שיחק ${selectedCards.length} שמיניות ב-2 שחקנים — התור נשאר אצלו!`;
    } else {
      room.turnIndex = nextActiveIndex(room, pIdx, selectedCards.length + 1);
      room.lastMessage = `${player.name} שיחק ${selectedCards.length} שמיניות ודילג על ${selectedCards.length} שחקנים!`;
    }
    broadcastRoomState(room);
    return;
  }

  room.turnIndex = nextActiveIndex(room, room.players.indexOf(player), 1);
  room.lastMessage = `${player.name} הניח ${selectedCards.length} קלף (${RANK_LABELS[effRank] || effRank}).`;
  broadcastRoomState(room);
}

function handlePickUpPile(room, player) {
  if (!room.started || room.winnerId) return sendError(player.ws, 'המשחק אינו פעיל.');
  const currentPlayer = room.players[room.turnIndex];
  if (currentPlayer.id !== player.id) return sendError(player.ws, 'זה לא התור שלך.');
  if (room.pile.length === 0) return sendError(player.ws, 'הערימה ריקה.');

  player.hand.push(...room.pile.map(item => item.card));
  room.pile = [];
  room.lastMessage = `${player.name} אסף את הערימה.`;
  room.turnIndex = nextActiveIndex(room, room.players.indexOf(player), 1);
  broadcastRoomState(room);
}

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url.startsWith('/?')) {
    fs.readFile(HTML_PATH, 'utf8', (err, data) => {
      if (err) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h1>Shithead Online Server Running</h1><p>Place shithead.html in the server folder.</p>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(data);
    });
    return;
  }
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  res.writeHead(404);
  res.end('Not Found');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  let currentRoom = null;
  let currentPlayer = null;

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return sendError(ws, 'הודעה לא תקינה.');
    }

    if (msg.type === 'CREATE_ROOM') {
      const code = generateRoomCode();
      const playerId = crypto.randomUUID();
      const maxPlayers = Math.min(4, Math.max(2, Number(msg.maxPlayers) || 4));
      const player = {
        id: playerId,
        name: (msg.name || 'שחקן 1').trim().slice(0, 20),
        ws,
        connected: true,
        hand: [],
        faceUp: [],
        blind: [],
        finished: false
      };
      const room = {
        code,
        hostId: playerId,
        maxPlayers,
        started: false,
        winnerId: null,
        deck: [],
        pile: [],
        discardCount: 0,
        turnIndex: 0,
        lastMessage: `חדר ${code} נוצר. ממתין לשחקנים נוספים...`,
        players: [player]
      };
      rooms.set(code, room);
      currentRoom = room;
      currentPlayer = player;
      broadcastRoomState(room);
      return;
    }

    if (msg.type === 'JOIN_ROOM') {
      const code = String(msg.code || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) return sendError(ws, 'קוד חדר לא נמצא.');
      if (room.started) return sendError(ws, 'המשחק בחדר זה כבר התחיל.');
      if (room.players.length >= room.maxPlayers) return sendError(ws, 'החדר מלא.');

      const playerId = crypto.randomUUID();
      const player = {
        id: playerId,
        name: (msg.name || `שחקן ${room.players.length + 1}`).trim().slice(0, 20),
        ws,
        connected: true,
        hand: [],
        faceUp: [],
        blind: [],
        finished: false
      };
      room.players.push(player);
      currentRoom = room;
      currentPlayer = player;
      room.lastMessage = `${player.name} הצטרף לחדר ${code}.`;
      broadcastRoomState(room);
      return;
    }

    if (!currentRoom || !currentPlayer) {
      return sendError(ws, 'עליך ליצור חדר או להצטרף לחדר קודם.');
    }

    if (msg.type === 'START_GAME') {
      if (currentRoom.hostId !== currentPlayer.id) {
        return sendError(ws, 'רק יוצר החדר יכול להתחיל את המשחק.');
      }
      if (currentRoom.players.length < 2) {
        return sendError(ws, 'נדרשים לפחות 2 שחקנים כדי להתחיל.');
      }
      startGame(currentRoom);
      return;
    }

    if (msg.type === 'PLAY_CARDS') {
      handlePlayCards(currentRoom, currentPlayer, msg);
      return;
    }

    if (msg.type === 'PICK_UP_PILE') {
      handlePickUpPile(currentRoom, currentPlayer);
      return;
    }
  });

  ws.on('close', () => {
    if (currentRoom && currentPlayer) {
      currentPlayer.connected = false;
      currentRoom.lastMessage = `${currentPlayer.name} התנתק מהחדר.`;
      broadcastRoomState(currentRoom);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Shithead WebSocket server running on port ${PORT}`);
});
      
