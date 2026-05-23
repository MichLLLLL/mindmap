/**
 * Socket.io real-time collaboration handler
 *
 * Events (client → server):
 *   board:join        { boardId }
 *   board:op          { boardId, op }
 *   cursor:move       { boardId, x, y }
 *
 * Events (server → client):
 *   board:state       full snapshot on join
 *   board:op          broadcast op to other clients in room
 *   board:peers       list of currently connected users in the room
 *   cursor:move       { socketId, userId, x, y, displayName, avatar }
 *   error             { message }
 */

const Board = require('../models/Board');
const { socketAuth } = require('../middleware/auth');

// In-memory map: boardId → Map<socketId, peerInfo>
const rooms = new Map();

// Debounced save queue: boardId → { boardId, timer }
const saveQueue = new Map();
const SAVE_DELAY_MS = 1500;

function getRoomKey(boardId) { return `board:${boardId}`; }

function getPeers(boardId) {
  const room = rooms.get(String(boardId));
  if (!room) return [];
  return [...room.values()];
}

// Charge le board depuis MongoDB, applique l'op, et planifie la sauvegarde
async function applyAndSchedule(boardId, op) {
  const board = await Board.findById(boardId);
  if (!board) { console.error('[DB] Board introuvable:', boardId); return; }

  applyOp(board, op);

  // markModified sur les champs Mixed/Array pour forcer Mongoose à les sauvegarder
  board.markModified('cards');
  board.markModified('connections');

  // Debounce : annule le timer précédent et relance
  const key = String(boardId);
  if (saveQueue.has(key)) clearTimeout(saveQueue.get(key));

  const timer = setTimeout(async () => {
    try {
      await board.save();
      saveQueue.delete(key);
      console.log(`[DB] Board ${boardId} sauvegardé (${board.cards.length} cards)`);
    } catch (err) {
      console.error('[DB] Save error:', err.message);
    }
  }, SAVE_DELAY_MS);

  saveQueue.set(key, timer);
}

module.exports = function attachSocket(io) {
  io.use(socketAuth);

  io.on('connection', socket => {
    const user = socket.user;
    console.log(`[Socket] connect  user=${user.displayName}  socket=${socket.id}`);

    // ── Join a board room ──────────────────────────────────────────────────────
    socket.on('board:join', async ({ boardId }) => {
      try {
        const board = await Board.findById(boardId);
        if (!board) return socket.emit('error', { message: 'Board introuvable' });
        if (!board.isMember(user._id)) return socket.emit('error', { message: 'Accès refusé' });

        const roomKey = getRoomKey(boardId);

        // Quitter les autres rooms board
        for (const r of socket.rooms) {
          if (r.startsWith('board:') && r !== roomKey) {
            socket.leave(r);
            const prevId = r.replace('board:', '');
            if (rooms.has(prevId)) rooms.get(prevId).delete(socket.id);
            io.to(r).emit('board:peers', getPeers(prevId));
          }
        }

        socket.join(roomKey);
        socket.currentBoardId = String(boardId);

        if (!rooms.has(String(boardId))) rooms.set(String(boardId), new Map());
        rooms.get(String(boardId)).set(socket.id, {
          socketId:    socket.id,
          userId:      String(user._id),
          displayName: user.displayName,
          avatar:      user.avatar || null
        });

        // Envoyer l'état complet au client qui rejoint
        socket.emit('board:state', board.toSnapshot());

        // Notifier tout le monde de la mise à jour des peers
        io.to(roomKey).emit('board:peers', getPeers(boardId));

        console.log(`[Socket] ${user.displayName} a rejoint le board ${boardId} (${board.cards.length} cards en DB)`);
      } catch (err) {
        console.error('[Socket] board:join error:', err.message);
        socket.emit('error', { message: err.message });
      }
    });

    // ── Board operation ────────────────────────────────────────────────────────
    socket.on('board:op', async ({ boardId, op }) => {
      try {
        // Vérification rapide des droits sans recharger le board entier
        const board = await Board.findById(boardId).select('owner members');
        if (!board) return;
        if (!board.isMember(user._id)) return;

        // Appliquer l'op et planifier la sauvegarde
        await applyAndSchedule(boardId, op);

        // Broadcaster aux autres clients dans la room
        socket.to(getRoomKey(boardId)).emit('board:op', {
          op,
          from: {
            userId:      String(user._id),
            displayName: user.displayName,
            avatar:      user.avatar || null
          }
        });
      } catch (err) {
        console.error('[Socket] board:op error:', err.message, '| op:', JSON.stringify(op));
      }
    });

    // ── Cursor move (non persisté) ─────────────────────────────────────────────
    socket.on('cursor:move', ({ boardId, x, y }) => {
      socket.to(getRoomKey(boardId)).emit('cursor:move', {
        socketId:    socket.id,
        userId:      String(user._id),
        displayName: user.displayName,
        avatar:      user.avatar || null,
        x, y
      });
    });

    // ── Disconnect ─────────────────────────────────────────────────────────────
    socket.on('disconnect', () => {
      console.log(`[Socket] disconnect user=${user.displayName} socket=${socket.id}`);
      for (const [boardId, room] of rooms.entries()) {
        if (room.has(socket.id)) {
          room.delete(socket.id);
          if (room.size === 0) rooms.delete(boardId);
          else io.to(getRoomKey(boardId)).emit('board:peers', getPeers(boardId));
        }
      }
    });
  });
};

