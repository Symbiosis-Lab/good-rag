// Toolbar click: open or close Good Rag on this page. Nothing runs until you click (activeTab).
// Right-click the icon, "Check every page I visit": asks Chrome for access to all sites once, then opens
// Good Rag collapsed on each page you go to, with the count on it. Untick it to go back to asking.
const ALL = { origins: ['*://*/*'] };
const MENU = 'every-page';

async function put(tabId, mode) {             // mode: 'toggle' from the toolbar, 'check' on a page you visit
  const target = { tabId };
  const [{ result: loaded }] = await chrome.scripting.executeScript({ target, func: () => !!window.GoodRag });
  if (!loaded) await chrome.scripting.executeScript({ target, files: ['goodrag.js'] });
  await chrome.scripting.executeScript({ target, args: [mode], func: (mode) => {
    const open = document.querySelector('good-rag-panel');
    if (mode === 'toggle') open ? window.GoodRag.close() : window.GoodRag.open();
    else if (!open) window.GoodRag.open({ mini: true });
  } });
}
const everyPage = async () => (await chrome.storage.local.get(MENU))[MENU] === true && await chrome.permissions.contains(ALL);
async function setEveryPage(on) {
  await chrome.storage.local.set({ [MENU]: on });
  chrome.contextMenus.update(MENU, { checked: on });
}

chrome.runtime.onInstalled.addListener(async () => {
  const checked = await everyPage();
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({ id: MENU, type: 'checkbox', title: 'Check every page I visit', contexts: ['action'], checked }));
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU) return;
  if (!info.checked) { setEveryPage(false); chrome.permissions.remove(ALL); return; }
  // must be asked for directly in the click, before anything is awaited
  chrome.permissions.request(ALL, (ok) => { setEveryPage(!!ok); if (ok && tab && tab.id) put(tab.id, 'check').catch(() => {}); });
});
chrome.permissions.onRemoved.addListener(async () => { if (!(await chrome.permissions.contains(ALL))) setEveryPage(false); });

chrome.action.onClicked.addListener((tab) => { if (tab.id) put(tab.id, 'toggle').catch(() => {}); });
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete' || !/^https?:/.test(tab.url || '')) return;
  if (await everyPage()) put(tabId, 'check').catch(() => {});      // Chrome's own pages and the Web Store refuse: fine
});
