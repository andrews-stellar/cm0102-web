/* The browser's network (host_net.h), for online play in the browser (docs/specs/2026-12-14-browser-online-play-spec.md,
 * slice 2; docs/research/2026-12-14-browser-online-play.md, section 1).
 *
 * A page opens no TCP or UDP socket, and the browser build has no threads. So this is a network inside the tab:
 *
 * - TCP between sockets of this program, in memory. The loopback test 0x8af290 binds 127.0.0.1:6667, listens and
 *   connects to it (research note 2026-10-27, section 5): it passes, so network play is on. A host's game listens on the
 *   one adapter address below; no system can reach it, and its human managers come from the relay (incoming hook).
 * - Relay links: a socket whose bytes go to the page (web/online.js, Module.cmOnline) and come from it. A human
 *   manager's connect to a lobby row gets one (relay_web.c, relay_join), and so does each channel of a host. The page
 *   holds the WebSocket, the batches, and a host's resume after its connection broke (a phone that switched apps).
 * - UDP never leaves the tab: a datagram the game sends is dropped (net_core.c's sent hook has seen it), and a read
 *   gets nothing of the system's; the game list's rows come from the lobby (net_lobby.c, the extra hook).
 *
 * Off unless the page turns online play on (Module.cmOnline.enabled(): a lobby named by the server, and a player it is
 * for): then bind, listen and connect fail with WSAENETDOWN, so the game's network check (the loopback test 0x8af290)
 * fails and Network Play shows the original's "Unable To Open Network" (start_network_session 0x7ff500, 0x7ff59b..0x7ff5c9),
 * as the browser did before it had this network (review C144).
 *
 * The engine only pulls from the page (EM_JS calls that copy bytes): the page never calls into the engine, which may be
 * asleep in emscripten_sleep (JSPI or Asyncify). A wait (hn_wait, hn_sleep) sleeps in steps of a few ms, so the page's
 * WebSocket messages and timers run between them.
 *
 * Errors are WinSock codes, as everywhere under net_core.c. */
#include "../host_net.h"

#include <emscripten.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define VS_MAX 128
#define BACKLOG 16
#define ADAPTER 0x0142420au          /* 10.66.66.1, network order: the tab's one adapter */
#define ADAPTER_MASK 0x00ffffffu     /* 255.255.255.0, network order */
#define LOOPBACK 0x0100007fu         /* 127.0.0.1, network order */

/* ---- the page (web/online.js, Module.cmOnline) ---- */

EM_JS(int, js_link_recv, (int link, void *buf, int n, int peek), {
    const o = Module['cmOnline'];
    const b = o ? o.linkRecv(link, n, !!peek) : false;
    if (b === null) return -1;                          /* nothing yet */
    if (!b) return 0;                                   /* the link ended */
    HEAPU8.set(b, buf);
    return b.length;
});
EM_JS(int, js_link_avail, (int link), {
    const o = Module['cmOnline'];
    return o ? o.linkAvail(link) : -1;
});
EM_JS(int, js_link_send, (int link, const void *buf, int n), {
    const o = Module['cmOnline'];
    return o ? o.linkSend(link, HEAPU8.slice(buf, buf + n)) : -1;
});
EM_JS(void, js_link_close, (int link), {
    const o = Module['cmOnline'];
    if (o) o.linkClose(link);
});
EM_JS(int, js_net_on, (void), {
    const o = Module['cmOnline'];
    return o && o.enabled() ? 1 : 0;
});
/* Hosting (a listen socket of the game on the tab's adapter): only for a player the page lets host (Module.cmOnline
 * canHost: a member, or a Club Legend while it is early). Joining stays free. */