// ─── Applique une opération sur le document Board Mongoose ───────────────────

function applyOp(board, op) {
  switch (op.type) {

    case 'card:add': {
      if (!op.card || !op.card.id) { console.warn('[applyOp] card:add sans id'); return; }
      // Idempotent : supprimer l'existant avant d'ajouter
      board.cards = board.cards.filter(c => c && c.id !== op.card.id);
      board.cards.push({ ...op.card });
      if (op.cardCount !== undefined && op.cardCount > (board.cardCount || 0)) {
        board.cardCount = op.cardCount;
      }
      break;
    }

    case 'card:move': {
      const idx = board.cards.findIndex(c => c && c.id === op.id);
      if (idx !== -1) {
        board.cards[idx] = { ...board.cards[idx], x: op.x, y: op.y };
      }
      break;
    }

    case 'card:update': {
      const idx = board.cards.findIndex(c => c && c.id === op.id);
      if (idx !== -1 && op.patch) {
        board.cards[idx] = { ...board.cards[idx], ...op.patch };
      }
      break;
    }

    case 'card:delete': {
      board.cards       = board.cards.filter(c => c && c.id !== op.id);
      board.connections = board.connections.filter(c => c.f !== op.id && c.t !== op.id);
      break;
    }

    case 'card:resize': {
      const idx = board.cards.findIndex(c => c && c.id === op.id);
      if (idx !== -1) {
        board.cards[idx] = {
          ...board.cards[idx],
          w: op.w,
          ...(op.h !== undefined ? { h: op.h } : {})
        };
      }
      break;
    }

    case 'conn:add': {
      const exists = board.connections.some(
        c => (c.f === op.f && c.t === op.t) || (c.f === op.t && c.t === op.f)
      );
      if (!exists) board.connections.push({ f: op.f, t: op.t });
      break;
    }

    case 'conn:delete': {
      board.connections = board.connections.filter(
        c => !((c.f === op.f && c.t === op.t) || (c.f === op.t && c.t === op.f))
      );
      break;
    }

    case 'conn:clear': {
      board.connections = [];
      break;
    }

    case 'board:view': {
      board.view = { scale: op.scale, panX: op.panX, panY: op.panY };
      break;
    }

    case 'board:counters': {
      if (op.cardCount    !== undefined) board.cardCount    = Math.max(board.cardCount    || 0, op.cardCount);
      if (op.todoN        !== undefined) board.todoN        = Math.max(board.todoN        || 0, op.todoN);
      if (op.tableCounter !== undefined) board.tableCounter = Math.max(board.tableCounter || 0, op.tableCounter);
      break;
    }

    default:
      console.warn('[applyOp] op inconnue:', op.type);
  }
}
