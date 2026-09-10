import http from 'node:http'
import https from 'node:https'

/**
 * Turns off HTTP keep-alive for everything the tests send.
 *
 * Node 19 made `http.globalAgent` pool sockets by default, keyed by
 * `host:port`, and supertest sends through that agent. Every harness listens on
 * an ephemeral port and gives it up when it closes, and the operating system
 * hands those numbers straight back out — so a socket pooled against port 51234
 * for one suite's application can be handed to a request aimed at the next
 * suite's application, which was just given the same number. What comes back is
 * a `socket hang up` if the old peer has gone, or an answer from the wrong
 * application if it has not.
 *
 * `withTestApp` holding one port for the life of a harness is what makes that
 * rare — this makes it impossible, for the price of a loopback handshake per
 * request. Nothing here is measuring connection reuse.
 */
http.globalAgent = new http.Agent({ keepAlive: false })
https.globalAgent = new https.Agent({ keepAlive: false })
