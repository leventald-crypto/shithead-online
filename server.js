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
  return room.players.filter(p => !p.finished
                             
