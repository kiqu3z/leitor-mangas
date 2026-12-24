import { localSource, driveSource } from './sources.js';

// Bibliotecas guardadas no projeto, para nenhum servidor de terceiros rodar código aqui
const LIBS = new URL('./libs/', import.meta.url).href;
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

let source = null;
let works = [];
let progress = loadLocal();
let current = null;      // obra aberta
let reading = null;      // { chapter, observer, pdf, urls }
let saveTimer = null;

// ---------- Progresso ----------
function loadLocal() {
  try { return JSON.parse(localStorage.getItem('progress')) || { works: {} }; } catch { return { works: {} }; }
}

function workProgress(name) {
  return (progress.works[name] ||= { read: {}, updatedAt: 0 });
}

// Para cada obra vale o registro mais recente; os capítulos lidos são somados
function merge(remote) {
  if (!remote?.works) return;
  for (const [name, theirs] of Object.entries(remote.works)) {
    const mine = progress.works[name];
    if (!mine) { progress.works[name] = theirs; continue; }
    const newest = theirs.updatedAt > mine.updatedAt ? theirs : mine;
    progress.works[name] = { ...newest, read: { ...mine.read, ...theirs.read } };
  }
}

function save(now = false) {
  localStorage.setItem('progress', JSON.stringify(progress));
  clearTimeout(saveTimer);
  const push = () => (source?.needsLogin && !tokenValid()
    ? Promise.reject(new Error('login'))
    : source?.saveProgress(progress)).catch(() => status('Progresso salvo só neste aparelho.', 3000));
  if (now) push(); else saveTimer = setTimeout(push, 4000);
}

// ---------- Telas ----------
let statusTimer = null;
function status(text, ms) {
  clearTimeout(statusTimer);
  $('status').textContent = text;
  $('status').hidden = !text;
  if (ms) statusTimer = setTimeout(() => status(''), ms);
}

function show(view, title) {
  for (const id of ['login', 'library', 'chapters', 'reader']) $(id).hidden = id !== view;
  $('title').textContent = title;
  $('back').hidden = view === 'library' || view === 'login';
  $('refresh').hidden = view !== 'library';
  document.body.classList.toggle('reading', view === 'reader');
}

async function start(newSource) {
  source = newSource;
  $('login-msg').textContent = '';
  status('Carregando sua biblioteca…');
  try {
    merge(await source.loadProgress());
    works = await source.listWorks();
    for (let i = 0; i < works.length; i += 4) {
      await Promise.all(works.slice(i, i + 4).map(async w => Object.assign(w, await source.listChapters(w))));
      status(`Carregando ${Math.min(i + 4, works.length)} de ${works.length} obras…`);
    }
    works = works.filter(w => w.chapters.length);
    status('');
    renderLibrary();
    save(); // envia o que foi lido enquanto o acesso estava vencido
  } catch (err) {
    status('');
    show('login', 'Meus Mangás');
    $('login-msg').textContent = err.message;
  }
}

// Capítulo de onde continuar: o que ficou aberto, ou o primeiro não lido
function nextChapter(work) {
  const p = workProgress(work.name);
  const last = work.chapters.find(c => c.title === p.chapter);
  if (last && !p.read[last.title]) return last;
  const from = last ? work.chapters.indexOf(last) + 1 : 0;
  return work.chapters.slice(from).find(c => !p.read[c.title] && !c.empty) || null;
}

function continueLabel(work) {
  const p = workProgress(work.name);
  const next = nextChapter(work);
  if (!next) return 'Em dia';
  const page = next.title === p.chapter && p.page ? `, pág. ${p.page + 1}` : '';
  return `${p.updatedAt ? 'Continuar' : 'Começar'}: ${next.title}${page}`;
}

function renderLibrary() {
  current = null;
  const box = $('library');
  box.replaceChildren();
  const sorted = [...works].sort((a, b) =>
    workProgress(b.name).updatedAt - workProgress(a.name).updatedAt || a.name.localeCompare(b.name));

  for (const work of sorted) {
    const p = workProgress(work.name);
    const card = el('article', 'card');
    const cover = el('div', 'cover', work.name.slice(0, 1).toUpperCase());
    if (work.cover) { cover.textContent = ''; cover.style.backgroundImage = `url("${work.cover}")`; }

    const info = el('div', 'info');
    const read = work.chapters.filter(c => p.read[c.title]).length;
    info.append(el('h2', null, work.name), el('p', 'muted', `${read} de ${work.chapters.length} lidos`));
    // Selo de capítulos que chegaram desde a última visita à obra
    if (p.seen && work.chapters.length > p.seen) info.append(el('span', 'badge', `${work.chapters.length - p.seen} novos`));

    const next = nextChapter(work);
    const go = el('button', 'primary small', continueLabel(work));
    go.disabled = !next;
    go.addEventListener('click', e => { e.stopPropagation(); current = work; openChapter(next); });
    info.append(go);

    card.append(cover, info);
    card.addEventListener('click', () => openWork(work));
    box.append(card);
  }
  if (!sorted.length) box.append(el('p', 'muted', 'Nenhuma obra encontrada.'));
  show('library', 'Meus Mangás');
}

