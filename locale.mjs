import persian from './fa.mjs';

const storageKey = 'siavash-farhad-language';
const textChanges = new WeakMap();
const attributeChanges = new WeakMap();
const translatedAttributes = ['aria-label', 'alt', 'title', 'placeholder'];
const excludedText = 'script, style, pre, textarea, code, svg, [data-keep-language]';
const number = new Intl.NumberFormat('fa');

export function originalText(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const change = textChanges.get(node);
    return change?.translated === node.data ? change.source : node.data;
  }
  return [...node.childNodes].map(originalText).join('');
}

function translate(value) {
  if (Object.hasOwn(persian, value)) return persian[value];
  let match = value.match(/^STEP (\d+)$/);
  if (match) return 'گام ' + match[1].replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[digit]);
  match = value.match(/^(\d[\d,]*)[- ](year|years)$/);
  if (match) return number.format(Number(match[1].replaceAll(',', ''))) + (match[2] === 'year' ? ' ساله' : ' سال');
  match = value.match(/^(\d+ · |Next · |← )(.+)$/);
  if (match && Object.hasOwn(persian, match[2])) {
    const prefix = { 'Next · ': 'بعدی · ', '← ': '→ ' }[match[1]] ?? match[1];
    return prefix + persian[match[2]];
  }
  if (value.endsWith(' opacity')) {
    const label = value.slice(0, -' opacity'.length);
    return 'شفافیت · ' + (persian[label] ?? label);
  }
  if (value.endsWith(' raster preview')) {
    const label = value.slice(0, -' raster preview'.length);
    return 'پیش‌نمایش رستر · ' + (persian[label] ?? label);
  }
  return value;
}

function changeText(node, fa) {
  const parent = node.parentElement;
  if (!parent || parent.closest(excludedText)) return;
  const source = originalText(node);
  const key = source.trim().replace(/\s+/g, ' ');
  const label = fa ? translate(key) : key;
  const output = label === key ? source : source.replace(/\S[\s\S]*\S|\S/u, label);
  if (node.data === output) return;
  const option = parent.closest('option');
  if (option && !option.hasAttribute('value')) option.value = option.value;
  textChanges.set(node, { source, translated: output });
  node.data = output;
}

function changeAttributes(element, fa) {
  if (element.closest('[data-keep-language], svg') || element.matches('canvas, study-area-map')) return;
  const changes = attributeChanges.get(element) ?? new Map();
  for (const name of translatedAttributes) {
    const current = element.getAttribute(name);
    if (current === null) continue;
    const change = changes.get(name);
    const source = change?.translated === current ? change.source : current;
    const output = fa ? translate(source) : source;
    if (output === current) continue;
    changes.set(name, { source, translated: output });
    element.setAttribute(name, output);
  }
  if (changes.size) attributeChanges.set(element, changes);
}

function render(root, fa) {
  if (root.nodeType === Node.TEXT_NODE) {
    changeText(root, fa);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let node = root; node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) changeText(node, fa);
    else changeAttributes(node, fa);
  }
}

// Layers are cloned for the shared map. Preserve their source text so the same
// legend can switch languages and the report can keep its English export labels.
export function cloneSourceLabels(element) {
  const clone = element.cloneNode(true);
  const sourceNodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const copiedNodes = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
  for (let source = sourceNodes.nextNode(); source; source = sourceNodes.nextNode()) {
    copiedNodes.nextNode().data = originalText(source);
  }
  return clone;
}

export function mountLanguagePicker() {
  const picker = document.getElementById('language-picker');
  const buttons = [...picker.querySelectorAll('button')];
  const meta = document.querySelector('meta[name="description"]');
  const englishDescription = meta.content;
  let language = 'en';
  try {
    if (localStorage.getItem(storageKey) === 'fa') language = 'fa';
  } catch { /* Language switching still works when storage is disabled. */ }

  const options = {subtree:true, childList:true, characterData:true, attributes:true,
    attributeFilter:translatedAttributes};
  const observer = new MutationObserver(records => {
    if (language !== 'fa') return;
    observer.disconnect();
    for (const record of records) {
      if (record.type === 'attributes') changeAttributes(record.target, true);
      else if (record.type === 'characterData') changeText(record.target, true);
      else for (const node of record.addedNodes) render(node, true);
    }
    observer.observe(document.body, options);
  });

  function apply(next) {
    observer.disconnect();
    language = next;
    const fa = next === 'fa';
    document.documentElement.lang = next;
    document.documentElement.dir = fa ? 'rtl' : 'ltr';
    picker.setAttribute('aria-label', fa ? 'زبان وب‌سایت' : 'Website language');
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.language === next));
    render(document.querySelector('title'), fa);
    meta.content = fa ? translate(englishDescription) : englishDescription;
    render(document.body, fa);
    observer.observe(document.body, options);
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }

  for (const button of buttons) button.addEventListener('click', () => {
    const next = button.dataset.language;
    if (language === next) return;
    try { localStorage.setItem(storageKey, next); } catch { /* Optional preference. */ }
    apply(next);
  });
  apply(language);
}
