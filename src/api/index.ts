import { jsonResponse, type Env } from './types.ts';
import { handleGetResets, recordPageVisit } from './resets.ts';
import { handleGetTap, handlePostTap } from './tap.ts';
import { handleSubscribe, handleVerify, handleUnsubscribe } from './subscribe.ts';
import { handleTelegramWebhook } from './telegram.ts';
import { handleGetBadgeSvg } from './badge.ts';
import { handleGetRssFeed } from './feed.ts';
import {
  handleAdminGetResets,
  handleAdminCreateReset,
  handleAdminPatchReset,
  handleAdminNotifyReset,
  handleAdminGetSubscribers,
  handleAdminResendSubscriber,
  handleAdminGetLogs,
  handleAdminOverview,
  handleAdminReport,
  handleAdminGetGrowth,
  handleAdminCreateGrowth,
  handleAdminPatchGrowth,
  handleAdminDeleteGrowth,
  handleAdminGetWatchBanner,
  handleAdminPutWatchBanner,
  handleAdminOpsNotify,
  handleAdminGetVisitorBlocks,
  handleAdminPutVisitorBlocks,
  handleAdminPatchVisitorBlocks,
  handleAdminDeleteVisitorBlocks,
  handleAdminGetNewYearEmailStatus,
  handleAdminPostNewYearEmail,
  handleAdminPurgeCache,
  handleAdminGetXOAuthToken,
  handleAdminPutXOAuthToken,
  handleAdminGetCloudDispatch,
  handleAdminPostMacHeartbeat,
  handleAdminPostCloudDispatchAction
} from './admin.ts';
import { attachClearVisitorBlockCookie, checkVisitorBlock } from './visitor-blocks.ts';

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // HEAD support for uptime monitors / link checkers: run as GET, return headers only
    if (request.method === 'HEAD') {
      const headPath = new URL(request.url).pathname;
      if (headPath.startsWith('/api/') || headPath.endsWith('/feed.xml')) {
        const headers = new Headers(request.headers);
        headers.delete('x-agy-pageview');
        const getRes = await this.fetch(new Request(request.url, { method: 'GET', headers }), env, ctx);
        return new Response(null, { status: getRes.status, headers: getRes.headers });
      }
    }

    const url = new URL(request.url);
    const { pathname, hostname } = url;

    // 0. Canonical host (apex), protocol (HTTPS), /zh-Hant case, and trailing-slash normalization
    // Consolidated into a single 301 hop (requires [assets].run_worker_first = true in wrangler.toml).
    const isProdHost =
      hostname === 'reset-antigravity.com' ||
      hostname === 'www.reset-antigravity.com' ||
      hostname.endsWith('.workers.dev');

    let needsCanonicalRedirect = false;
    if (hostname === 'www.reset-antigravity.com' || hostname.endsWith('.workers.dev')) {
      url.hostname = 'reset-antigravity.com';
      url.protocol = 'https:';
      needsCanonicalRedirect = true;
    } else if (isProdHost && url.protocol === 'http:') {
      url.protocol = 'https:';
      needsCanonicalRedirect = true;
    }

    if (pathname === '/zh-Hant' || pathname.startsWith('/zh-Hant/')) {
      const rest = pathname.slice('/zh-Hant'.length);
      const suffix = rest === '' ? '/' : (rest.endsWith('/') || /\.[a-z0-9]+$/i.test(rest) ? rest : `${rest}/`);
      url.pathname = `/zh-hant${suffix}`;
      needsCanonicalRedirect = true;
    } else if (
      (request.method === 'GET' || request.method === 'HEAD') &&
      pathname !== '/' &&
      !pathname.endsWith('/') &&
      /^(\/(zh|zh-hant|ja|ko))?(\/(guide|faq|banked-reset|privacy|terms|resets\/[0-9]{4}-[0-9]{2}-[0-9]{2}(?:-\d+)?))?$|^\/admin$/.test(pathname)
    ) {
      url.pathname = `${pathname}/`;
      needsCanonicalRedirect = true;
    }

    if (needsCanonicalRedirect) {
      return Response.redirect(url.toString(), 301);
    }

    // Handle global CORS preflight with strict whitelist
    if (request.method === 'OPTIONS') {
      const origin = request.headers.get('Origin') || '';
      const isAllowed = 
        origin === 'https://reset-antigravity.com' ||
        origin === 'https://www.reset-antigravity.com' ||
        /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

      const preflightHeaders: Record<string, string> = {
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Telegram-Bot-Api-Secret-Token, X-Agy-Admin, X-Agy-Pageview, X-Agy-Path, X-Agy-Ref, X-Agy-Sid',
        'Access-Control-Max-Age': '86400',
        'Vary': 'Origin'
      };

      if (isAllowed) {
        preflightHeaders['Access-Control-Allow-Origin'] = origin;
      }

      return new Response(null, {
        status: isAllowed ? 204 : 403,
        headers: preflightHeaders
      });
    }

    // 0.25 Enforce visitor ip_hash + sticky browser cookie block rules
    // (exempts /admin, /api/admin/*, /_astro/*, public feeds/badges, and admin tokens)
    const blockCheck = await checkVisitorBlock(request, env);
    if (blockCheck.response) {
      return blockCheck.response;
    }

    const finalizeResponse = (res: Response): Response =>
      blockCheck.clearStaleCookie ? attachClearVisitorBlockCookie(request, res) : res;

    // 0.5 Public RSS Feed routes
    if ((pathname === '/feed.xml' || pathname === '/zh/feed.xml') && request.method === 'GET') {
      try {
        return finalizeResponse(await handleGetRssFeed(request, env, pathname.startsWith('/zh/') ? 'zh' : undefined));
      } catch (err: any) {
        return finalizeResponse(new Response(`RSS Feed Error: ${err.message || String(err)}`, { status: 500 }));
      }
    }

    // 1. API Route Dispatcher
    if (pathname.startsWith('/api/')) {
      const apiRes = await (async (): Promise<Response> => {
        try {
          // Dynamic SVG Badge
          if (pathname === '/api/badge.svg' && request.method === 'GET') {
            return await handleGetBadgeSvg(request, env);
          }

          // Resets public endpoint
          if (pathname === '/api/resets' && request.method === 'GET') {
            ctx.waitUntil(recordPageVisit(request, env));
            return await handleGetResets(request, env);
          }

          // Subpage pageview beacon (/guide, /faq, /privacy, /terms, localized pages)
          if (pathname === '/api/pageview' && request.method === 'POST') {
            ctx.waitUntil(recordPageVisit(request, env));
            return new Response(null, {
              status: 204,
              headers: { 'Cache-Control': 'no-store' }
            });
          }

          // Tap endpoints
          if (pathname === '/api/tap') {
            if (request.method === 'GET') {
              return await handleGetTap(request, env);
            }
            if (request.method === 'POST') {
              return await handlePostTap(request, env);
            }
          }

          // Subscription endpoints
          if (pathname === '/api/subscribe' && request.method === 'POST') {
            return await handleSubscribe(request, env);
          }
          if (pathname === '/api/verify' && request.method === 'GET') {
            return await handleVerify(request, env);
          }
          if (pathname === '/api/unsubscribe' && request.method === 'GET') {
            return await handleUnsubscribe(request, env);
          }

          // Telegram webhook
          if (pathname === '/api/telegram/webhook' && request.method === 'POST') {
            return await handleTelegramWebhook(request, env);
          }

          // Admin endpoints
          if (pathname === '/api/admin/resets') {
            if (request.method === 'GET') {
              return await handleAdminGetResets(request, env);
            }
            if (request.method === 'POST') {
              return await handleAdminCreateReset(request, env);
            }
          }

          if (pathname.startsWith('/api/admin/resets/') && pathname.endsWith('/notify') && request.method === 'POST') {
            const idStr = pathname.slice('/api/admin/resets/'.length, -'/notify'.length);
            return await handleAdminNotifyReset(request, env, idStr);
          }

          if (pathname.startsWith('/api/admin/resets/') && request.method === 'PATCH') {
            const idStr = pathname.replace('/api/admin/resets/', '');
            return await handleAdminPatchReset(request, env, idStr);
          }

          if (pathname === '/api/admin/subscribers' && request.method === 'GET') {
            return await handleAdminGetSubscribers(request, env);
          }

          if (pathname === '/api/admin/subscribers/resend' && request.method === 'POST') {
            return await handleAdminResendSubscriber(request, env);
          }

          if (pathname === '/api/admin/logs' && request.method === 'GET') {
            return await handleAdminGetLogs(request, env);
          }

          if (pathname === '/api/admin/overview' && request.method === 'GET') {
            return await handleAdminOverview(request, env);
          }

          if (pathname === '/api/admin/report' && request.method === 'GET') {
            return await handleAdminReport(request, env);
          }

          if (pathname === '/api/admin/growth') {
            if (request.method === 'GET') {
              return await handleAdminGetGrowth(request, env);
            }
            if (request.method === 'POST') {
              return await handleAdminCreateGrowth(request, env);
            }
          }

          if (pathname.startsWith('/api/admin/growth/')) {
            const idStr = pathname.replace('/api/admin/growth/', '');
            if (request.method === 'PATCH') {
              return await handleAdminPatchGrowth(request, env, idStr);
            }
            if (request.method === 'DELETE') {
              return await handleAdminDeleteGrowth(request, env, idStr);
            }
          }

          if (pathname === '/api/admin/watch-banner') {
            if (request.method === 'GET') {
              return await handleAdminGetWatchBanner(request, env);
            }
            if (request.method === 'PUT') {
              return await handleAdminPutWatchBanner(request, env);
            }
          }

          if (pathname === '/api/admin/ops-notify' && request.method === 'POST') {
            return await handleAdminOpsNotify(request, env);
          }

          if (pathname === '/api/admin/purge-cache' && request.method === 'POST') {
            return await handleAdminPurgeCache(request, env);
          }

          if (pathname === '/api/admin/x-oauth-token') {
            if (request.method === 'GET') {
              return await handleAdminGetXOAuthToken(request, env);
            }
            if (request.method === 'PUT') {
              return await handleAdminPutXOAuthToken(request, env);
            }
          }

          if (pathname === '/api/admin/cloud-dispatch' && request.method === 'GET') {
            return await handleAdminGetCloudDispatch(request, env);
          }

          if (pathname === '/api/admin/mac-heartbeat' && request.method === 'POST') {
            return await handleAdminPostMacHeartbeat(request, env);
          }

          if (pathname === '/api/admin/cloud-dispatch/action' && request.method === 'POST') {
            return await handleAdminPostCloudDispatchAction(request, env);
          }

          if (pathname === '/api/admin/newyear-email') {
            if (request.method === 'GET') {
              return await handleAdminGetNewYearEmailStatus(request, env);
            }
            if (request.method === 'POST') {
              return await handleAdminPostNewYearEmail(request, env);
            }
          }

          if (pathname === '/api/admin/visitor-blocks') {
            if (request.method === 'GET') {
              return await handleAdminGetVisitorBlocks(request, env);
            }
            if (request.method === 'PUT') {
              return await handleAdminPutVisitorBlocks(request, env);
            }
            if (request.method === 'PATCH') {
              return await handleAdminPatchVisitorBlocks(request, env);
            }
            if (request.method === 'DELETE') {
              return await handleAdminDeleteVisitorBlocks(request, env);
            }
          }

          return jsonResponse({ error: 'Endpoint Not Found' }, 404);
        } catch (err: any) {
          return jsonResponse({ error: 'Internal Server Error', message: err.message || String(err) }, 500);
        }
      })();
      return finalizeResponse(apiRes);
    }

    // 2. Non-/api/* requests fallback to Cloudflare Pages/Worker static assets
    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      if (assetRes.status === 200) {
        let cacheControl = '';
        if (pathname.startsWith('/_astro/')) {
          cacheControl = 'public, max-age=31536000, immutable';
        } else if (/\.(?:jpg|jpeg|png|webp|gif|svg|ico|woff2?)$/i.test(pathname)) {
          cacheControl = 'public, max-age=604800, stale-while-revalidate=86400';
        }
        if (cacheControl) {
          const headers = new Headers(assetRes.headers);
          headers.set('Cache-Control', cacheControl);
          return finalizeResponse(new Response(assetRes.body, {
            status: assetRes.status,
            statusText: assetRes.statusText,
            headers
          }));
        }
      }
      return finalizeResponse(assetRes);
    }

    return finalizeResponse(new Response('Antigravity Resets Telemetry API is running.', {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    }));
  }
};
