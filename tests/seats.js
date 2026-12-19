/* Node side of online seats (SPEC §4, protocol v:4) for the online tests: key pairs, and presence or saved games signed the
   way the page signs them, so a test can play a seat that isn't a page (a stranger, an older or newer page, a forger
   holding a real seat's key). */
'use strict';
const { subtle } = globalThis.crypto;

const PROTO = 4;
const CURVE = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const b64u = (buf) => Buffer.from(buf).toString('base64url');

/* what a seat signs (the page's sigText) */
function sigText(code, role, side, g, s, opp, st) { return ['pc', PROTO, code, role, side, g, s, opp, st].join('|'); }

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

/* the presence of a seated seat: pc = { code, role, side, name, g, s, st, opp? } */
async function signedPc(k, pc) {
  const opp = pc.opp || '';
  const sig = await k.sign(sigText(pc.code, pc.role, pc.side, pc.g, pc.s, opp, pc.st));
  return { pc: Object.assign({ v: PROTO }, pc, { key: k.key, opp, sig }) };
}

/* a saved game written by seat `by`: d = { code, g, s, st, by, opp?, host: { name, side, key }, guest, t } */
async function signedDoc(k, d) {
  const opp = d.opp || '';
  const side = d.by === 'host' ? d.host.side : d.host.side === 'w' ? 'b' : 'w';
  return Object.assign({ v: PROTO }, d, { opp, sig: await k.sign(sigText(d.code, d.by, side, d.g, d.s, opp, d.st)) });
}

/* the seat a page holds now (its saved game in this tab): { key, priv, opp, role, side, g, s } */
function pageSeat(page) {
  return page.evaluate(() => { try { return JSON.parse(sessionStorage.getItem('powerchess.v1')).online; } catch (e) { return null; } });
}

module.exports = { PROTO, seat, signedPc, signedDoc, sigText, pageSeat };
