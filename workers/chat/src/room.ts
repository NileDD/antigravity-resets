import { DurableObject } from 'cloudflare:workers';
import {
  countryCodeToFlag,
  getAutoAvatar,
  getAutoNickname,
  getCountryInfo,
  getRoomMeta,
  isValidRoomId,
  normalizeCountryCode,
  sanitizeAvatar,
  sanitizeNickname,
  sanitizeUserId
} from './geo.ts';

export interface ChatEnv {
  CHAT_ROOM: DurableObjectNamespace;
  CHAT_DIRECTORY: DurableObjectNamespace;
  ADMIN_TOKEN?: string;
  SITE_URL?: string;
  CHAT_ORIGIN?: string;
}

export interface SocketAttachment {
  userId: string;
  nickname: string;
  avatar: string;
  countryCode: string;
  roomId: string;
  lang: 'zh' | 'en';
  joined: boolean;
  lastMsgAt: number;
  burstCount: number;
  burstWindowStart: number;
  lastCelebrateAt: number;
}

export type ChatMessageRow = {
  id: number;
  user_id: string;
  nickname: string;
  avatar: string;
  country_code: string;
  kind: string;
  body: string;
  created_at: string;
};

export interface PublicMessage {
  id: number;
  userId: string;
  nickname: string;
  avatar: string;
  countryCode: string;
  flag: string;
  kind: string;
  body: string;
  createdAt: string;
}

export interface PublicMember {
  userId: string;
  nickname: string;
  avatar: string;
  countryCode: string;
  flag: string;
  countryNameZh: string;
  countryNameEn: string;
}

const MAX_FRAME_BYTES = 48 * 1024;
const HISTORY_LIMIT = 80;
const RETAIN_LIMIT = 250;
const MIN_MSG_INTERVAL_MS = 1500;
const BURST_WINDOW_MS = 10_000;
const BURST_MAX_MSGS = 5;
const CELEBRATE_COOLDOWN_MS = 4000;

function formatPublicMessage(row: ChatMessageRow): PublicMessage {
  const code = normalizeCountryCode(row.country_code);
  return {
    id: row.id,
    userId: row.user_id,
    nickname: row.nickname,
    avatar: row.avatar,
    countryCode: code,
    flag: countryCodeToFlag(code),
    kind: row.kind || 'chat',
    body: row.body,
    createdAt: row.created_at
  };
}

function sanitizeChatBody(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // Strip control chars except newline (\n), normalize \r\n -> \n
  const normalized = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '')
    .trim();
  if (!normalized) return '';
  const limitedLines = normalized.split('\n').slice(0, 4).join('\n');
  return Array.from(limitedLines).slice(0, 500).join('');
}

