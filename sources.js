// Duas origens com a mesma interface: o Google Drive e uma pasta do aparelho.

const FILE = /\.(pdf|cbz)$/i;
const COVER = /^(cover|capa)\.(jpe?g|png|webp)$/i;
const READ_FOLDER = 'Lidos';
const MIN_SIZE = 10 * 1024; // abaixo disso o PDF saiu sem páginas

export function chapterNumber(name) {
  const m = name.match(/cap[a-zí]*\.?\s*(\d+(?:[.,]\d+)?)/i) || name.match(/(\d+(?:[.,]\d+)?)/);
  return m ? parseFloat(m[1].replace(',', '.')) : 0;
}

function toChapters(files) {
  return files
    .filter(f => FILE.test(f.name))
    .map(f => ({ ...f, title: f.name.replace(FILE, ''), num: chapterNumber(f.name), empty: f.size < MIN_SIZE }))
    .sort((a, b) => a.num - b.num || a.title.localeCompare(b.title));
}

// Junta a obra que está na raiz com a mesma obra movida para "Lidos"
function addWork(map, name, part) {
  if (!map.has(name)) map.set(name, { name, parts: [] });
  map.get(name).parts.push(part);
}

export function localSource(fileList) {
  const works = new Map();
  const files = new Map(); // obra -> arquivos
  for (const file of fileList) {
    const path = file.webkitRelativePath.split('/').slice(1); // tira a pasta escolhida
    if (path[0] === READ_FOLDER) path.shift();
    if (path.length !== 2) continue;
    const [work, name] = path;
    if (!files.has(work)) { files.set(work, []); addWork(works, work, work); }
    files.get(work).push({ name, size: file.size, file });
  }
  return {
    async listWorks() { return [...works.values()]; },
    async listChapters(work) {
      const all = files.get(work.name);
      const cover = all.find(f => COVER.test(f.name));
      return { chapters: toChapters(all), cover: cover ? URL.createObjectURL(cover.file) : null };
    },
    async read(chapter) { return chapter.file.arrayBuffer(); },
    async loadProgress() { return null; },
    async saveProgress() {}
  };
}

export function driveSource(getToken, folderName) {
  const API = 'https://www.googleapis.com/drive/v3';
  const FOLDER = 'application/vnd.google-apps.folder';
  let progressId = null;

  async function call(url, options = {}) {
    const res = await fetch(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${await getToken()}` } });
    if (res.status === 401) {
      localStorage.removeItem('token');
      throw new Error('Seu acesso ao Google venceu. Entre de novo.');
    }
    if (!res.ok) throw new Error(`Google Drive respondeu ${res.status}`);
    return res;
  }

  const quote = s => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

  async function list(q, extra = {}) {
    const out = [];
    let pageToken = '';
    do {
      const params = new URLSearchParams({
        q, pageSize: '1000', fields: 'nextPageToken,files(id,name,mimeType,size)', ...extra, ...(pageToken && { pageToken })
      });
      const data = await (await call(`${API}/files?${params}`)).json();
      out.push(...data.files);
      pageToken = data.nextPageToken || '';
    } while (pageToken);
    return out;
  }

  const children = id => list(`${quote(id)} in parents and trashed=false`);

  return {
    needsLogin: true,
    async listWorks() {
      const roots = await list(`name=${quote(folderName)} and mimeType='${FOLDER}' and trashed=false`);
      if (!roots.length) throw new Error(`Não achei a pasta "${folderName}" no seu Drive.`);
      const works = new Map();
      for (const root of roots) {
        for (const dir of (await children(root.id)).filter(f => f.mimeType === FOLDER)) {
          if (dir.name !== READ_FOLDER) { addWork(works, dir.name, dir.id); continue; }
          for (const sub of (await children(dir.id)).filter(f => f.mimeType === FOLDER)) addWork(works, sub.name, sub.id);
        }
      }
      return [...works.values()];
    },
    async listChapters(work) {
      const all = (await Promise.all(work.parts.map(children))).flat().map(f => ({ ...f, size: Number(f.size || 0) }));
      const cover = all.find(f => COVER.test(f.name));
      let coverUrl = null;
      if (cover) coverUrl = URL.createObjectURL(await (await call(`${API}/files/${cover.id}?alt=media`)).blob());
      return { chapters: toChapters(all), cover: coverUrl };
    },
    async read(chapter) { return (await call(`${API}/files/${chapter.id}?alt=media`)).arrayBuffer(); },
    // O progresso fica na área reservada do app no Drive (appDataFolder)
    async loadProgress() {
      const found = await list("name='progress.json'", { spaces: 'appDataFolder' });
      if (!found.length) return null;
      progressId = found[0].id;
      return (await call(`${API}/files/${progressId}?alt=media`)).json();
    },
    async saveProgress(progress) {
      if (!progressId) {
        const res = await call(`${API}/files`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'progress.json', parents: ['appDataFolder'] })
        });
        progressId = (await res.json()).id;
      }
      await call(`https://www.googleapis.com/upload/drive/v3/files/${progressId}?uploadType=media`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(progress)
      });
    }
  };
}