EM_JS(int, js_host_on, (void), {
    const o = Module['cmOnline'];
    return o && o.canHost() ? 1 : 0;
});
EM_JS(void, js_host_refused, (void), {
    const o = Module['cmOnline'];
    if (o) o.hostRefused();
});
EM_JS(void, js_version, (char *out, int room), {
    const o = Module['cmOnline'];
    stringToUTF8(o ? String(o.version() || '') : '', out, room);
});
EM_JS(int, js_link_plain, (int link), {
    const o = Module['cmOnline'];
    return o ? o.linkPlain(link) : 0;
});

/* A host's save when it leaves the page (net_session.c, net_session_screen_idle): the page's ask, taken once, and the
 * answer (1: saved, 0: the game could not save there). */
EM_JS(int, js_save_asked, (void), {
    const o = Module['cmOnline'];
    return o && o.takeSaveAsk ? (o.takeSaveAsk() ? 1 : 0) : 0;
});
EM_JS(void, js_host_saved, (int saved), {
    const o = Module['cmOnline'];
    if (o && o.hostSaved) o.hostSaved(!!saved);
});
int net_web_save_asked(void) { return js_save_asked(); }
void net_web_saved(int saved) { js_host_saved(saved); }

/* The online save (online.js askOnlineSave, features.js online-reload-pause): asked now and then while the game hosts;
 * the engine says the names of the online save and of the career's own save (UTF-8, without ".sav"). */
EM_JS(int, js_online_save_asked, (void), {
    const o = Module['cmOnline'];
    return o && o.takeOnlineSaveAsk ? (o.takeOnlineSaveAsk() ? 1 : 0) : 0;
});
EM_JS(void, js_online_saved, (int saved, const char *online, const char *career), {
    const o = Module['cmOnline'];
    if (o && o.onlineSaved) o.onlineSaved(!!saved, saved ? { online: UTF8ToString(online), career: UTF8ToString(career) } : null);
});
int net_web_online_save_asked(void) { return js_online_save_asked(); }
void net_web_online_saved(int saved, const char *online, const char *career) { js_online_saved(saved, online, career); }

/* ---- sockets ---- */

typedef struct {
    int used, stream;
    uint32_t addr;                 /* bound address (network order) */
    uint16_t port;                 /* bound port */
    int listening;
    int backlog[BACKLOG], nback;   /* listen: the accepted sides that wait for hn_accept */
    int peer;                      /* in-memory TCP: the other socket's index, or -1 */
    uint32_t peer_addr;
    uint16_t peer_port;
    int connected, eof;            /* eof: the peer closed or ended its send side */
    int link;                      /* > 0: a relay link of the page */
    uint8_t *rx;                   /* in-memory TCP: the bytes from the peer */
    size_t rxlen, rxcap;
} Vs;

static Vs vs[VS_MAX];
static int last_error;
static uint16_t next_port = 49152;

static int fail(int code)
{
    last_error = code;
    return -1;
}

static Vs *get(hn_sock s)
{
    if (s < 1 || s > VS_MAX || !vs[s - 1].used) return NULL;
    return &vs[s - 1];
}

static hn_sock new_vs(int stream)
{
    for (int i = 0; i < VS_MAX; i++)
        if (!vs[i].used) {
            memset(&vs[i], 0, sizeof vs[i]);
            vs[i].used = 1, vs[i].stream = stream, vs[i].peer = -1;
            return i + 1;
        }
    return fail(10024), HN_INVALID;                    /* WSAEMFILE */
}

int hn_start(void) { return 0; }
int hn_error(void) { return last_error; }
uint64_t hn_ms(void) { return (uint64_t)emscripten_get_now(); }

hn_sock hn_socket(int stream) { return new_vs(stream); }

/* A relay link of the page as a connected socket (relay_web.c). */
hn_sock hn_web_link(int link, uint32_t peer_addr, uint16_t peer_port)
{
    hn_sock s = new_vs(1);
    if (s == HN_INVALID) return s;
    Vs *v = get(s);
    v->link = link, v->connected = 1, v->peer_addr = peer_addr, v->peer_port = peer_port;
    return s;
}