function safeSend(ws: WebSocket, payload: unknown): boolean {
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export class ChatDirectory extends DurableObject<ChatEnv> {
  constructor(ctx: DurableObjectState, env: ChatEnv) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_counts (
          room_id TEXT PRIMARY KEY,
          online_count INTEGER NOT NULL DEFAULT 0,
          last_message_at TEXT,
          updated_at TEXT NOT NULL
        )
      `);
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/update') {
      let body: { roomId?: string; onlineCount?: number; lastMessageAt?: string } = {};
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return Response.json({ error: 'Invalid JSON' }, { status: 400 });
      }

      const roomId = typeof body.roomId === 'string' && isValidRoomId(body.roomId) ? body.roomId : '';
      if (!roomId) {
        return Response.json({ error: 'Invalid roomId' }, { status: 400 });
      }

      const onlineCount = Math.max(0, Math.floor(Number(body.onlineCount || 0)));
      const nowIso = new Date().toISOString();
      const incomingMsgAt =
        typeof body.lastMessageAt === 'string' && !Number.isNaN(Date.parse(body.lastMessageAt))
          ? body.lastMessageAt
          : null;

      if (incomingMsgAt) {
        this.ctx.storage.sql.exec(
          `INSERT INTO room_counts (room_id, online_count, last_message_at, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(room_id) DO UPDATE SET
             online_count = excluded.online_count,
             last_message_at = excluded.last_message_at,
             updated_at = excluded.updated_at`,
          roomId,
          onlineCount,
          incomingMsgAt,
          nowIso
        );
      } else {
        this.ctx.storage.sql.exec(
          `INSERT INTO room_counts (room_id, online_count, last_message_at, updated_at)
           VALUES (?, ?, NULL, ?)
           ON CONFLICT(room_id) DO UPDATE SET
             online_count = excluded.online_count,
             updated_at = excluded.updated_at`,
          roomId,
          onlineCount,
          nowIso
        );
      }

      // Prune idle empty non-global rooms older than 24h
      const cutoffIso = new Date(Date.now() - 86_400_000).toISOString();
      this.ctx.storage.sql.exec(
        `DELETE FROM room_counts
         WHERE room_id != 'global'
           AND online_count = 0
           AND COALESCE(last_message_at, updated_at) < ?`,
        cutoffIso
      );

      return Response.json({ ok: true });
    }

    if (request.method === 'GET' && url.pathname === '/list') {
      const rows = this.ctx.storage.sql
        .exec<{ room_id: string; online_count: number; last_message_at: string | null; updated_at: string }>(
          'SELECT room_id, online_count, last_message_at, updated_at FROM room_counts'
        )
        .toArray();

      const byId = new Map<string, { onlineCount: number; lastMessageAt: string | null; updatedAt: string }>();
      for (const r of rows) {
        if (!isValidRoomId(r.room_id)) continue;
        byId.set(r.room_id, {
          onlineCount: Math.max(0, Number(r.online_count || 0)),
          lastMessageAt: r.last_message_at || null,
          updatedAt: r.updated_at
        });
      }

      if (!byId.has('global')) {
        byId.set('global', {
          onlineCount: 0,
          lastMessageAt: null,
          updatedAt: new Date().toISOString()
        });
      }

      let totalOnline = 0;
      const rooms = Array.from(byId.entries()).map(([roomId, state]) => {
        const meta = getRoomMeta(roomId);
        totalOnline += state.onlineCount;
        return {
          ...meta,
          onlineCount: state.onlineCount,
          lastMessageAt: state.lastMessageAt
        };
      });

      rooms.sort((a, b) => {
        if (a.roomId === 'global') return -1;
        if (b.roomId === 'global') return 1;
        if (b.onlineCount !== a.onlineCount) return b.onlineCount - a.onlineCount;
        const tA = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
        const tB = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
        if (tB !== tA) return tB - tA;
        return a.roomId.localeCompare(b.roomId);
      });

      return Response.json(
        { totalOnline, rooms },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return Response.json({ error: 'Not Found' }, { status: 404 });
  }
}

export class ChatRoom extends DurableObject<ChatEnv> {
  private roomIdCache = 'global';

  constructor(ctx: DurableObjectState, env: ChatEnv) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL,
          nickname TEXT NOT NULL,
          avatar TEXT NOT NULL,
          country_code TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'chat',
          body TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_messages_id ON messages(id DESC);
      `);
      const storedRoomId = await this.ctx.storage.get<string>('roomId');
      if (storedRoomId && isValidRoomId(storedRoomId)) {
        this.roomIdCache = storedRoomId;
      }
    });
  }

  private getRoomIdFromSockets(exclude?: WebSocket): string {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) continue;
      const att = this.readAttachment(ws);
      if (att?.roomId && isValidRoomId(att.roomId)) {
        this.roomIdCache = att.roomId;
        return att.roomId;
      }
    }
    return this.roomIdCache;
  }

  private readAttachment(ws: WebSocket): SocketAttachment | null {
    try {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      return att && typeof att === 'object' ? att : null;
    } catch {
      return null;
    }
  }

  private buildPresence(exclude?: WebSocket): { onlineCount: number; members: PublicMember[] } {
    const sockets = this.ctx.getWebSockets();
    let onlineCount = 0;
    const members: PublicMember[] = [];
    const seen = new Set<string>();

    for (const ws of sockets) {
      if (ws === exclude) continue;
      const att = this.readAttachment(ws);
      if (!att) continue;
      onlineCount++;
      if (!seen.has(att.userId)) {
        seen.add(att.userId);
        const info = getCountryInfo(att.countryCode);
        members.push({
          userId: att.userId,
          nickname: att.nickname,
          avatar: att.avatar,
          countryCode: info.code,
          flag: info.flag,
          countryNameZh: info.nameZh,
          countryNameEn: info.nameEn
        });
      }
    }

    members.sort((a, b) => {
      if (a.countryCode !== b.countryCode) return a.countryCode.localeCompare(b.countryCode);
      return a.nickname.localeCompare(b.nickname);
    });

    return { onlineCount, members };
  }

  private broadcast(payload: unknown, exclude?: WebSocket): void {
    const encoded = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) continue;
      try {
        ws.send(encoded);
      } catch {
        // Closed socket will be cleaned up by runtime
      }
    }
  }

  private scheduleDirectoryUpdate(roomId: string, onlineCount: number, lastMessageAt?: string): void {
    if (!isValidRoomId(roomId)) return;
    const dirId = this.env.CHAT_DIRECTORY.idFromName('v1');
    const stub = this.env.CHAT_DIRECTORY.get(dirId);
    const task = stub
      .fetch('https://dir/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, onlineCount, lastMessageAt })
      })
      .catch(() => {});
    this.ctx.waitUntil(task);
  }

  private getHistory(): PublicMessage[] {
    const rows = this.ctx.storage.sql
      .exec<ChatMessageRow>(
        'SELECT id, user_id, nickname, avatar, country_code, kind, body, created_at FROM messages ORDER BY id DESC LIMIT ?',
        HISTORY_LIMIT
      )
      .toArray();
    rows.reverse();
    return rows.map(formatPublicMessage);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Admin: delete single message
    if (request.method === 'DELETE' && url.pathname.startsWith('/admin/messages/')) {
      const idStr = url.pathname.slice('/admin/messages/'.length);
      const id = parseInt(idStr, 10);
      if (!Number.isFinite(id) || id <= 0) {
        return Response.json({ error: 'Invalid message id' }, { status: 400 });
      }
      const existing = this.ctx.storage.sql
        .exec<{ id: number }>('SELECT id FROM messages WHERE id = ? LIMIT 1', id)
        .toArray();
      if (existing.length === 0) {
        return Response.json({ error: 'Message not found' }, { status: 404 });
      }
      this.ctx.storage.sql.exec('DELETE FROM messages WHERE id = ?', id);
      this.broadcast({ type: 'message_deleted', id });
      return Response.json({ ok: true, deletedId: id });
    }

    // Admin: clear room history
    if (request.method === 'POST' && url.pathname === '/admin/clear') {
      this.ctx.storage.sql.exec('DELETE FROM messages');
      this.broadcast({ type: 'cleared' });
      return Response.json({ ok: true });
    }

    // WebSocket upgrade
    if (url.pathname === '/ws') {
      const upgradeHeader = request.headers.get('Upgrade');
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
        return new Response('Expected Upgrade: websocket', { status: 426 });
      }

      const rawRoom = (url.searchParams.get('room') || 'global').trim().toLowerCase();
      const roomId = isValidRoomId(rawRoom) ? rawRoom : 'global';
      if (this.roomIdCache !== roomId) {
        this.roomIdCache = roomId;
        this.ctx.waitUntil(this.ctx.storage.put('roomId', roomId));
      }

      const countryCode = normalizeCountryCode(request.headers.get('X-Chat-Country'));
      const langParam = (url.searchParams.get('lang') || '').toLowerCase();
      const lang: 'zh' | 'en' = langParam === 'en' ? 'en' : 'zh';

      const userId = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
      const attachment: SocketAttachment = {
        userId,
        nickname: getAutoNickname(userId, lang),
        avatar: getAutoAvatar(userId),
        countryCode,
        roomId,
        lang,
        joined: false,
        lastMsgAt: 0,
        burstCount: 0,
        burstWindowStart: 0,
        lastCelebrateAt: 0
      };

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(attachment);

      const history = this.getHistory();
      const presence = this.buildPresence();

      safeSend(server, {
        type: 'welcome',
        room: getRoomMeta(roomId),
        country: getCountryInfo(countryCode),
        self: {
          userId: attachment.userId,
          nickname: attachment.nickname,
          avatar: attachment.avatar,
          countryCode: attachment.countryCode,
          flag: countryCodeToFlag(attachment.countryCode),
          countryNameZh: getCountryInfo(countryCode).nameZh,
          countryNameEn: getCountryInfo(countryCode).nameEn
        },
        history,
        onlineCount: presence.onlineCount,
        members: presence.members
      });

      this.broadcast({ type: 'presence', onlineCount: presence.onlineCount, members: presence.members }, server);
      this.scheduleDirectoryUpdate(roomId, presence.onlineCount);

      return new Response(null, { status: 101, webSocket: client });
    }

    return Response.json({ error: 'Not Found' }, { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    if (typeof rawMessage !== 'string') return;
    if (rawMessage.length > MAX_FRAME_BYTES) {
      safeSend(ws, {
        type: 'error',
        code: 'frame_too_large',
        messageZh: '消息或头像数据过大，请换一张小一点的图片',
        messageEn: 'Payload too large — please try a smaller message or avatar.'
      });
      return;
    }

    let data: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawMessage);
      if (!parsed || typeof parsed !== 'object') return;
      data = parsed as Record<string, unknown>;
    } catch {
      return;
    }

    const att = this.readAttachment(ws);
    if (!att) return;

    const msgType = String(data.type || '');

    if (msgType === 'ping') {
      safeSend(ws, { type: 'pong', ts: Date.now() });
      return;
    }

    if (msgType === 'join' || msgType === 'profile') {
      const nextLang: 'zh' | 'en' = data.lang === 'en' ? 'en' : data.lang === 'zh' ? 'zh' : att.lang;
      const nextUserId = sanitizeUserId(data.userId, att.userId);
      const nextNickname = sanitizeNickname(data.nickname, nextUserId, nextLang);
      const nextAvatar = sanitizeAvatar(data.avatar, nextUserId);

      // Keep server-detected countryCode & roomId immutable
      const updated: SocketAttachment = {
        ...att,
        userId: nextUserId,
        nickname: nextNickname,
        avatar: nextAvatar,
        lang: nextLang,
        joined: true
      };
      ws.serializeAttachment(updated);

      const info = getCountryInfo(updated.countryCode);
      safeSend(ws, {
        type: 'self',
        self: {
          userId: updated.userId,
          nickname: updated.nickname,
          avatar: updated.avatar,
          countryCode: info.code,
          flag: info.flag,
          countryNameZh: info.nameZh,
          countryNameEn: info.nameEn
        }
      });

      const presence = this.buildPresence();
      this.broadcast({ type: 'presence', onlineCount: presence.onlineCount, members: presence.members });
      this.scheduleDirectoryUpdate(updated.roomId, presence.onlineCount);
      return;
    }

    if (msgType === 'chat') {
      const now = Date.now();
      let burstWindowStart = att.burstWindowStart || 0;
      let burstCount = att.burstCount || 0;

      if (now - burstWindowStart > BURST_WINDOW_MS) {
        burstWindowStart = now;
        burstCount = 0;
      }

      if (now - (att.lastMsgAt || 0) < MIN_MSG_INTERVAL_MS || burstCount >= BURST_MAX_MSGS) {
        safeSend(ws, {
          type: 'error',
          code: 'rate_limited',
          messageZh: '发言太快啦，稍等 2 秒再试 ✨',
          messageEn: 'Slow down a bit — wait 2 seconds ✨'
        });
        return;
      }

      const body = sanitizeChatBody(data.body);
      if (!body) return;

      const updated: SocketAttachment = {
        ...att,
        lastMsgAt: now,
        burstWindowStart,
        burstCount: burstCount + 1
      };
      ws.serializeAttachment(updated);

      const createdAt = new Date(now).toISOString();
      const inserted = this.ctx.storage.sql
        .exec<{ id: number }>(
          `INSERT INTO messages (user_id, nickname, avatar, country_code, kind, body, created_at)
           VALUES (?, ?, ?, ?, 'chat', ?, ?) RETURNING id`,
          updated.userId,
          updated.nickname,
          updated.avatar,
          updated.countryCode,
          body,
          createdAt
        )
        .one();

      // Keep recent history bounded to RETAIN_LIMIT rows
      this.ctx.storage.sql.exec(
        `DELETE FROM messages
         WHERE id NOT IN (SELECT id FROM messages ORDER BY id DESC LIMIT ?)`,
        RETAIN_LIMIT
      );

      const publicMsg: PublicMessage = {
        id: inserted.id,
        userId: updated.userId,
        nickname: updated.nickname,
        avatar: updated.avatar,
        countryCode: updated.countryCode,
        flag: countryCodeToFlag(updated.countryCode),
        kind: 'chat',
        body,
        createdAt
      };

      this.broadcast({ type: 'message', message: publicMsg });
      const presence = this.buildPresence();
      this.scheduleDirectoryUpdate(updated.roomId, presence.onlineCount, createdAt);
      return;
    }

    if (msgType === 'celebrate') {
      const now = Date.now();
      if (now - (att.lastCelebrateAt || 0) < CELEBRATE_COOLDOWN_MS) {
        safeSend(ws, {
          type: 'error',
          code: 'celebrate_cooldown',
          messageZh: '烟花冷却中，过 4 秒再放一束吧 🎆',
          messageEn: 'Fireworks recharging — try again in 4s 🎆'
        });
        return;
      }
      const effect = data.effect === 'toast' ? 'toast' : 'firework';
      ws.serializeAttachment({ ...att, lastCelebrateAt: now });
      this.broadcast({
        type: 'celebrate',
        effect,
        nickname: att.nickname,
        countryCode: att.countryCode,
        flag: countryCodeToFlag(att.countryCode),
        ts: now
      });
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const att = this.readAttachment(ws);
    const roomId = att?.roomId || this.getRoomIdFromSockets(ws);
    try {
      ws.close(code >= 1000 && code <= 4999 ? code : 1000, reason || 'Closed');
    } catch {
      // Already closed
    }
    const presence = this.buildPresence(ws);
    this.broadcast({ type: 'presence', onlineCount: presence.onlineCount, members: presence.members }, ws);
    this.scheduleDirectoryUpdate(roomId, presence.onlineCount);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    const att = this.readAttachment(ws);
    const roomId = att?.roomId || this.getRoomIdFromSockets(ws);
    try {
      ws.close(1011, 'Socket error');
    } catch {
      // Already closed
    }
    const presence = this.buildPresence(ws);
    this.broadcast({ type: 'presence', onlineCount: presence.onlineCount, members: presence.members }, ws);
    this.scheduleDirectoryUpdate(roomId, presence.onlineCount);
  }
}
