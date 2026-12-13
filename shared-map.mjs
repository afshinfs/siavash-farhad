import { cloneSourceLabels } from './locale.mjs';
import { createRasterOverlay } from './raster-cards.mjs?v=shared-map';

// Keep the source canvas available to the download and report tools.
function resultAvailable(view, section) {
  for (let node = view; node && node !== section; node = node.parentElement) {
    if (node.hidden) return false;
  }
  return Boolean(view.canvas?.width);
}

function rasterOutputs(groups) {
  return groups.flatMap(group => group.sections.flatMap(section =>
    [...section.querySelectorAll('study-area-map')].filter(view => resultAvailable(view, section)).map(view => {
      const title = (view.canvas.getAttribute('aria-label') || 'Raster').replace(/ raster preview$/, '');
      const key = group.number + '/' + section.getAttribute('aria-labelledby') + '/' + title;
      const legend = [...view.parentElement.children].find(node => node.matches('.map-legend,.range-legend'));
      return {key, group, title, source:view, revision:view.revision, view, legend};
    })
  ));
}

export function createSharedMap({map, groups, readExtraOutputs, hasStudyArea}) {
  const {L} = window;
  const list = document.getElementById('shared-layer-list');
  const workflow = document.querySelector('.workflow-layout');
  const content = document.querySelector('.workflow-content');
  map.createPane('result-vectors').style.zIndex = '440';
  const entries = new Map();
  let currentStep, automaticKey, pending, initialFit = false, displayedKeys = '';

  const shortcut = document.getElementById('view-result');
  let resultKey;
  shortcut?.addEventListener('click', () => {
    const entry = entries.get(resultKey);
    if (!entry || entry.data.group.number !== currentStep) return;
    if (!entry.visible) {
      entry.explicit = true;
      update(entry);
    }
    entry.layer?.bringToFront();
    const container = map.getContainer();
    container.focus({preventScroll:true});
    container.scrollIntoView({block:'center'});
    map.invalidateSize({pan:false});
    const layer = entry.layer;
    if (layer?.getBounds && !map.getBounds().intersects(layer.getBounds())) {
      map.fitBounds(layer.getBounds(), {padding:[24,24], maxZoom:19});
    }
  });

  function hide(entry) {
    entry.loading = null;
    entry.layer?.remove();
  }

  function draw(entry) {
    const {data, opacity} = entry;
    if (!entry.visible) {
      hide(entry);
      return;
    }
    if (entry.layer) {
      if (!map.hasLayer(entry.layer)) entry.layer.addTo(map);
      if (data.features) entry.layer.setStyle(feature => ({...data.style(feature),opacity:entry.opacity}));
      return;
    }
    if (entry.loading) return;
    const request = {};
    entry.loading = request;
    entry.status.textContent = '';
    (async () => {
      if (data.features) {
        return {layer: L.geoJSON(data.features, {
          pane:'result-vectors',
          interactive:Boolean(data.select),
          style:feature => ({...data.style(feature), opacity:entry.opacity}),
          onEachFeature: (feature, layer) => {
            if (data.tooltip) layer.bindTooltip(data.tooltip(feature));
            if (data.select) layer.on('click', () => {
              if (currentStep === data.group.number) data.select(feature);
            });
          },
        }), legend:data.legend};
      }
      const {view, legend} = data.load ? await data.load() : data;
      return {layer:createRasterOverlay(view, opacity), legend};
    })().then(({layer, legend}) => {
      if (entry.loading !== request) return;
      entry.loading = null;
      entry.layer = layer.addTo(map);
      if (data.features) entry.layer.setStyle({opacity:entry.opacity});
      else entry.layer.setOpacity(entry.opacity);
      const legendCopy = legend && cloneSourceLabels(legend);
      if (legendCopy) {
        legendCopy.removeAttribute('id');
        for (const node of legendCopy.querySelectorAll('[id]')) node.removeAttribute('id');
      }
      entry.legend.replaceChildren(...(legendCopy ? [legendCopy] : []));
      if (!initialFit && !hasStudyArea() && layer.getBounds().isValid()) {
        map.fitBounds(layer.getBounds(), {padding:[24,24], maxZoom:19});
        initialFit = true;
      }
    }).catch(error => {
      if (entry.loading !== request) return;
      entry.loading = null;
      entry.status.textContent = error.message;
    });
  }

  function addControls(entry) {
    const row = document.createElement('div');
    row.className = 'shared-layer';
    const label = document.createElement('label'), toggle = document.createElement('input');
    toggle.type = 'checkbox';
    label.append(toggle, entry.data.title);
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '1';
    slider.step = '0.05';
    slider.setAttribute('aria-label', entry.data.title + ' opacity');
    const legend = document.createElement('div'), status = document.createElement('span');
    status.className = 'ee-help';
    status.setAttribute('role','status');
    row.append(label,slider,legend,status);
    Object.assign(entry,{row,toggle,slider,legend,status});
    toggle.onchange = () => {
      entry.explicit = toggle.checked;
      update(entry);
      if (entry.visible) entry.layer?.bringToFront();
    };
    slider.oninput = () => {
      entry.opacity = Number(slider.value);
      if (entry.data.features) entry.layer?.setStyle({opacity:entry.opacity});
      else entry.layer?.setOpacity(entry.opacity);
    };
  }

  function update(entry) {
    const {number} = entry.data.group;
    const contextualRiver = number === '03' && entry.data.title === 'Rivers' &&
      ['07','08'].includes(currentStep) && automaticKey;
    entry.visible = entry.explicit ?? (entry.data.key === automaticKey || Boolean(contextualRiver));
    entry.toggle.checked = entry.visible;
    entry.slider.value = entry.opacity;
    entry.slider.hidden = entry.legend.hidden = !entry.visible;
    if (!entry.visible) entry.status.textContent = '';
    draw(entry);
  }

  function sync() {
    pending = null;
    currentStep = workflow.querySelector('.workflow-tabs a[aria-current="page"] span')?.textContent;
    const displayed = rasterOutputs(groups);
    const outputs = new Map(readExtraOutputs().map(data => [data.key,data]));
    // Prefer the source canvas already used by the step, including display corrections.
    for (const data of displayed) {
      const existing = [...outputs.values()].find(item =>
        item.group === data.group && item.title === data.title && item.load && !item.view);
      outputs.set(existing?.key ?? data.key, existing ? {...data,key:existing.key} : data);
    }
    const ordered = [...outputs.values()].sort((a,b) => a.group.number.localeCompare(b.group.number));
    const nextAutomatic = displayed.find(item => item.group.number === currentStep);
    const previousAutomatic = automaticKey;
    automaticKey = ordered.find(item => item.group.number === currentStep &&
      item.title === nextAutomatic?.title)?.key ?? ordered.find(item => item.group.number === currentStep)?.key;
    if (currentStep === '09' && outputs.has(previousAutomatic)) automaticKey = previousAutomatic;
    // Track fresh outputs separately from automatic layer visibility and manual selections.
    const fresh = ordered.find(item => {
      if (item.group.number !== currentStep) return false;
      const previous = entries.get(item.key)?.data;
      return !previous || previous.source !== item.source || previous.revision !== item.revision;
    });
    if (fresh) resultKey = fresh.key;
    if (outputs.get(resultKey)?.group.number !== currentStep) resultKey = automaticKey;
    if (shortcut) shortcut.hidden = !resultKey || outputs.get(resultKey)?.group.number !== currentStep;
    for (const [key,entry] of entries) {
      if (!outputs.has(key)) {
        hide(entry);
        entries.delete(key);
      }
    }
    for (const data of ordered) {
      let entry = entries.get(data.key);
      if (!entry) {
        entry = {data, opacity:data.features ? 0.95 : 0.83};
        entries.set(data.key,entry);
        addControls(entry);
      } else if (data.source !== entry.data.source || data.revision !== entry.data.revision) {
        hide(entry);
        entry.layer = null;
        entry.legend.replaceChildren();
      }
      entry.data = data;
      update(entry);
    }
    if (automaticKey !== previousAutomatic) entries.get(automaticKey)?.layer?.bringToFront();
    const keys = JSON.stringify(ordered.map(item=>item.key));
    if (keys === displayedKeys) return;
    displayedKeys = keys;
    const fragment = document.createDocumentFragment();
    for (const group of groups) {
      const rows = ordered.filter(item=>item.group === group).map(item=>entries.get(item.key).row);
      if (!rows.length) continue;
      const fieldset = document.createElement('fieldset'), heading = document.createElement('legend');
      heading.textContent = group.number + ' · ' + group.title;
      fieldset.append(heading,...rows);
      fragment.append(fieldset);
    }
    if (!ordered.length) {
      const message = document.createElement('p');
      message.className = 'ee-help';
      message.textContent = 'Map outputs appear here as you complete the steps.';
      fragment.append(message);
    }
    list.replaceChildren(fragment);
  }

  function schedule() {
    pending ??= requestAnimationFrame(sync);
  }

  new MutationObserver(schedule).observe(content, {
    subtree:true, childList:true, attributes:true, attributeFilter:['hidden','href','aria-label'],
  });
  content.addEventListener('study-raster-updated',schedule);
  content.addEventListener('study-vector-updated',schedule);
  window.addEventListener('hashchange',schedule);
  workflow.classList.add('shared-map-active');
  schedule();
}