int hn_close(hn_sock s)
{
    Vs *v = get(s);
    if (!v) return fail(HN_NOTSOCK);
    if (v->peer >= 0 && vs[v->peer].used) {
        vs[v->peer].eof = 1;
        vs[v->peer].peer = -1;
    }
    for (int i = 0; i < v->nback; i++) hn_close(v->backlog[i] + 1);
    if (v->link > 0) js_link_close(v->link);
    free(v->rx);
    memset(v, 0, sizeof *v);
    return 0;
}

int hn_set_flag(hn_sock s, int flag, int on) { (void)flag, (void)on; return get(s) ? 0 : fail(HN_NOTSOCK); }
int hn_set_linger(hn_sock s, int on, int seconds) { (void)on, (void)seconds; return get(s) ? 0 : fail(HN_NOTSOCK); }
int hn_set_keepalive(hn_sock s, int i, int v, int c) { (void)i, (void)v, (void)c; return get(s) ? 0 : fail(HN_NOTSOCK); }

static int port_taken(uint32_t addr, uint16_t port, int stream)
{
    for (int i = 0; i < VS_MAX; i++)
        if (vs[i].used && vs[i].stream == stream && vs[i].port == port && (vs[i].listening || !stream) &&
            (vs[i].addr == addr || !vs[i].addr || !addr))
            return 1;
    return 0;
}

int hn_bind(hn_sock s, uint32_t addr, uint16_t port)
{
    Vs *v = get(s);
    if (!v) return fail(HN_NOTSOCK);
    if (!js_net_on()) return fail(HN_NETDOWN);         /* online play is off for this page (C144) */
    if (addr && addr != LOOPBACK && addr != ADAPTER) return fail(10049);
    /* Start Network Game by a player who may not host: WSAEACCES (10013), its own code, so the game's box says hosting is
     * for members (net_lobby.c); 10050 above stays "online play is off" (review C151). */
    if (v->stream && addr == ADAPTER && !js_host_on()) {
        js_host_refused();
        fprintf(stderr, "recomp: net: this player may not host (10013)\n");
        return fail(10013);
    }    /* WSAEADDRNOTAVAIL */
    if (v->stream && port && port_taken(addr, port, 1)) return fail(10048); /* WSAEADDRINUSE */
    v->addr = addr;
    v->port = port ? port : next_port++;
    return 0;
}

int hn_listen(hn_sock s, int backlog)
{
    (void)backlog;
    Vs *v = get(s);
    if (!v) return fail(HN_NOTSOCK);
    if (!js_net_on()) return fail(HN_NETDOWN);
    if (!v->stream || !v->port) return fail(HN_INVAL);
    v->listening = 1;
    return 0;
}

hn_sock hn_accept(hn_sock s, uint32_t *addr, uint16_t *port)
{
    Vs *v = get(s);
    if (!v) return fail(HN_NOTSOCK), HN_INVALID;
    if (!v->listening) return fail(HN_INVAL), HN_INVALID;
    if (!v->nback) return fail(HN_WOULDBLOCK), HN_INVALID;
    int c = v->backlog[0];
    memmove(v->backlog, v->backlog + 1, (size_t)--v->nback * sizeof v->backlog[0]);
    if (addr) *addr = vs[c].peer_addr;
    if (port) *port = vs[c].peer_port;
    return c + 1;
}

/* A connect reaches a listen socket of this tab (the loopback test), or nothing: a lobby row goes through the relay
 * before this (net_lobby.c route), and a typed LAN address has no host here. */
