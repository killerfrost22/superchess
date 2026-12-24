/* Node side of online seats (SPEC §4, protocol v:5) for the online tests: key pairs, and presence or saved games signed the
   way the page signs them, so a test can play a seat that isn't a page (a stranger, an older or newer page, a forger
   holding a real seat's key). */
'use strict';
const { subtle } = globalThis.crypto;

const PROTO = 5;
const CURVE = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const b64u = (buf) => Buffer.from(buf).toString('base64url');

/* what a seat signs (the page's sigText): clk = a timed game's clocks {w, b} or null; x = a draft's { pre, ready, dr };
   v = the protocol version (an older page signed v:4's text, which had no clocks or draft) */
function sigText(code, role, side, g, s, opp, st, clk, v, x) {
  const ver = v || PROTO;
  if (ver < 5) return ['pc', ver, code, role, side, g, s, opp, st].join('|');
  const d = x || {};
  return ['pc', ver, code, role, side, g, s, opp, clk ? clk.w + ',' + clk.b : '', d.pre ? 'pre' : '', d.ready ? d.dr : '', st].join('|');
}

/* a seat { key, sign(text) }: a new key pair, or the one a page keeps in its saved game (the private JWK) */
async function seat(jwk) {
  let priv, key;
  if (jwk) {
    priv = await subtle.importKey('jwk', jwk, CURVE, false, ['sign']);
    key = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));
  } else {
    const kp = await subtle.generateKey(CURVE, true, ['sign', 'verify']);
    priv = kp.privateKey;
    key = b64u(await subtle.exportKey('raw', kp.publicKey));
  }
  return { key, sign: async (text) => b64u(await subtle.sign(SIGN, priv, Buffer.from(text, 'utf8'))) };
}

/* the presence of a seated seat: pc = { code, role, side, name, g, s, st, opp?, clk?, pre?, dr?, ready?, v? } */
async function signedPc(k, pc) {
  const opp = pc.opp || '';
  const v = pc.v || PROTO;
  const sig = await k.sign(sigText(pc.code, pc.role, pc.side, pc.g, pc.s, opp, pc.st, pc.clk, v, pc));
  return { pc: Object.assign({ v }, pc, { v, key: k.key, opp, sig }) };
}

/* a saved game written by seat `by`: d = { code, g, s, st, clk?, pre?, dr?, ready?, by, opp?, host: { name, side, key }, guest, t, v? } */
async function signedDoc(k, d) {
  const opp = d.opp || '';
  const v = d.v || PROTO;
  const side = d.by === 'host' ? d.host.side : d.host.side === 'w' ? 'b' : 'w';
  return Object.assign({ v }, d, { v, opp, sig: await k.sign(sigText(d.code, d.by, side, d.g, d.s, opp, d.st, d.clk, v, d)) });
}

/* the seat a page holds now (its saved game in this tab): { key, priv, opp, role, side, g, s } */
function pageSeat(page) {
  return page.evaluate(() => { try { return JSON.parse(sessionStorage.getItem('powerchess.v1')).online; } catch (e) { return null; } });
}

module.exports = { PROTO, seat, signedPc, signedDoc, sigText, pageSeat };
