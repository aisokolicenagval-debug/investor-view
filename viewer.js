const encoder = new TextEncoder();
const decoder = new TextDecoder();
const form = document.querySelector('form');
const input = document.getElementById('access-code');
const status = document.getElementById('status');
const submit = form.querySelector('button');
const catalogId = new URL(import.meta.url).searchParams.get('catalog') || 'catalog';

async function openPacket(key, id) {
  const response = await fetch(`./sealed/${id}.bin`, { credentials: 'omit' });
  if (!response.ok) throw new Error('Файл недоступен. Повторите попытку.');
  const packet = new Uint8Array(await response.arrayBuffer());
  if (packet.byteLength <= 28) throw new Error('Файл загружен не полностью.');
  return crypto.subtle.decrypt({
    name: 'AES-GCM',
    iv: packet.subarray(0, 12),
    additionalData: encoder.encode(`investor-view/v1/${id}`),
  }, key, packet.subarray(12));
}

function showPresentation(html, key, files) {
  const rendered = new DOMParser().parseFromString(html, 'text/html');
  const scripts = [...rendered.querySelectorAll('script')];
  scripts.forEach(script => script.remove());

  const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
  document.head.replaceChildren(policy, ...rendered.head.childNodes);
  document.body.replaceChildren(...rendered.body.childNodes);
  document.documentElement.className = rendered.documentElement.className;

  const feedback = document.createElement('p');
  feedback.setAttribute('role', 'status');
  feedback.hidden = true;
  feedback.style.cssText = 'position:fixed;z-index:20;bottom:16px;right:16px;max-width:calc(100% - 32px);background:#fff;color:#211d19;border:1px solid #a48a72;padding:10px 15px';
  document.body.append(feedback);

  const loading = new WeakSet();
  const opened = new Map();
  window.mdgFilmURL = async path => {
    const file = files[path];
    if (!file || file.mime !== 'video/mp4') throw new Error('Нет видео');
    if (!opened.has(path)) {
      const content = await openPacket(key, file.id);
      opened.set(path, URL.createObjectURL(new Blob([content], { type: file.mime })));
    }
    return opened.get(path);
  };

  const views = new Map();
  window.mdgArchiveURL = async path => {
    const file = files[path];
    if (file?.mime === 'video/mp4') return window.mdgFilmURL(path);
    if (file?.mime !== 'image/webp') throw new Error('Нет изображения');
    if (!views.has(path)) {
      const content = await openPacket(key, file.id);
      if (!views.has(path)) views.set(path, URL.createObjectURL(new Blob([content], {type: file.mime})));
    }
    const url = views.get(path);
    views.delete(path);
    views.set(path, url);
    if (views.size > 12) {
      const first = views.keys().next().value;
      URL.revokeObjectURL(views.get(first));
      views.delete(first);
    }
    return url;
  };

  async function followDocument(event) {
    const link = event.target.closest('a');
    if (link?.matches('.film,.frame') && event.type === 'click') return;
    const [path, fragment] = (link?.getAttribute('href') || '').split('#');
    if (!Object.hasOwn(files, path)) return;
    event.preventDefault();
    if (loading.has(link)) return;
    loading.add(link);

    const file = files[path];
    const preview = !link.hasAttribute('download');
    const popup = preview ? window.open('', '_blank') : null;
    if (popup) {
      popup.opener = null;
      popup.document.title = 'Открываем документ';
      popup.document.body.textContent = 'Загружаем документ…';
    }
    feedback.hidden = false;
    feedback.textContent = 'Загружаем документ…';

    try {
      if (!opened.has(path)) {
        const content = await openPacket(key, file.id);
        opened.set(path, URL.createObjectURL(new Blob([content], { type: file.mime })));
      }
      const url = opened.get(path) + (fragment ? "#" + fragment : "");
      link.href = url;
      if (popup && !popup.closed) {
        popup.location.replace(url);
      } else {
        link.download = link.download || file.name;
        link.click();
      }
      feedback.hidden = true;
    } catch (error) {
      popup?.close();
      feedback.textContent = 'Не удалось открыть документ. Повторите попытку.';
    } finally {
      loading.delete(link);
    }
  }

  document.addEventListener('click', followDocument, true);
  document.addEventListener('auxclick', event => {
    if (event.button === 1) followDocument(event);
  }, true);

  for (const original of scripts) {
    const script = document.createElement('script');
    script.textContent = original.textContent;
    document.body.append(script);
  }
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const code = input.value.trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(code)) {
    status.textContent = 'Проверьте код доступа.';
    return;
  }
  submit.disabled = true;
  status.textContent = 'Открываем презентацию…';
  try {
    const base64 = code.replaceAll('-', '+').replaceAll('_', '/');
    const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['decrypt']);
    bytes.fill(0);
    const manifest = JSON.parse(decoder.decode(await openPacket(key, catalogId)));
    const html = decoder.decode(await openPacket(key, manifest.presentation.id));
    input.value = '';
    showPresentation(html, key, manifest.documents);
  } catch (error) {
    status.textContent = error.name === 'OperationError'
      ? 'Проверьте код доступа.'
      : 'Не удалось загрузить презентацию. Повторите попытку.';
  } finally {
    submit.disabled = false;
  }
});