function openWork(work) {
  current = work;
  const p = workProgress(work.name);
  p.seen = work.chapters.length;
  save();

  const box = $('chapters');
  box.replaceChildren();
  const next = nextChapter(work);
  let nextRow = null;
  for (const ch of work.chapters) {
    const row = el('div', `row${p.read[ch.title] ? ' read' : ''}${ch === next ? ' next' : ''}`);
    const open = el('button', 'open', ch.empty ? `${ch.title} (arquivo vazio)` : ch.title);
    open.disabled = ch.empty;
    open.addEventListener('click', () => openChapter(ch));
    const mark = el('button', 'mark', p.read[ch.title] ? '✓' : '○');
    mark.setAttribute('aria-label', 'Marcar como lido até aqui');
    mark.addEventListener('click', () => toggleRead(work, ch));
    row.append(open, mark);
    if (ch === next) nextRow = row;
    box.append(row);
  }
  show('chapters', work.name);
  nextRow?.scrollIntoView({ block: 'center' });
}

// Marcar um capítulo oferece marcar os anteriores, para quem já vinha lendo
function toggleRead(work, chapter) {
  const p = workProgress(work.name);
  if (p.read[chapter.title]) delete p.read[chapter.title];
  else {
    const before = work.chapters.slice(0, work.chapters.indexOf(chapter)).filter(c => !p.read[c.title]);
    if (before.length && confirm(`Marcar também os ${before.length} capítulos anteriores como lidos?`)) {
      before.forEach(c => { p.read[c.title] = true; });
    }
    p.read[chapter.title] = true;
  }
  p.updatedAt = Date.now();
  save();
  const y = window.scrollY;
  openWork(work);
  window.scrollTo(0, y);
}

// ---------- Leitor ----------
function closeReader() {
  if (!reading) return;
  reading.observer?.disconnect();
  reading.pdf?.destroy();
  reading.urls.forEach(u => URL.revokeObjectURL(u));
  reading = null;
  $('reader').replaceChildren();
  save(true);
}

async function openPdf(data) {
  const lib = await import(`${LIBS}pdf.min.mjs`);
  lib.GlobalWorkerOptions.workerSrc = `${LIBS}pdf.worker.min.mjs`;
  return lib.getDocument({ data }).promise;
}