int hn_connect(hn_sock s, uint32_t addr, uint16_t port, int timeout_ms)
{
    (void)timeout_ms;
    Vs *v = get(s);
    if (!v) return fail(HN_NOTSOCK);
    if (!js_net_on()) return fail(HN_NETDOWN);
    if (!v->stream || v->connected) return fail(10056);                     /* WSAEISCONN */
    int l = -1;
    for (int i = 0; i < VS_MAX && l < 0; i++)
        if (vs[i].used && vs[i].listening && vs[i].port == port &&
            (vs[i].addr == addr || (!vs[i].addr && (addr == LOOPBACK || addr == ADAPTER))))
            l = i;
    if (l < 0 || vs[l].nback == BACKLOG) return fail(10061);                /* WSAECONNREFUSED */
    hn_sock cs = new_vs(1);
    if (cs == HN_INVALID) return -1;
    Vs *c = get(cs);
    v = get(s);
    if (!v->port) v->addr = addr == LOOPBACK ? LOOPBACK : ADAPTER, v->port = next_port++;
    c->addr = vs[l].addr ? vs[l].addr : addr, c->port = port;
    c->peer = (int)(s - 1), v->peer = (int)(cs - 1);
    c->peer_addr = v->addr, c->peer_port = v->port;
    v->peer_addr = addr, v->peer_port = port;
    c->connected = v->connected = 1;
    vs[l].backlog[vs[l].nback++] = (int)(cs - 1);
    return 0;
}

static int put_rx(Vs *v, const void *buf, size_t n)
{
    if (v->rxlen + n > v->rxcap) {
        size_t cap = v->rxcap ? v->rxcap : 4096;
        while (cap < v->rxlen + n) cap *= 2;
        uint8_t *p = realloc(v->rx, cap);
        if (!p) return -1;
        v->rx = p, v->rxcap = cap;
    }
    memcpy(v->rx + v->rxlen, buf, n);
    v->rxlen += n;
    return 0;
}

long hn_send(hn_sock s, const void *buf, size_t n)
{
    Vs *v = get(s);
    if (!v) return fail(HN_NOTSOCK);
    if (!v->connected) return fail(HN_NOTCONN);
    if (v->link > 0) {
        int r = js_link_send(v->link, buf, (int)n);
        return r < 0 ? fail(HN_CONNRESET) : r;
    }
    if (v->peer < 0 || !vs[v->peer].used) return fail(HN_CONNRESET);
    if (put_rx(&vs[v->peer], buf, n) < 0) return fail(10055);                /* WSAENOBUFS */
    return (long)n;
}

static long take(hn_sock s, void *buf, size_t n, int peek)
{
    Vs *v = get(s);
    if (!v) return fail(HN_NOTSOCK);
    if (!v->connected) return fail(HN_NOTCONN);
    if (v->link > 0) {
        int r = js_link_recv(v->link, buf, (int)n, peek);
        return r < 0 ? fail(HN_WOULDBLOCK) : r;                            /* 0: the link ended */
    }
    if (!v->rxlen) return v->eof ? 0 : fail(HN_WOULDBLOCK);
    size_t k = n < v->rxlen ? n : v->rxlen;
    memcpy(buf, v->rx, k);
    if (!peek) {
        memmove(v->rx, v->rx + k, v->rxlen - k);
        v->rxlen -= k;
    }
    return (long)k;
}

long hn_recv(hn_sock s, void *buf, size_t n) { return take(s, buf, n, 0); }
long hn_peek(hn_sock s, void *buf, size_t n) { return take(s, buf, n, 1); }

int hn_shutdown_send(hn_sock s)
{
    Vs *v = get(s);
    if (!v) return fail(HN_NOTSOCK);
    if (v->link > 0) return 0;                         /* the page sends what it holds, then the close ends it */
    if (v->peer >= 0 && vs[v->peer].used) vs[v->peer].eof = 1;
    return 0;
}

long hn_sendto(hn_sock s, const void *buf, size_t n, uint32_t addr, uint16_t port)
{
    (void)buf, (void)addr, (void)port;
    return get(s) ? (long)n : fail(HN_NOTSOCK);       /* the tab has no LAN: the datagram goes nowhere */
}

long hn_recvfrom(hn_sock s, void *buf, size_t n, uint32_t *addr, uint16_t *port)
{
    (void)buf, (void)n, (void)addr, (void)port;
    return get(s) ? fail(HN_WOULDBLOCK) : fail(HN_NOTSOCK);
}

