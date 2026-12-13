import { originalText } from './locale.mjs';

const byId = id => document.getElementById(id);

function nextAction(name) {
  const run = byId(({browser:'run', ee:'ee-fetch'})[name] || name + '-run');
  const cancel = byId(name === 'browser' ? 'cancel' : name + '-cancel');
  if (cancel && !cancel.disabled) return 'In progress';
  if (name === 'study-report') {
    if (!byId('ee-fetch').hasAttribute('data-area')) return 'Apply a study area in Step 01 for the report.';
    if (!byId('study-report-outputs').querySelector('input')) return 'Generate at least one map for the report.';
    if (run.disabled) return byId('study-report-select').disabled ? 'In progress' : 'Select at least one map for the PDF.';
    return 'Ready to download the report';
  }
  if (name === 'browser') return 'Run the checks to test this browser before processing.';
  if (name === 'ee') {
    if (byId('ee-connect').disabled) return 'In progress';
    if (!run.hasAttribute('data-area')) return 'Draw a rectangle, apply coordinates or choose an example.';
    if (run.disabled) return 'Connect Google with an Earth Engine project and OAuth client.';
    return 'Ready to retrieve elevation';
  }
  if (name === 'ml-stack') {
    if (run.disabled) return 'Retrieve a DEM in Step 01 or open one here.';
    if (!byId('ml-stack-train').disabled) return 'Raster checks passed. Ready to train XGBoost.';
    if (!byId('ml-stack-results').hidden) return 'Check the layer and fold requirements below before training.';
    return 'Check your predictors and reference depths before training.';
  }
  if (!run.disabled) return 'Ready to run';
  if (['sat','exp','flood'].includes(name) && !byId('ee-fetch').hasAttribute('data-connected')) {
    return 'Connect Google in Step 01. This retrieval also requires a DEM.';
  }
  if (name === 'hazard' && byId('hazard-source').value === 'trained' && byId('hazard-mode').value === 'baseline') {
    return 'Train all four models in Step 05 or choose GloFAS reference depths.';
  }
  if (['weakline','risk','hazard'].includes(name)) return originalText(byId(name + '-ready')).trim();
  return 'Retrieve a DEM in Step 01 or open one here.';
}

export function mountStepTools(tabs) {
  const picker = byId('step-picker');
  for (const tab of tabs) {
    const label = tab.firstElementChild.textContent + ' · ' + originalText(tab.lastChild);
    picker.add(new Option(label, tab.hash));
  }
  picker.addEventListener('change', () => { location.hash = picker.value; });
  const content = document.querySelector('.workflow-content');
  const hints = new Map();
  for (const name of ['browser','ee','terrain','hydro','linear','sat','exp','flood','ml-stack','weakline','hazard','risk','study-report']) {
    const title = byId(name === 'browser' ? 'run-title' : name + '-title');
    const panel = title.closest('section');
    const hint = document.createElement('p');
    hint.className = 'step-hint';
    hint.setAttribute('role','status');
    panel.querySelector('.panel-heading').after(hint);
    hints.set(panel, {name, hint});
  }
  function refresh() {
    picker.value = tabs.find(tab => tab.hasAttribute('aria-current')).hash;
    for (const [panel, {name, hint}] of hints) {
      if (panel.hidden) continue;
      const message = nextAction(name);
      const detail = byId(name + '-ready');
      if (detail) detail.classList.toggle('hint-repeated', Boolean(message) && originalText(detail).trim() === message);
      if (originalText(hint) !== message) hint.textContent = message;
      const ready = message.startsWith('Ready') || message.startsWith('Raster checks passed');
      hint.classList.toggle('is-ready', ready);
    }
  }
  // Reuse each operation's own validation, including changes from local files.
  const observer = new MutationObserver(refresh);
  observer.observe(content, {subtree:true, attributes:true, attributeFilter:['disabled','hidden','data-area','data-connected']});
  for (const id of ['weakline-ready','hazard-ready','risk-ready','study-report-outputs']) {
    observer.observe(byId(id), {childList:true, subtree:true, characterData:true});
  }
  content.addEventListener('change',refresh);
  window.addEventListener('hashchange', () => {
    refresh();
    if (matchMedia('(max-width: 700px)').matches) content.scrollIntoView({block:'start'});
  });
  refresh();
  content.closest('.workflow-layout').classList.add('tools-ready');
}
