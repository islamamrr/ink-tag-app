// Throwaway web shim for screenshots: an in-memory file system kept in localStorage.
const KEY = 'hcfs:';
const enc = new TextEncoder(), dec = new TextDecoder();
function b64(u8){let s='';for(const c of u8)s+=String.fromCharCode(c);return btoa(s);}
function unb64(s){const b=atob(s);const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
const join = (...parts) => parts.map(p => (typeof p === 'string' ? p : p.uri)).join('/').replace(/\/+/g,'/');
class File {
  constructor(...parts){ this.uri = join(...parts); }
  get exists(){ return localStorage.getItem(KEY+this.uri) !== null; }
  async text(){ return dec.decode(unb64(localStorage.getItem(KEY+this.uri))); }
  textSync(){ return dec.decode(unb64(localStorage.getItem(KEY+this.uri))); }
  async bytes(){ return unb64(localStorage.getItem(KEY+this.uri)); }
  async write(d){ const u = typeof d==='string'?enc.encode(d):d; localStorage.setItem(KEY+this.uri, b64(u)); }
  delete(){ localStorage.removeItem(KEY+this.uri); }
  async move(dest){ localStorage.setItem(KEY+dest.uri, localStorage.getItem(KEY+this.uri)); this.delete(); }
  create(){ localStorage.setItem(KEY+this.uri, ''); }
}
class Directory { constructor(...parts){ this.uri = join(...parts); } get exists(){ return true; } create(){} }
const Paths = { document: { uri: 'doc' }, cache: { uri: 'cache' } };
module.exports = { File, Directory, Paths };