static int ready(Vs *v, int read)
{
    if (!read) return 1;
    if (v->listening) return v->nback > 0;
    if (v->link > 0) return js_link_avail(v->link) != 0;                    /* bytes, or the end (-1) */
    return v->rxlen > 0 || v->eof;
}

int hn_wait(hn_sock s, int read, int ms)
{
    uint64_t until = hn_ms() + (uint64_t)(ms > 0 ? ms : 0);
    for (;;) {
        Vs *v = get(s);
        if (!v) return fail(HN_NOTSOCK);
        if (ready(v, read)) return 1;
        uint64_t now = hn_ms();
        if (now >= until) return 0;
        emscripten_sleep(until - now < 5 ? (unsigned)(until - now) : 5);    /* the page's messages arrive meanwhile */
    }
}

int hn_readable_bytes(hn_sock s, uint32_t *n)
{
    Vs *v = get(s);
    if (!v) return fail(HN_NOTSOCK);
    if (v->link > 0) {
        int a = js_link_avail(v->link);
        *n = a > 0 ? (uint32_t)a : 0;
    } else *n = (uint32_t)v->rxlen;
    return 0;
}

int hn_plain(hn_sock s)
{
    Vs *v = get(s);
    return v && v->link > 0 ? js_link_plain(v->link) : 0;
}

/* The version of the join check and the lobby (net_lobby.c): the version of online play (server.mjs playVersionOf: the
 * game's release and the engines, not the page files), which the page gives, in the
 * lobby's alphabet (0-9 A-Z a-z . + -, at most 24). NULL when the page gives none. */
const char *hn_web_version(void)
{
    static char v[25];
    js_version(v, sizeof v);
    for (char *p = v; *p; p++)
        if (!((*p >= '0' && *p <= '9') || (*p >= 'A' && *p <= 'Z') || (*p >= 'a' && *p <= 'z') || *p == '.' || *p == '+' || *p == '-')) *p = '-';
    return v[0] ? v : NULL;
}

int hn_hostname(char *out, size_t room)
{
    snprintf(out, room, "Browser");
    return 0;
}

int hn_adapters(uint32_t *addr, uint32_t *mask, int max)
{
    if (max < 1) return 0;
    addr[0] = ADAPTER, mask[0] = ADAPTER_MASK;
    return 1;
}

int hn_thread(void (*fn)(void *), void *arg) { (void)fn, (void)arg; return fail(10055); }   /* no threads here */
void hn_lock(void) {}
void hn_unlock(void) {}
void hn_sleep(int ms) { emscripten_sleep(ms > 0 ? (unsigned)ms : 0); }
int hn_resolve(const char *name, uint32_t *addr) { (void)name, (void)addr; return fail(11001); }  /* WSAHOST_NOT_FOUND */
int hn_route_address(uint32_t *addr) { *addr = ADAPTER; return 0; }

int hn_pair(hn_sock *a, hn_sock *b)
{
    hn_sock x = new_vs(1), y = x == HN_INVALID ? HN_INVALID : new_vs(1);
    if (y == HN_INVALID) {
        if (x != HN_INVALID) hn_close(x);
        return -1;
    }
    Vs *p = get(x), *q = get(y);
    p->peer = (int)(y - 1), q->peer = (int)(x - 1);
    p->connected = q->connected = 1;
    p->addr = q->addr = p->peer_addr = q->peer_addr = LOOPBACK;
    *a = x, *b = y;
    return 0;
}

int hn_trust_roots(void (*add)(void *ctx, const unsigned char *data, size_t n, int pem), void *ctx)
{
    (void)add, (void)ctx;
    return 0;                                          /* the browser makes the secure connections */
}
int hn_verify_server(const unsigned char *const *der, const size_t *len, int n, const char *host)
{
    (void)der, (void)len, (void)n, (void)host;
    return -1;
}
