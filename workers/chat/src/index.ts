import { getCountryInfo, isValidRoomId } from './geo.ts';
import { ChatDirectory, ChatRoom, type ChatEnv } from './room.ts';
import { renderChatHtml } from './ui.ts';

export { ChatDirectory, ChatRoom };

function checkAdminToken(request: Request, env: ChatEnv): boolean {
  if (!env.ADMIN_TOKEN) return false;
  const auth = request.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  return token === env.ADMIN_TOKEN;
}

function detectInitialLang(request: Request, url: URL): 'zh' | 'en' {
  const param = (url.searchParams.get('lang') || '').trim().toLowerCase();
  if (param === 'en') return 'en';
  if (param.startsWith('zh')) return 'zh';
  const accept = (request.headers.get('Accept-Language') || '').toLowerCase();
  if (accept.includes('zh')) return 'zh';
  return 'en';
}

export default {
  async fetch(request: Request, env: ChatEnv): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const rawCountry = (request as Request & { cf?: { country?: string } }).cf?.country;
    const country = getCountryInfo(rawCountry);

    if (pathname === '/api/health' && request.method === 'GET') {
      return Response.json(
        { ok: true, service: 'agy-newyear-chat', country, serverTime: new Date().toISOString() },
        { headers: { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } }
      );
    }

    if (pathname === '/api/me' && request.method === 'GET') {
      return Response.json(
        { country, serverTime: new Date().toISOString() },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (pathname === '/api/rooms' && request.method === 'GET') {
      const dirId = env.CHAT_DIRECTORY.idFromName('v1');
      const stub = env.CHAT_DIRECTORY.get(dirId);
      const res = await stub.fetch('https://dir/list', { method: 'GET' });
      const body = await res.text();
      return new Response(body, {
        status: res.status,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*'
        }
      });
    }

    if (pathname === '/api/ws' && request.method === 'GET') {
      const upgrade = request.headers.get('Upgrade') || '';
      if (upgrade.toLowerCase() !== 'websocket') {
        return Response.json({ error: 'Expected WebSocket upgrade' }, { status: 426 });
      }
      const requestedRoom = (url.searchParams.get('room') || '').trim().toLowerCase();
      const roomId = isValidRoomId(requestedRoom) ? requestedRoom : country.roomId;

      const roomStub = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
      const fwdUrl = new URL('https://room/ws');
      fwdUrl.searchParams.set('room', roomId);
      fwdUrl.searchParams.set('lang', detectInitialLang(request, url));

      const fwdHeaders = new Headers(request.headers);
      fwdHeaders.set('X-Chat-Country', country.code);

      return roomStub.fetch(
        new Request(fwdUrl.toString(), {
          method: 'GET',
          headers: fwdHeaders
        })
      );
    }

    // Admin moderation: DELETE /api/admin/rooms/:roomId/messages/:msgId
    const delMatch = /^\/api\/admin\/rooms\/([a-z0-9-]+)\/messages\/(\d+)$/.exec(pathname);
    if (delMatch && request.method === 'DELETE') {
      if (!checkAdminToken(request, env)) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
      }
      const [, roomId, msgId] = delMatch;
      if (!isValidRoomId(roomId)) {
        return Response.json({ error: 'Invalid roomId' }, { status: 400 });
      }
      const stub = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
      return stub.fetch(`https://room/admin/messages/${msgId}`, { method: 'DELETE' });
    }

    // Admin moderation: POST /api/admin/rooms/:roomId/clear
    const clearMatch = /^\/api\/admin\/rooms\/([a-z0-9-]+)\/clear$/.exec(pathname);
    if (clearMatch && request.method === 'POST') {
      if (!checkAdminToken(request, env)) {
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
      }
      const [, roomId] = clearMatch;
      if (!isValidRoomId(roomId)) {
        return Response.json({ error: 'Invalid roomId' }, { status: 400 });
      }
      const stub = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(roomId));
      return stub.fetch('https://room/admin/clear', { method: 'POST' });
    }

    if ((pathname === '/' || pathname === '/index.html') && (request.method === 'GET' || request.method === 'HEAD')) {
      const html = renderChatHtml(
        country,
        detectInitialLang(request, url),
        env.SITE_URL || 'https://reset-antigravity.com'
      );
      return new Response(request.method === 'HEAD' ? null : html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store'
        }
      });
    }

    return Response.json({ error: 'Not Found' }, { status: 404 });
  }
};
