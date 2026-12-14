/* The relay in the browser (relay.h; docs/specs/2026-12-14-browser-online-play-spec.md, slice 2). The page holds the
 * WebSockets (web/online.js, Module.cmOnline): the batches of RELAY_BATCH_MS, a host's resume after its connection
 * broke (a phone that switched apps: research note 2026-12-14, section 10), and the join call with its ticket. The game
 * sees each human manager's connection as a relay link of the browser's network (host/net_web.c hn_web_link): an
 * ordinary connected socket, so the join check, the framing and the control packets of net_core.c run on it as on the
 * PC. relay.c is the PC's version, with threads and its own secure connection. */
#ifdef __EMSCRIPTEN__
#include "relay.h"
#include "lobby_rows.h"

#include <emscripten.h>
#include <stdio.h>
#include <string.h>

hn_sock hn_web_link(int link, uint32_t peer_addr, uint16_t peer_port);   /* host/net_web.c */

EM_JS(void, js_relay_host, (const char *code, const char *token), {
    const o = Module['cmOnline'];
    if (o) o.relayHost(UTF8ToString(code), UTF8ToString(token));
});
EM_JS(void, js_relay_host_stop, (int finish), {
    const o = Module['cmOnline'];
    if (o) o.relayHostStop(!!finish);
});
/* The next human manager's link: its id (> 0) and channel, or 0. */
EM_JS(int, js_relay_take, (int *channel), {
    const o = Module['cmOnline'];
    const t = o ? o.relayTake() : null;
    if (!t) return 0;
    HEAP32[channel >> 2] = t.ch | 0;
    return t.link | 0;
});
EM_JS(int, js_join_start, (const char *code, const char *version, const char *name, const char *password), {
    const o = Module['cmOnline'];
    return o ? o.joinStart(UTF8ToString(code), UTF8ToString(version), UTF8ToString(name), UTF8ToString(password)) : 0;
});
/* A join's state: -1 while it waits, else a RelayJoin; *link the link on RJ_OK, host_version on RJ_VERSION. */
EM_JS(int, js_join_state, (int id, int *link, char *host_version, int room), {
    const o = Module['cmOnline'];
    const s = o ? o.joinState(id) : { state: 10 };
    if (s.state < 0) return -1;
    HEAP32[link >> 2] = s.link | 0;
    stringToUTF8(s.hostVersion || '', host_version, room);
    return s.state;
});
EM_JS(void, js_join_cancel, (int id), {
    const o = Module['cmOnline'];
    if (o) o.joinCancel(id);
});

static uint32_t net_order(uint32_t a) { return (a >> 24) | ((a >> 8) & 0xff00u) | ((a << 8) & 0xff0000u) | (a << 24); }

void relay_host_set(const char *lobby, const char *code, const char *token)
{
    (void)lobby;                                    /* the page has the address */
    js_relay_host(code, token);
}

void relay_host_stop(void) { js_relay_host_stop(0); }
void relay_host_finish(int ms) { (void)ms; js_relay_host_stop(1); }

hn_sock relay_take_joiner(uint32_t *addr, uint16_t *port)
{
    int ch = 0, link = js_relay_take(&ch);
    if (link <= 0) return HN_INVALID;
    uint32_t a = net_order(LR_RELAY_PEERS + (uint32_t)ch);
    hn_sock s = hn_web_link(link, a, 6667);
    if (s == HN_INVALID) return HN_INVALID;
    if (addr) *addr = a;
    if (port) *port = 6667;
    return s;
}

/* Waits for the ticket and the relay, as the original's connect waited (relay.h); the page's messages arrive while
 * the game sleeps here. */
RelayJoin relay_join(const char *lobby, const char *code, const char *version, const char *name,
                     const char *password, int timeout_ms, hn_sock *s, char *host_version, size_t room)
{
    (void)lobby;
    int id = js_join_start(code, version, name, password ? password : "");
    if (id <= 0) return RJ_UNAVAILABLE;
    uint64_t until = hn_ms() + 2u * (uint64_t)timeout_ms;
    int link = 0, st;
    char hv[32] = "";
    while ((st = js_join_state(id, &link, hv, sizeof hv)) < 0) {
        if (hn_ms() >= until) {
            js_join_cancel(id);
            return RJ_RELAY_DOWN;
        }
        emscripten_sleep(10);
    }
    if (host_version && room) snprintf(host_version, room, "%s", hv);
    if (st != RJ_OK) return (RelayJoin)st;
    *s = hn_web_link(link, 0, 0);
    return *s == HN_INVALID ? RJ_RELAY_DOWN : RJ_OK;
}

int relay_url(char *out, size_t room, const char *lobby, const char *code, const char *query)
{
    (void)lobby;
    int n = snprintf(out, room, "relay/%s?%s", code, query);
    return n > 0 && (size_t)n < room;
}
#else
typedef int relay_web_unused;    /* the PC builds use relay.c */
#endif
