import { DurableObject } from "cloudflare:workers";

const FILTERS = ["chipmunk", "giant", "alien", "anon"];
const COLORS = [
  "#FF2E4C", "#FF7A00", "#00D084", "#3B82F6",
  "#A855F7", "#EC4899", "#EAB308", "#06B6D4"
];

const EMPTY_ROOM_TTL_MS = 3 * 60 * 1000; // 3-min grace window for refreshes when empty

const DECKS = {
  chaotic: {
    label: "Chaotic",
    emoji: "🔥",
    prompts: [
      "Defend your worst impulse purchase like your life depends on it.",
      "Give an anonymous hot take about someone in this room—no names.",
      "What is a tiny crime you genuinely think you could get away with?",
      "Confess the pettiest reason you ever stopped talking to someone.",
      "What's the most embarrassing thing currently in your search history or camera roll?",
      "Roast the host's taste in music, food, or life choices.",
      "If you had to fake your own disappearance tonight, what's your exact plan?",
      "What's a lie you told years ago that you still have to keep up?",
      "Admit a wildly red-flag opinion you secretly agree with.",
      "Who in this group would get eliminated first on a survival show, and why?",
      "Tell us the worst text you ever sent to the wrong person.",
      "Pitch a terrible business idea with 100% shark-tank confidence.",
      "What's something you pretend to understand every time people bring it up?",
      "Give a 5-second dramatic apology for something you're not actually sorry for."
    ]
  },
  hottakes: {
    label: "Hot Takes",
    emoji: "🌶️",
    prompts: [
      "Name an insanely popular food that is actually completely overrated.",
      "What's a movie or show everyone loves that you secretly think is trash?",
      "Drop an unpopular opinion that would get you kicked out of a group chat.",
      "Which everyday social rule needs to be deleted immediately?",
      "What's a hill you will gladly die on even if everyone here disagrees?",
      "What's something people spend way too much money on for zero reason?",
      "Settle a debate nobody asked for in under 10 seconds.",
      "What's a trend from the last 5 years we need to apologize for as a society?",
      "Give your most brutal 1-star review of a famous city, brand, or celebrity.",
      "What's an adult responsibility you still feel like a fake adult doing?",
      "Name one thing from your childhood that was objectively better than today's version.",
      "What's a completely harmless habit that instantly annoys you?"
    ]
  },
  family: {
    label: "Family",
    emoji: "🏠",
    prompts: [
      "What's a childhood rule in your house that made zero sense?",
      "Describe the funniest disaster that ever happened on a family trip or dinner.",
      "If you won $10,000 today and had to spend it in 24 hours, what are you buying?",
      "What's a food combination you love that makes everyone else judge you?",
      "Do your best impression of a movie trailer narrator describing your week.",
      "What's a skill you are weirdly confident you could beat everyone here at?",
      "What's the worst gift you ever pretended to love?",
      "If you had to eat only one fast-food menu item for a whole year, what is it?",
      "Confess something you broke as a kid and blamed on somebody else.",
      "What's the most dramatic overreaction you've ever had to a tiny inconvenience?",
      "Invent a fake excuse for being 2 hours late to dinner.",
      "Give a serious weather forecast for your current mood."
    ]
  }
};

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export class WhodisRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.code = "";
    this.created = false;
    this.lastActivity = 0;

    this.phase = "lobby";
    this.deck = "chaotic";
    this.voiceMode = "locked";
    this.roundNumber = 0;
    this.prompt = "";
    this.roundFilter = "chipmunk";
    this.usedPrompts = new Set();

    this.players = new Map();
    this.sockets = new Map();
    this.playerSockets = new Map();
    this.hostId = null;

    this.clips = new Map();
    this.submissions = new Map();
    this.roundClips = [];
    this.clipIndex = 0;
    this.votes = {};
    this.lastReveal = null;
    this.liveCallInterest = new Set();
  }

  isRoomActive() {
    if (!this.created) return false;
    if (this.getConnectedPlayers().length > 0) return true;
    return Date.now() - this.lastActivity < EMPTY_ROOM_TTL_MS;
  }

  resetRoomData() {
    this.phase = "lobby";
    this.deck = "chaotic";
    this.voiceMode = "locked";
    this.roundNumber = 0;
    this.prompt = "";
    this.roundFilter = "chipmunk";
    this.usedPrompts.clear();
    this.players.clear();
    this.hostId = null;
    this.clips.clear();
    this.submissions.clear();
    this.roundClips = [];
    this.clipIndex = 0;
    this.votes = {};
    this.lastReveal = null;
    this.liveCallInterest.clear();
  }

  async fetch(request) {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/api\/room\/([A-Za-z]{4})\/(.*)$/);
    if (!match) return new Response("Bad room route", { status: 400 });

    this.code = match[1].toUpperCase();
    const subpath = match[2];

    // 0a. Explicitly initialize room when host clicks Create New Room
    if (subpath === "init" && request.method === "POST") {
      if (this.isRoomActive()) {
        return Response.json({ error: "Room code already in use." }, { status: 409 });
      }
      this.resetRoomData();
      this.created = true;
      this.lastActivity = Date.now();
      return Response.json({ ok: true, code: this.code });
    }

    // 0b. Fast existence check before joining
    if (subpath === "exists" && request.method === "GET") {
      return Response.json({ exists: this.isRoomActive() });
    }

    // 1. WebSocket connection
    if (subpath === "ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected WebSocket", { status: 426 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();

      server.addEventListener("message", (event) => {
        this.handleMessage(server, event.data);
      });
      server.addEventListener("close", () => {
        this.handleDisconnect(server);
      });
      server.addEventListener("error", () => {
        this.handleDisconnect(server);
      });

      return new Response(null, { status: 101, webSocket: client });
    }

    // 2. Upload warped audio clip (binary WAV, stored in RAM only)
    if (subpath === "clip" && request.method === "POST") {
      const playerId = url.searchParams.get("playerId") || "";
      const filter = url.searchParams.get("filter") || this.roundFilter;

      if (!this.isRoomActive() || this.phase !== "recording") {
        return Response.json({ error: "Not accepting recordings right now." }, { status: 409 });
      }
      if (!this.players.has(playerId)) {
        return Response.json({ error: "Player not in room." }, { status: 403 });
      }

      const bytes = await request.arrayBuffer();
      if (bytes.byteLength < 1000 || bytes.byteLength > 1500000) {
        return Response.json({ error: "Audio clip size invalid." }, { status: 400 });
      }

      const existing = this.submissions.get(playerId);
      if (existing) this.clips.delete(existing.clipId);

      const clipId = `${this.roundNumber}_${crypto.randomUUID().slice(0, 8)}`;
      this.clips.set(clipId, bytes);
      this.submissions.set(playerId, {
        clipId,
        playerId,
        filter: FILTERS.includes(filter) ? filter : this.roundFilter
      });
      this.lastActivity = Date.now();

      const connectedPlayers = this.getConnectedPlayers();
      const allReady =
        connectedPlayers.length > 0 &&
        connectedPlayers.every((p) => this.submissions.has(p.id));

      if (allReady) {
        this.beginVoting();
      } else {
        this.broadcastState();
      }

      return Response.json({ ok: true, clipId });
    }

    // 3. Stream clip back to players & Reel exporter
    if (subpath.startsWith("clip/") && request.method === "GET") {
      const clipId = subpath.slice("clip/".length);
      const bytes = this.clips.get(clipId);
      if (!bytes) {
        return new Response("Clip expired", { status: 404 });
      }
      return new Response(bytes, {
        headers: {
          "Content-Type": "audio/wav",
          "Cache-Control": "no-store"
        }
      });
    }

    return new Response("Not found", { status: 404 });
  }

  getConnectedPlayers() {
    return [...this.players.values()].filter((p) => p.connected);
  }

  ensureHost() {
    const current = this.hostId ? this.players.get(this.hostId) : null;
    if (current && current.connected) return;
    const next = this.getConnectedPlayers().sort((a, b) => a.joinedAt - b.joinedAt)[0];
    this.hostId = next ? next.id : null;
  }

  pickPrompt(deckId) {
    const deck = DECKS[deckId] || DECKS.chaotic;
    let available = deck.prompts.filter((p) => !this.usedPrompts.has(p));
    if (available.length === 0) {
      deck.prompts.forEach((p) => this.usedPrompts.delete(p));
      available = deck.prompts;
    }
    const chosen = available[Math.floor(Math.random() * available.length)];
    this.usedPrompts.add(chosen);
    return chosen;
  }

  handleMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : "");
    } catch {
      return;
    }

    if (msg.type === "ping") {
      this.lastActivity = Date.now();
      this.safeSend(ws, { type: "pong" });
      return;
    }

    if (msg.type === "join") {
      // Block random / expired codes that were never created
      if (!this.isRoomActive()) {
        this.safeSend(ws, {
          type: "error",
          message: `Room ${this.code} not found. Double-check the code or create a new room.`
        });
        try { ws.close(4004, "Room not found"); } catch {}
        return;
      }

      const cleanName = String(msg.name || "Player")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 18) || "Player";

      let playerId = typeof msg.playerId === "string" && msg.playerId.trim()
        ? msg.playerId.trim().slice(0, 32)
        : crypto.randomUUID().slice(0, 10);

      let player = this.players.get(playerId);
      if (!player) {
        if (this.players.size >= 16) {
          this.safeSend(ws, { type: "error", message: "Room is full (max 16 players)." });
          try { ws.close(4003, "Room full"); } catch {}
          return;
        }
        player = {
          id: playerId,
          name: cleanName,
          color: COLORS[this.players.size % COLORS.length],
          score: 0,
          connected: true,
          joinedAt: Date.now()
        };
        this.players.set(playerId, player);
      } else {
        player.name = cleanName;
        player.connected = true;
      }

      const oldWs = this.playerSockets.get(playerId);
      if (oldWs && oldWs !== ws) {
        this.sockets.delete(oldWs);
        try { oldWs.close(1000, "Reconnected elsewhere"); } catch {}
      }

      this.sockets.set(ws, playerId);
      this.playerSockets.set(playerId, ws);
      this.lastActivity = Date.now();
      this.ensureHost();

      this.safeSend(ws, { type: "joined", playerId, code: this.code });
      this.broadcastState();
      return;
    }

    const playerId = this.sockets.get(ws);
    if (!playerId) return;
    this.lastActivity = Date.now();
    const isHost = playerId === this.hostId;

    if (msg.type === "update_settings" && isHost && this.phase === "lobby") {
      if (msg.deck && DECKS[msg.deck]) this.deck = msg.deck;
      if (msg.voiceMode === "locked" || msg.voiceMode === "any") {
        this.voiceMode = msg.voiceMode;
      }
      this.broadcastState();
      return;
    }

    if (msg.type === "want_live_call") {
      this.liveCallInterest.add(playerId);
      this.broadcastState();
      return;
    }

    if (msg.type === "start_round" && isHost) {
      if (this.phase !== "lobby" && this.phase !== "scoreboard") return;
      this.roundNumber += 1;
      this.clips.clear();
      this.submissions.clear();
      this.roundClips = [];
      this.clipIndex = 0;
      this.votes = {};
      this.lastReveal = null;

      const customPrompt = typeof msg.customPrompt === "string"
        ? msg.customPrompt.trim().slice(0, 140)
        : "";
      this.prompt = customPrompt || this.pickPrompt(this.deck);
      this.roundFilter = this.voiceMode === "locked"
        ? FILTERS[Math.floor(Math.random() * FILTERS.length)]
        : "any";

      this.phase = "recording";
      this.broadcastState();
      return;
    }

    if (msg.type === "reroll_prompt" && isHost && this.phase === "recording") {
      this.prompt = this.pickPrompt(this.deck);
      this.broadcastState();
      return;
    }

    if (msg.type === "start_voting" && isHost && this.phase === "recording") {
      if (this.submissions.size === 0) return;
      this.beginVoting();
      return;
    }

    if (msg.type === "cast_vote" && this.phase === "voting") {
      const currentClip = this.roundClips[this.clipIndex];
      if (!currentClip) return;

      const suspectId = String(msg.suspectId || "");
      if (!this.players.has(suspectId)) return;

      const connected = this.getConnectedPlayers();
      if (connected.length > 1 && playerId === currentClip.playerId) return;

      this.votes[playerId] = suspectId;

      const eligibleVoters = connected.length > 1
        ? connected.filter((p) => p.id !== currentClip.playerId)
        : connected;

      const allVoted =
        eligibleVoters.length > 0 &&
        eligibleVoters.every((p) => Boolean(this.votes[p.id]));

      if (allVoted) {
        this.revealCurrentClip();
      } else {
        this.broadcastState();
      }
      return;
    }

    if (msg.type === "force_reveal" && isHost && this.phase === "voting") {
      this.revealCurrentClip();
      return;
    }

    if (msg.type === "next_clip" && isHost && this.phase === "reveal") {
      if (this.clipIndex + 1 < this.roundClips.length) {
        this.clipIndex += 1;
        this.votes = {};
        this.lastReveal = null;
        this.phase = "voting";
      } else {
        this.phase = "scoreboard";
      }
      this.broadcastState();
      return;
    }

    if (msg.type === "back_to_lobby" && isHost) {
      this.clips.clear();
      this.submissions.clear();
      this.roundClips = [];
      this.votes = {};
      this.lastReveal = null;
      this.phase = "lobby";
      this.broadcastState();
    }
  }

  beginVoting() {
    const shuffled = shuffle([...this.submissions.values()]);
    this.roundClips = shuffled.map((sub, idx) => ({
      clipId: sub.clipId,
      playerId: sub.playerId,
      filter: sub.filter,
      codename: `AGENT ${String(idx + 1).padStart(2, "0")}`
    }));
    this.clipIndex = 0;
    this.votes = {};
    this.lastReveal = null;
    this.phase = "voting";
    this.broadcastState();
  }

  revealCurrentClip() {
    if (this.phase !== "voting") return;
    const clip = this.roundClips[this.clipIndex];
    if (!clip) return;

    const speaker = this.players.get(clip.playerId);
    const tally = new Map();
    let totalVotes = 0;
    let fooledCount = 0;
    const roundPoints = {};

    for (const [voterId, suspectId] of Object.entries(this.votes)) {
      totalVotes += 1;
      if (!tally.has(suspectId)) {
        const suspect = this.players.get(suspectId);
        tally.set(suspectId, {
          suspectId,
          suspectName: suspect ? suspect.name : "Unknown",
          count: 0,
          voters: []
        });
      }
      const voter = this.players.get(voterId);
      const entry = tally.get(suspectId);
      entry.count += 1;
      entry.voters.push(voter ? voter.name : "Player");

      if (suspectId === clip.playerId) {
        if (voter && voterId !== clip.playerId) {
          voter.score += 100;
          roundPoints[voterId] = (roundPoints[voterId] || 0) + 100;
        }
      } else {
        fooledCount += 1;
      }
    }

    if (speaker && fooledCount > 0) {
      const bonus = fooledCount * 50;
      speaker.score += bonus;
      roundPoints[speaker.id] = (roundPoints[speaker.id] || 0) + bonus;
    }

    const breakdown = [...tally.values()]
      .map((item) => ({
        ...item,
        pct: totalVotes > 0 ? Math.round((item.count / totalVotes) * 100) : 0,
        isCorrect: item.suspectId === clip.playerId
      }))
      .sort((a, b) => b.count - a.count);

    this.lastReveal = {
      clipId: clip.clipId,
      clipUrl: `/api/room/${this.code}/clip/${clip.clipId}`,
      codename: clip.codename,
      filter: clip.filter,
      prompt: this.prompt,
      speakerId: clip.playerId,
      speakerName: speaker ? speaker.name : "Unknown",
      speakerColor: speaker ? speaker.color : "#FF2E4C",
      totalVotes,
      fooledCount,
      topGuess: breakdown[0] || null,
      breakdown,
      roundPoints
    };

    this.phase = "reveal";
    this.broadcastState();
  }

  handleDisconnect(ws) {
    const playerId = this.sockets.get(ws);
    if (!playerId) return;
    this.sockets.delete(ws);

    if (this.playerSockets.get(playerId) === ws) {
      this.playerSockets.delete(playerId);
      const player = this.players.get(playerId);
      if (player) player.connected = false;
    }

    this.lastActivity = Date.now();
    this.ensureHost();

    if (this.getConnectedPlayers().length === 0) {
      this.clips.clear();
    } else {
      this.broadcastState();
    }
  }

  buildStateFor(viewerId) {
    const players = [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      score: p.score,
      connected: p.connected,
      isHost: p.id === this.hostId,
      submitted: this.submissions.has(p.id),
      voted: Boolean(this.votes[p.id])
    }));

    const currentClip = this.roundClips[this.clipIndex] || null;
    const connectedCount = this.getConnectedPlayers().length;
    const isSpeaker = Boolean(currentClip && currentClip.playerId === viewerId);

    return {
      type: "state",
      code: this.code,
      phase: this.phase,
      deck: this.deck,
      decks: Object.entries(DECKS).map(([id, d]) => ({
        id,
        label: d.label,
        emoji: d.emoji
      })),
      voiceMode: this.voiceMode,
      roundNumber: this.roundNumber,
      prompt: this.prompt,
      roundFilter: this.roundFilter,
      hostId: this.hostId,
      players,
      soloTest: connectedCount <= 1,
      liveCallVotes: this.liveCallInterest.size,
      clipProgress: currentClip
        ? { index: this.clipIndex + 1, total: this.roundClips.length }
        : null,
      activeClip: currentClip
        ? {
            clipId: currentClip.clipId,
            clipUrl: `/api/room/${this.code}/clip/${currentClip.clipId}`,
            codename: currentClip.codename,
            filter: currentClip.filter,
            isMine: isSpeaker,
            canVote: connectedCount <= 1 || !isSpeaker,
            myVote: this.votes[viewerId] || null
          }
        : null,
      reveal: this.phase === "reveal" ? this.lastReveal : null
    };
  }

  broadcastState() {
    for (const [ws, playerId] of this.sockets.entries()) {
      this.safeSend(ws, this.buildStateFor(playerId));
    }
  }

  safeSend(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {}
  }
}
