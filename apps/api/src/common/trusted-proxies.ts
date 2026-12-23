/**
 * Proxies whose `X-Forwarded-For` is believed (Express `trust proxy`): only
 * private addresses, i.e. the nginx in front of the API and the TLS proxy in
 * front of that. `req.ip` is then the client itself, which the rate limits are
 * counted by; without this every user shares nginx's address and one limit.
 */
export const TRUSTED_PROXIES = ['loopback', 'linklocal', 'uniquelocal'];
