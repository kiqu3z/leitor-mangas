// Cria a capa a partir do primeiro capítulo da obra e guarda no aparelho.

const WIDTH = 360;
const HEIGHT = 540;

export function savedCover(name) {
  return localStorage.getItem(`cover:${name}`);
}

function frame(source, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  // Preenche o quadro 2:3, cortando as sobras a partir do topo
  const scale = Math.max(WIDTH / width, HEIGHT / height);
  canvas.getContext('2d').drawImage(source, (WIDTH - width * scale) / 2, 0, width * scale, height * scale);
  return canvas.toDataURL('image/jpeg', 0.8);
}

async function fromPdf(pdf) {
  // Pula as faixas de crédito (baixas e largas) do começo
  let page = await pdf.getPage(1);
  for (let i = 1; i <= Math.min(pdf.numPages, 5); i++) {
    const candidate = await pdf.getPage(i);
    const { width, height } = candidate.getViewport({ scale: 1 });
    if (height / width >= 1.2) { page = candidate; break; }
  }
  const viewport = page.getViewport({ scale: WIDTH / page.getViewport({ scale: 1 }).width });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
  return frame(canvas, canvas.width, canvas.height);
}

async function fromCbz(entries) {
  const url = URL.createObjectURL(await entries[0].async('blob'));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return frame(img, img.naturalWidth, img.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function makeCover(work, source, openPdf, openCbz) {
  const chapter = work.chapters.find(c => !c.empty);
  if (!chapter) return null;
  const data = await source.read(chapter);
  let cover;
  if (/\.pdf$/i.test(chapter.name)) {
    const pdf = await openPdf(data);
    try { cover = await fromPdf(pdf); } finally { pdf.destroy(); }
  } else {
    cover = await fromCbz(await openCbz(data));
  }
  try { localStorage.setItem(`cover:${work.name}`, cover); } catch { /* sem espaço: vale só nesta abertura */ }
  return cover;
}
