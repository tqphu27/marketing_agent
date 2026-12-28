import { Injectable } from '@nestjs/common';
import { lookup as dnsLookup } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { readHtml, type PageContent } from './link-page';

export type ReadPage = PageContent & { host: string; /** Facebook and the like: their description counts likes, it does not introduce the brand. */ social: boolean };
export type LinkResult = { host: string; page: ReadPage | null };

const maxBytes = 2_000_000;
const maxRedirects = 4;
const timeoutMs = 12_000;

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4');
// Inside the public IPv6 range, these still lead elsewhere: Teredo and other special uses, documentation, 6to4.
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) blocked.addSubnet(net, bits, 'ipv6');
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');

/** An address on the open internet: not this machine, its network, or a cloud's metadata service. */
export function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, 'ipv4');
  return family === 6 && publicV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

const socialHosts = ['facebook.com', 'fb.com', 'instagram.com', 'tiktok.com', 'youtube.com', 'youtu.be', 'threads.net', 'threads.com', 'zalo.me', 'google.com', 'goo.gl', 'shopee.vn'];
const isSocial = (host: string) => socialHosts.some((name) => host === name || host.endsWith(`.${name}`));
/** A sign-in or consent page stands in for the one asked for. */
const gated = (url: URL) => /(^|\/)(login|signin|checkpoint|consent|accounts)([/.]|$)/i.test(url.pathname) || /^(accounts|consent|login)\./i.test(url.hostname);
/** The platform's own shell, with nothing of the place or channel asked for. */
const platformOnly = /^(google maps|facebook|instagram|tiktok|youtube|zalo)$/i;

const hostOf = (link: string) => { try { return new URL(link).hostname.replace(/^www\./, ''); } catch { return link.slice(0, 80); } };

/**
 * Opens a link a member pasted. The address comes from outside, so the server must not be talked into calling itself or
 * its neighbours: every hop is checked, and the connection goes to the very address that was checked.
 */
@Injectable()
export class LinkReader {
  /** Replaced in tests, which serve pages from this machine. */
  allow = (address: string, port: string) => port === '' && isPublicAddress(address);

  async read(link: string): Promise<LinkResult> {
    try {
      const { url, html } = await this.fetch(link);
      const page = readHtml(html);
      const host = hostOf(url.href);
      if (gated(url) || platformOnly.test(page.title) || `${page.description}${page.text}`.length < 40) return { host: hostOf(link), page: null };
      return { host, page: { ...page, host, social: isSocial(url.hostname) } };
    } catch {
      return { host: hostOf(link), page: null };
    }
  }

  /** All the words of a page, to look a quote up in; null when it cannot be opened or stands behind a sign-in. */
  async readText(link: string): Promise<{ host: string; text: string; published: string | null } | null> {
    try {
      const { url, html } = await this.fetch(link);
      if (gated(url)) return null;
      const { title, description, text, published } = readHtml(html, maxBytes);
      return { host: hostOf(url.href), text: [title, description, text].join('\n'), published };
    } catch {
      return null;
    }
  }

  private async fetch(link: string) {
    const signal = AbortSignal.timeout(timeoutMs);
    let url = new URL(link);
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const response = await this.open(url, signal);
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.destroy();
        url = new URL(response.headers.location, url);
        continue;
      }
      const type = response.headers['content-type'] ?? '';
      if (status !== 200 || !/^(text\/html|application\/xhtml\+xml)/i.test(type)) { response.destroy(); throw new Error('Không phải trang web đọc được.'); }
      return { url, html: decodeBody(await bodyOf(response), type) };
    }
    throw new Error('Chuyển hướng quá nhiều lần.');
  }

  private open(url: URL, signal: AbortSignal) {
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Link không hợp lệ.');
    const literal = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(literal) ? !this.allow(literal, url.port) : !this.allow('1.1.1.1', url.port)) throw new Error('Địa chỉ không được phép.');
    const lookup: LookupFunction = (host, options, done) => {
      dnsLookup(host, { all: true, family: options.family }, (error, found) => {
        if (error) { done(error, ''); return; }
        if (!found.length || !found.every((row) => this.allow(row.address, url.port))) { done(new Error('Địa chỉ không được phép.'), ''); return; }
        if (options.all) done(null, found); else done(null, found[0].address, found[0].family);
      });
    };
    return new Promise<IncomingMessage>((resolve, reject) => {
      const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
      send(url, {
        lookup, signal, agent: false,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; LinkPreview/1.0)', Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'vi,en;q=0.5', 'Accept-Encoding': 'gzip, deflate, br' },
      }, resolve).on('error', reject).end();
    });
  }
}

async function bodyOf(response: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw new Error('Trang quá lớn.');
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  const limit = { maxOutputLength: maxBytes * 3 };
  switch (response.headers['content-encoding']?.toLowerCase()) {
    case undefined: case '': case 'identity': return body;
    case 'gzip': return gunzipSync(body, limit);
    case 'deflate': return inflateSync(body, limit);
    case 'br': return brotliDecompressSync(body, limit);
    default: throw new Error('Trang nén theo cách không đọc được.');
  }
}

function decodeBody(body: Buffer, type: string) {
  const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? /<meta[^>]{0,200}charset=["']?([\w-]+)/i.exec(body.subarray(0, 4_096).toString('latin1'))?.[1] ?? 'utf-8';
  try { return new TextDecoder(charset).decode(body); } catch { return new TextDecoder().decode(body); }
}