async function openCbz(data) {
  await import(`${LIBS}jszip.min.js`); // define window.JSZip
  const zip = await window.JSZip.loadAsync(data);
  return Object.values(zip.files)
    .filter(f => !f.dir && /\.(jpe?g|png|webp|gif)$/i.test(f.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

async function openChapter(chapter) {
  closeReader();
  const work = current;
  const session = reading = { chapter, urls: [] };
  show('reader', chapter.title);
  status('Abrindo capítulo…');
  try {
    const data = await source.read(chapter);
    if (session !== reading) return;
    const isPdf = /\.pdf$/i.test(chapter.name);
    const doc = isPdf ? await openPdf(data) : await openCbz(data);
    if (session !== reading) return;
    if (isPdf) session.pdf = doc;
    await buildPages(session, work, isPdf ? doc.numPages : doc.length, isPdf, doc);
    status('');
  } catch (err) {
    if (session === reading) status(`Não foi possível abrir: ${err.message}`, 6000);
  }
}

async function buildPages(session, work, total, isPdf, doc) {
  const box = $('reader');
  const pages = Array.from({ length: total }, (_, i) => {
    const page = el('div', 'page');
    page.dataset.index = i;
    return page;
  });
  box.append(...pages);

  const draw = async page => {
    if (page.firstChild || page.dataset.busy) return;
    page.dataset.busy = '1';
    const i = Number(page.dataset.index);
    try {
      if (isPdf) {
        const pdfPage = await doc.getPage(i + 1);
        const base = pdfPage.getViewport({ scale: 1 });
        const scale = (page.clientWidth * Math.min(devicePixelRatio, 2)) / base.width;
        const viewport = pdfPage.getViewport({ scale });
        const canvas = el('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await pdfPage.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        page.style.aspectRatio = `${base.width} / ${base.height}`;
        page.replaceChildren(canvas);
      } else {
        const url = URL.createObjectURL(await doc[i].async('blob'));
        session.urls.push(url);
        const img = el('img');
        img.src = url;
        await img.decode();
        page.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
        page.replaceChildren(img);
      }
    } finally {
      delete page.dataset.busy;
    }
  };

  // Só mantém desenhadas as páginas perto da tela, para não estourar a memória do celular
  session.observer = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (e.isIntersecting) draw(e.target).catch(() => {});
      else if (isPdf) e.target.replaceChildren();
    }
  }, { rootMargin: '1500px 0px' });

  const next = work.chapters.slice(work.chapters.indexOf(session.chapter) + 1).find(c => !c.empty);
  const end = el('button', 'primary', next ? `Próximo: ${next.title}` : 'Voltar aos capítulos');
  end.addEventListener('click', () => {
    workProgress(work.name).read[session.chapter.title] = true;
    if (next) openChapter(next); else { closeReader(); openWork(work); }
  });
  box.append(end);

  const p = workProgress(work.name);
  const resume = p.chapter === session.chapter.title && !p.read[session.chapter.title] ? p.page || 0 : 0;

  // Ajusta as proporções antes de voltar à página salva
  if (isPdf) {
    for (let i = 0; i <= resume && i < total; i++) {
      const v = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
      pages[i].style.aspectRatio = `${v.width} / ${v.height}`;
    }
  } else {
    for (let i = 0; i < resume && i < total; i++) await draw(pages[i]);
  }
  if (session !== reading) return;
  pages[resume]?.scrollIntoView();
  session.pages = pages;
  pages.forEach(pg => session.observer.observe(pg));
  track();
}

// Guarda a página que está no topo da tela, onde a leitura será retomada
function track() {
  if (!reading?.pages || !current) return;
  const top = 80; // logo abaixo da barra
  const index = reading.pages.findIndex(pg => pg.getBoundingClientRect().bottom > top);
  const atEnd = index === -1 || reading.pages.at(-1).getBoundingClientRect().bottom <= innerHeight + 40;
  const p = workProgress(current.name);
  p.chapter = reading.chapter.title;
  p.page = index === -1 ? reading.pages.length - 1 : index;
  if (atEnd) p.read[p.chapter] = true;
  p.updatedAt = Date.now();
  $('title').textContent = `${reading.chapter.title} · ${p.page + 1}/${reading.pages.length}`;
  save();
}

let scrollTimer = null;
addEventListener('scroll', () => {
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(track, 200);
}, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden && source) save(true); });

// ---------- Navegação ----------
$('back').addEventListener('click', () => {
  if (reading) { closeReader(); status(''); openWork(current); }
  else renderLibrary();
});
$('refresh').addEventListener('click', () => start(source));
$('pick').addEventListener('change', e => { if (e.target.files.length) start(localSource(e.target.files)); });

// ---------- Login ----------
// O Google só libera o acesso por cerca de 1 hora; guardado, ele vale entre uma abertura e outra
let token = JSON.parse(localStorage.getItem('token') || 'null');
const tokenValid = () => Boolean(token && token.expires > Date.now());
let tokenClient = null;

function requestToken() {
  return new Promise((resolve, reject) => {
    tokenClient ||= google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.clientId,
      scope: 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.appdata',
      callback: () => {}
    });
    tokenClient.callback = r => {
      if (r.error) return reject(new Error('Login não concluído.'));
      token = { value: r.access_token, expires: Date.now() + (r.expires_in - 60) * 1000 };
      localStorage.setItem('token', JSON.stringify(token));
      resolve(token.value);
    };
    tokenClient.error_callback = () => reject(new Error('Login não concluído.'));
    tokenClient.requestAccessToken();
  });
}

const getToken = async () => (tokenValid() ? token.value : requestToken());
const openDrive = () => start(driveSource(getToken, CONFIG.folderName));

$('btn-google').addEventListener('click', async () => {
  if (!CONFIG.clientId) {
    $('login-msg').textContent = 'Falta configurar o ID do cliente do Google em config.js.';
    return;
  }
  try {
    await requestToken();
    openDrive();
  } catch (err) {
    $('login-msg').textContent = err.message;
  }
});

// Quem já entrou há pouco vai direto para a biblioteca
if (tokenValid()) openDrive();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
