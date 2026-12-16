/* Friendly handling for multiplayer API responses from static hosts and Node servers. */
(() => {
  'use strict';

  const SERVER_SETUP_ERROR = 'এই ঠিকানায় multiplayer সার্ভার নেই। GitHub Pages/static hosting-এ রুম চলে না—একটি চালু Node.js server-এর HTTPS ঠিকানা খুলে সেখান থেকে খেলো।';

  async function readResponse(response) {
    const contentType = response.headers?.get?.('content-type') || '';
    if (!/\bjson\b/i.test(contentType)) {
      const body = await response.text().catch(() => '');
      if (/\bhtml\b/i.test(contentType) || /^\s*</.test(body) || response.status === 404 || response.status === 405) {
        throw new Error(SERVER_SETUP_ERROR);
      }
      throw new Error('Multiplayer server থেকে সঠিক উত্তর পাওয়া যায়নি।');
    }
    let result;
    try { result = await response.json(); }
    catch (_) { throw new Error(SERVER_SETUP_ERROR); }
    if (!response.ok) throw new Error(result.error || 'অনুরোধটি সম্পন্ন করা যায়নি।');
    return result;
  }

  function friendlyError(error) {
    if (error instanceof TypeError || error instanceof SyntaxError || /failed to fetch|networkerror|not valid json|unexpected token/i.test(error?.message || '')) {
      return SERVER_SETUP_ERROR;
    }
    return error?.message || 'সার্ভারের সাথে সংযোগ করা যায়নি।';
  }

  function staticHostingNotice(hostname = '') {
    if (!String(hostname).toLowerCase().endsWith('.github.io')) return '';
    return '<p class="room-host-warning">GitHub Pages শুধু static site চালায়—অনলাইন ম্যাচের জন্য নিচে দেখানো public HTTPS Node.js server-এ গেম খুলতে হবে।</p>';
  }

  const api = Object.freeze({ readResponse, friendlyError, staticHostingNotice, setupError: SERVER_SETUP_ERROR });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.GameApi = api;
})();
